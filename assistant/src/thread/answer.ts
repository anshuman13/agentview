import type { Database } from 'bun:sqlite';
import os from 'node:os';
import { createSdkMcpServer, type Options, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { ACCOUNT_OF } from '../calendar/calendar.js';
import type { ask, connectedServers } from '../core/claude.js';
import type { Profile } from '../core/db.js';
import { slackConfig } from '../slack/run.js';
import {
  assertSubscriptionAccount,
  assertSubscriptionEnv,
  limitedUntil,
  type verifyLimit,
} from '../../../server/src/agent/claude/accounts.js';
import { MIN } from '../../../shared/time.js';
import { tellLines } from '../focus/tell.js';
import { type Hand, HAND_RULES, handTools } from './handoff.js';
import { lookupTools } from './lookup.js';
import { aboutMoney, questionPrompt, rules } from './prompt.js';
import { history, type Question } from './rows.js';
import { checkedSources, FINANCE, type Named, type Source, sourcesTool } from './sources.js';
import { ALLOWED, guard, otherServers, stepOf } from './tools.js';

export const ANSWER_MS = 3 * MIN;
const MAX_TURNS = 20;

export type AnswerDeps = { ask: typeof ask; servers: typeof connectedServers; verify: typeof verifyLimit };

// A failure whose text the phone shows as it is.
export class Failure extends Error {
  constructor(
    message: string,
    readonly until: number | null = null,
  ) {
    super(message);
  }
}

const signedOut = (profile: Profile) => new Failure(`The ${profile} Claude account is not signed in on Mordin's Mac.`);

export function atLimit(profile: Profile) {
  const until = limitedUntil(ACCOUNT_OF[profile]);
  return until > Date.now() ? new Failure(`The ${profile} Claude account is at its usage limit.`, until) : null;
}

export async function checkAccount(profile: Profile, verify: AnswerDeps['verify']) {
  try {
    assertSubscriptionEnv();
  } catch {
    throw new Failure("Mordin's Mac has API credentials set, so nothing was asked. Remove them first.");
  }
  try {
    assertSubscriptionAccount(ACCOUNT_OF[profile]);
  } catch {
    throw signedOut(profile);
  }
  const limited = (await verify(ACCOUNT_OF[profile])) && atLimit(profile);
  if (limited) throw limited;
}

type Answer = { answer: string; sources: Source[] };
type Handed = { handed: NonNullable<Hand['fields']> };

// What an answer and a longer job share.
export const options = (profile: Profile): Options => ({
  model: 'sonnet',
  effort: 'medium',
  cwd: os.tmpdir(),
  tools: profile === 'personal' ? ['WebSearch'] : [],
  env: { ENABLE_TOOL_SEARCH: 'false' },
});

function answerOptions(db: Database, profile: Profile, named: Named[], hand: Hand, servers: string[]): Options {
  const tools = [...lookupTools(db, profile), sourcesTool(named), ...handTools(hand)];
  const me = profile === 'work' ? slackConfig()?.me : undefined;
  return {
    ...options(profile),
    maxTurns: MAX_TURNS,
    systemPrompt: `${rules(profile, Date.now(), me)}\n${HAND_RULES}\n${tellLines(db, profile)}`.trim(),
    mcpServers: { codex: createSdkMcpServer({ name: 'codex', tools }) },
    allowedTools: ALLOWED[profile],
    disallowedTools: otherServers(profile, servers),
    canUseTool: guard(profile),
  };
}

export function readAssistant(
  m: Extract<SDKMessage, { type: 'assistant' }>,
  profile: Profile,
  onStep: (s: string) => void,
) {
  if (m.error === 'authentication_failed') throw signedOut(profile);
  for (const part of m.message.content) {
    const step = part.type === 'tool_use' ? stepOf(part.name, part.input) : null;
    if (step) onStep(step);
  }
}

export function resultText(m: Extract<SDKMessage, { type: 'result' }>) {
  if (m.subtype !== 'success' || m.is_error) throw new Error(`Ended with ${m.subtype}`);
  return m.result.trim();
}

async function run(
  db: Database,
  row: Question,
  deps: AnswerDeps,
  signal: AbortSignal,
  onStep: (step: string) => void,
): Promise<Answer | Handed> {
  const { profile } = row;
  const account = ACCOUNT_OF[profile];
  const named: Named[] = [];
  const hand: Hand = { fields: null };
  const opts = answerOptions(db, profile, named, hand, await deps.servers(account));
  const prompt = questionPrompt(row.text, history(db, row, Date.now()));
  let results = '';
  let text = '';
  for await (const m of deps.ask(account, prompt, opts, ANSWER_MS, undefined, signal)) {
    if (hand.fields) return { handed: hand.fields };
    if (m.type === 'assistant') readAssistant(m, profile, onStep);
    if (m.type === 'user') results += JSON.stringify(m.message.content);
    if (m.type === 'result') text = resultText(m);
  }
  if (!text) throw new Error('Ended without an answer');
  return { answer: text, sources: checkedSources(db, profile, named, results) };
}

export async function answer(
  db: Database,
  row: Question,
  deps: AnswerDeps,
  signal: AbortSignal,
  onStep: (step: string) => void,
): Promise<Answer | Handed> {
  if (aboutMoney(row.text)) return { answer: 'Finance has that. I never read your amounts.', sources: [FINANCE] };
  await checkAccount(row.profile, deps.verify);
  try {
    return await run(db, row, deps, signal, onStep);
  } catch (err) {
    throw (err instanceof Failure ? err : atLimit(row.profile)) ?? err;
  }
}
