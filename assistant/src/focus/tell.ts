import type { Database } from 'bun:sqlite';
import { tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { getMeta, type Profile, setMeta, stmt } from '../core/db.js';
import { applyChanges } from '../core/sync.js';
import { readJson } from '../thread/card.js';
import type { Hand } from '../thread/handoff.js';
import { saveRow } from '../thread/rows.js';
import { focusChange, focusOf, NEVER, openItems } from './rules.js';

// What I told Mordin to bring up and when. Each is a thread row of kind tell, so it is kept and synced like the rest of
// the thread. state: done while it holds, undone and stopped once I took it back, replaced by a later one.
export type Told = {
  // What it is about, such as "Access requests".
  about: string;
  // The time in words, such as "After 13:00".
  when: string;
  // Not before this time of the day. Null for at once and never.
  after: string | null;
  never: 0 | 1;
  replaces: string | null;
};
type Row = { id: string; profile: Profile; step: string | null; state: string | null };
export type Rule = Told & { id: string };

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

const rowsOf = (db: Database, profile: Profile) =>
  stmt(
    db,
    "SELECT id, profile, step, state FROM thread WHERE profile = ? AND deleted = 0 AND kind = 'tell' ORDER BY at, id",
  ).all(profile) as Row[];

export const rulesOf = (db: Database, profile: Profile): Rule[] =>
  rowsOf(db, profile).flatMap((r) => {
    const t = readJson<Told>(r.step);
    return r.state === 'done' && t?.about ? [{ ...(t as Told), id: r.id }] : [];
  });

// When a thing that a rule is about comes up.
export function toldAt(rule: Pick<Rule, 'after' | 'never'>, now: number) {
  if (rule.never) return NEVER;
  if (!rule.after) return now;
  const [h, m] = rule.after.split(':').map(Number);
  return Math.max(now, new Date(now).setHours(h, m, 0, 0));
}

const lower = (t: string) => (/^\p{Lu}\p{Lu}/u.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1));

export function toldFields(a: {
  about: string;
  when: 'after' | 'at_once' | 'never';
  time?: string;
  replaces?: string;
}) {
  const about = a.about.trim();
  if (a.when === 'after' && !HM.test(a.time ?? '')) return null;
  const told: Told = {
    about: about.charAt(0).toUpperCase() + about.slice(1),
    when: a.when === 'after' ? `After ${a.time}` : a.when === 'never' ? 'Never' : 'At once',
    after: a.when === 'after' ? (a.time ?? null) : null,
    never: a.when === 'never' ? 1 : 0,
    replaces: a.replaces?.trim() || null,
  };
  const what = lower(told.about);
  const answer =
    a.when === 'never' ? `From now on I leave out ${what}.` : `From now on I bring up ${what} ${lower(told.when)}.`;
  return { kind: 'tell', state: 'done', step: JSON.stringify(told), answer };
}

export const TELL_RULE =
  '- tell_me when I say what I want to hear about and when, such as "only tell me about access requests after lunch" or "never bring up news mail". After lunch is after 13:00. A question about something is not that.';

export const tellLines = (db: Database, profile: Profile) => {
  const rules = rulesOf(db, profile);
  return rules.length
    ? ['What I told you before:', ...rules.map((r) => `- [${r.id}] ${r.about}: ${r.when}`)].join('\n')
    : '';
};

export const tellTool = (hand: Hand) =>
  tool(
    'tell_me',
    'Keep what I want to hear about and when.',
    {
      about: z.string().min(1).max(60).describe('What it is about in a few words, such as "Access requests"'),
      when: z.enum(['after', 'at_once', 'never']),
      time: z.string().optional().describe('For after: the time of day, as HH:MM'),
      replaces: z.string().optional().describe('The id in brackets of what I told you before that this changes'),
    },
    async (a) => {
      const fields = toldFields(a);
      if (!fields) return { content: [{ type: 'text' as const, text: 'Give the time as HH:MM.' }] };
      hand.fields = fields;
      return { content: [{ type: 'text' as const, text: 'Done. End here without an answer.' }] };
    },
  );

const activeKey = (profile: Profile) => `told:${profile}`;
export const toldSince = (db: Database, profile: Profile) =>
  Number(readJson<{ since: number }>(getMeta(db, activeKey(profile)))?.since ?? 0);

// Acts on a rule that came, went or was brought back. What waited for one that is gone comes up at once, and a new one
// has Mordin look at everything open again.
export function rulesChanged(db: Database, profile: Profile, now: number) {
  const rows = rowsOf(db, profile);
  const replaces = (r: Row) => rows.find((x) => x.id === readJson<Told>(r.step)?.replaces && x.id !== r.id);
  for (const r of rows) {
    const old = replaces(r);
    if (r.state === 'done' && old?.state === 'done') saveRow(db, old, { state: 'replaced' }, now);
    if (r.state !== 'undone') continue;
    if (old?.state === 'replaced') saveRow(db, old, { state: 'done' }, now);
    saveRow(db, r, { state: 'stopped' }, now);
  }
  const ids = rulesOf(db, profile).map((r) => r.id);
  const before = readJson<{ ids: string[]; since: number }>(getMeta(db, activeKey(profile)));
  if (ids.join() === (before?.ids ?? []).join()) return;
  const added = ids.some((id) => !before?.ids?.includes(id));
  setMeta(db, activeKey(profile), JSON.stringify({ ids, since: added ? now : (before?.since ?? 0) }));
  applyChanges(
    db,
    openItems(db, profile).flatMap((r) => {
      const f = focusOf(r);
      return f?.told && !ids.includes(f.told)
        ? [focusChange(r, { ...f, told: null, at: Math.min(f.at, now) }, now)]
        : [];
    }),
  );
}
