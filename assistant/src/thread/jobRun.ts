import type { Database } from 'bun:sqlite';
import { createSdkMcpServer, type Options, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { ACCOUNT_OF } from '../calendar/calendar.js';
import type { Profile } from '../core/db.js';
import { hm, localDate } from '../core/time.js';
import { linkCheck } from '../jobs/doneCheck.js';
import { slackConfig } from '../slack/run.js';
import { MIN } from '../../../shared/time.js';
import { type AnswerDeps, atLimit, checkAccount, Failure, options, readAssistant, resultText } from './answer.js';
import type { JobCard } from './card.js';
import { sessionTool } from './handoff.js';
import { lookupTools } from './lookup.js';
import { withPhotos } from './photos.js';
import { PLACES, questionPrompt, SAFETY } from './prompt.js';
import { history, type Question } from './rows.js';
import { checkedSources, type Named, type Source, sourcesTool } from './sources.js';
import { ALLOWED, guard, otherServers } from './tools.js';

const MAX_TURNS = 80;
const MAX_ASKS = 3;
// With less time left than this a job finishes on its own instead of asking.
const ASK_MS = 5 * MIN;

// The reading tools of an answer, plus the ones that only change the job's own card.
export const JOB_ALLOWED: Record<Profile, string[]> = {
  work: jobTools('work'),
  personal: jobTools('personal'),
};

function jobTools(profile: Profile) {
  const handing = ['mcp__codex__start_job', 'mcp__codex__propose_routine'];
  return [...ALLOWED[profile].filter((t) => !handing.includes(t)), 'mcp__codex__show_steps', 'mcp__codex__ask_me'];
}

const jobRules = (profile: Profile, now: number, minutes: number, slackMe?: string) =>
  [
    `You are Mordin, my assistant. You do one longer ${profile} job for me while I do something else. It is ${localDate(now)}, ${hm(now)}. You have ${minutes} minutes.`,
    `search, list and read give my ${profile} tasks, meetings, transcripts and Library. You may also read ${PLACES[profile]}.`,
    ...(slackMe ? [`My Slack user is <@${slackMe}>.`] : []),
    'Call show_steps first with your plan, and again each time a step is done, so I can follow along.',
    'Call ask_me only when you cannot go on without a choice that is mine, and write nothing after it.',
    'When I need a message or mail, put its draft in the result, and I send it myself. When part of it changes code or files, call offer_session for that part.',
    ...SAFETY,
    'Call name_sources once, just before the result. Then give the result in the language of my request: first one or two plain sentences with the outcome, then an empty line, then the details in short paragraphs or lists.',
    'Say plainly what you did not find or could not read. Never guess. Do not use the em dash character.',
  ].join('\n');

function jobPrompt(db: Database, row: Question, card: JobCard) {
  const steps = card.steps.map((s) => `- ${s.text}${s.done ? ' (done)' : ''}`).join('\n');
  return [
    questionPrompt(row.text, history(db, row, Date.now())),
    ...(steps ? [`The plan so far:\n${steps}`] : []),
    ...(card.notes ? [`Your notes from before you asked me:\n${card.notes}`] : []),
    ...card.said.map((s) => `You asked: ${s.ask}\nI answered: ${s.reply}`),
  ].join('\n\n');
}

export type Work = { db: Database; row: Question; card: JobCard; left: number; signal: AbortSignal };
export type Outcome = { answer: string; sources: Source[] } | 'asked';

const said = (text: string) => ({ content: [{ type: 'text' as const, text }] });

function cardTools({ card, left }: Work, onCard: () => void) {
  const from = Date.now();
  return [
    tool(
      'show_steps',
      'Show me the steps of this job and which are done. Give the whole list each time.',
      {
        steps: z
          .array(z.object({ text: z.string().min(1).max(80), done: z.boolean() }))
          .min(1)
          .max(8),
      },
      async (a) => {
        card.steps = a.steps;
        onCard();
        return said('Shown.');
      },
    ),
    tool(
      'ask_me',
      'Ask me one question and stop until I answer. I can pick a choice or type something else.',
      {
        question: z.string().min(1).max(300),
        choices: z.array(z.string().min(1).max(30)).max(2).describe('Up to two answers to pick from'),
        notes: z.string().max(8000).describe('All you found so far, with links, since you go on from these notes only'),
      },
      async (a) => {
        if (card.said.length >= MAX_ASKS || left - (Date.now() - from) < ASK_MS)
          return said('There is no room for a question. Choose yourself and say in the result what you assumed.');
        card.ask = { text: a.question, choices: a.choices };
        card.notes = a.notes;
        return said('Asked. End here without a result.');
      },
    ),
    sessionTool((session) => {
      card.session = session;
      return 'Offered beside the result. Go on with the rest.';
    }),
  ];
}

function jobOptions(work: Work, named: Named[], servers: string[], onCard: () => void): Options {
  const { db, row, left } = work;
  const { profile } = row;
  const tools = [...lookupTools(db, profile), sourcesTool(named), ...cardTools(work, onCard)];
  const me = profile === 'work' ? slackConfig()?.me : undefined;
  return {
    ...options(profile),
    maxTurns: MAX_TURNS,
    systemPrompt: jobRules(profile, Date.now(), Math.floor(left / MIN), me),
    mcpServers: { codex: createSdkMcpServer({ name: 'codex', tools }) },
    allowedTools: JOB_ALLOWED[profile],
    disallowedTools: otherServers(profile, servers),
    canUseTool: guard(profile, JOB_ALLOWED),
  };
}

const linksIn = (text: string) => text.match(/https?:\/\/[^\s<>"')\]]+/g) ?? [];

// One run of a job. It changes the card as it goes and calls onCard, and ends with a result or with a question on the card.
export async function workOn(work: Work, deps: AnswerDeps, onCard: () => void): Promise<Outcome> {
  const { db, row, card, left, signal } = work;
  const { profile } = row;
  await checkAccount(profile, deps.verify);
  const account = ACCOUNT_OF[profile];
  const named: Named[] = [];
  let results = card.links.join(' ');
  let text = '';
  const onStep = (now: string) => {
    if (now === card.now) return;
    card.now = now;
    onCard();
  };
  try {
    const prompt = await withPhotos(jobPrompt(db, row, card));
    const opts = jobOptions(work, named, await deps.servers(account), onCard);
    for await (const m of deps.ask(account, prompt, opts, left, undefined, signal)) {
      if (m.type === 'user') results += JSON.stringify(m.message.content);
      if (card.ask) {
        card.links = linksIn(card.notes).filter(linkCheck(results));
        return 'asked';
      }
      if (m.type === 'assistant') readAssistant(m, profile, onStep);
      if (m.type === 'result') text = resultText(m);
    }
  } catch (err) {
    throw (err instanceof Failure ? err : atLimit(profile)) ?? err;
  }
  if (!text) throw new Error('Ended without a result');
  return { answer: text, sources: checkedSources(db, profile, named, results) };
}
