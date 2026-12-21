import { hashId } from '../../../shared/node/ids.js';
import type { Database } from 'bun:sqlite';
import { tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { getMeta, setMeta } from '../core/db.js';
import { run } from './run.js';
import { PROFILE } from './slackSave.js';
import { DAY } from '../../../shared/time.js';
import { applyChanges, type Change } from '../core/sync.js';
import { voicePage } from './voice.js';
import { proposalHistory } from '../wiki/learn.js';
import { examplesFor, proposalRun } from '../../../shared/build/proposalGate.js';

const META = 'draft:rules';
const MAX_RULES = 10;
const MIN_PAIRS = 3;
const LAST = 'corrections:last';

export type Pair = { original: string; final: string | null; reason: string | null };

export function correctionLines(db: Database): string[] {
  const raw = getMeta(db, META);
  if (!raw) return [];
  try {
    const { rules } = JSON.parse(raw) as { rules: string[]; at: number };
    if (!rules.length) return [];
    return [
      `When drafting, also follow these corrections I made to earlier drafts: ${rules.map((r, i) => `${i + 1}. ${r}`).join(' ')}`,
    ];
  } catch {
    return [];
  }
}

export function gatherPairs(db: Database, now: number): Pair[] {
  const rows = db
    .prepare(
      "SELECT draft_text, text, status, why, skip_reason FROM replies WHERE profile = ? AND draft_text IS NOT NULL AND draft_text != '' AND at >= ? ORDER BY at",
    )
    .all(PROFILE, now - 14 * DAY) as {
    draft_text: string;
    text: string | null;
    status: string;
    why: string | null;
    skip_reason: string | null;
  }[];
  const pairs: Pair[] = [];
  for (const r of rows) {
    if (r.status === 'skipped') pairs.push({ original: r.draft_text, final: null, reason: r.skip_reason || r.why });
    else if (r.text && r.text.trim() !== r.draft_text.trim())
      pairs.push({ original: r.draft_text, final: r.text, reason: null });
  }
  return pairs;
}

export function correctionsPrompt(pairs: Pair[], examples: string[] = []) {
  const list = pairs.map(
    (p, i) =>
      `${i + 1}. Draft: ${p.original}\n   ${p.final == null ? `Skipped: ${p.reason ?? 'no reason given'}` : `I sent: ${p.final}`}`,
  );
  return [
    'Below are Slack reply drafts the assistant wrote for me, with what I did to each: sent an edited version, or skipped it.',
    '',
    ...list,
    '',
    `Work out what the drafter should do differently: length, tone, what to leave out, when not to draft at all. Then call save_rules once with up to ${MAX_RULES} rules. Do not use the em dash character.`,
    '',
    ...examples,
  ].join('\n');
}

export function saveRules(db: Database, rules: string[], now = Date.now()) {
  const list = rules
    .map((r) => r.trim())
    .filter(Boolean)
    .slice(0, MAX_RULES);
  setMeta(db, META, JSON.stringify({ rules: list, at: now }));
  const page = voicePage(db, now);
  const gate = proposalRun(proposalHistory(db, PROFILE), 'corrections');
  const changes: Change[] = [];
  for (const text of list) {
    const id = `rule:${hashId(text.toLowerCase())}`;
    if (db.prepare('SELECT 1 FROM facts WHERE profile = ? AND id = ?').get(PROFILE, id) || gate.skip(text, true))
      continue;
    changes.push({
      table: 'facts',
      id,
      profile: PROFILE,
      updated_at: now,
      fields: {
        text,
        page_id: page,
        heading: 'Corrections',
        sources: JSON.stringify([{ kind: 'slack', label: 'my edits to drafts' }]),
        at: now,
        state: 'proposed',
        replaces: null,
        added_by: 'corrections',
        why: 'Learned from your edits to Slack reply drafts.',
      },
    });
  }
  gate.log();
  return applyChanges(db, changes).applied;
}

export async function learnCorrections(db: Database, now = Date.now()) {
  const pairs = gatherPairs(db, now);
  if (pairs.length < MIN_PAIRS) return { pairs: 0 };
  let rules: string[] | null = null;
  const save = tool(
    'save_rules',
    'Save the rules for the drafter.',
    {
      rules: z
        .array(z.string().max(200))
        .max(MAX_RULES)
        .describe(
          'Each rule as one sentence of instruction to the drafter, starting with a verb, e.g. "Answer a yes or no question with one line and no explanation"',
        ),
    },
    async (a) => {
      rules = a.rules;
      return { content: [{ type: 'text' as const, text: 'saved' }] };
    },
  );
  await run(
    correctionsPrompt(pairs, examplesFor(proposalHistory(db, PROFILE), 'corrections')),
    'sonnet',
    [save],
    5,
    () => rules != null,
  );
  if (!rules) throw new Error('No rules were saved');
  return { pairs: pairs.length, rules: (rules as string[]).length, proposed: saveRules(db, rules, now) };
}

export const correctionsDue = (last: number, now: number) => new Date(now).getDay() === 1 && now - last >= 6 * DAY;

export async function weeklyCorrections(db: Database, now = Date.now()) {
  if (!correctionsDue(Number(getMeta(db, LAST) ?? 0), now)) return;
  setMeta(db, LAST, String(now));
  try {
    const r = await learnCorrections(db, now);
    console.log(`corrections: ${r.pairs} pairs`);
  } catch (err) {
    console.error('corrections:', err);
  }
}
