export const clock = (t: number) => new Date(t).toTimeString().slice(0, 5);
export const span = (ms: number) => (ms % 3_600_000 === 0 ? `${ms / 3_600_000}h` : `${Math.round(ms / 60_000)}m`);
export const inside = (cwd: string, dir: string) => cwd === dir || cwd.startsWith(`${dir}/`);
// The keys in their held order; keys not held come first in the order given, held keys no longer present are dropped.
export function heldOrder(held: readonly string[] | null, keys: readonly string[]) {
  const slot = new Map((held ?? []).map((k, i) => [k, i]));
  return [
    ...keys.filter((k) => !slot.has(k)),
    ...keys.filter((k) => slot.has(k)).sort((a, b) => (slot.get(a) ?? 0) - (slot.get(b) ?? 0)),
  ];
}
// The held order with keys that appeared since put first, once; the same array when nothing is new.
export function withNew(held: string[], keys: readonly string[]) {
  const known = new Set(held);
  const added = keys.filter((k) => !known.has(k));
  return added.length ? [...added, ...held] : held;
}
export const blockId = (itemId: string) => `block:${itemId}`;
export const isBlock = (meetingId: string) => meetingId.startsWith('block:');
const pad = (n: number) => String(n).padStart(2, '0');
export const ymd = (t: number, sep = '-') => {
  const d = new Date(t);
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join(sep);
};
export const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function nextClock(hours: number, minutes: number, now: number) {
  const d = new Date(now);
  d.setHours(hours, minutes, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

const LEADING_MENTIONS = /^\s*(?:@\S+\s*)+/;

// A chat's title from its first prompt: the first line, without the mentions it starts with.
export function chatTitle(prompt: string, max = 80) {
  const lines = prompt.split('\n');
  if (!/^\s*@\S/.test(prompt)) return lines[0].slice(0, max);
  for (const line of lines) {
    const rest = line.replace(LEADING_MENTIONS, '').trim();
    if (rest) return rest.slice(0, max);
  }
  const mention = prompt.trim().split(/\s/)[0].slice(1);
  return mention.startsWith('chat:') ? 'Follow-up chat' : `About ${mention.split('/').filter(Boolean).pop()}`;
}
export const UNTITLED = 'Untitled';
// The title a task shows everywhere: its title, else the first non-blank line of its text (120 chars), else Untitled. Shared with the phone (fixtures/shown-title.json).
export const shownTitle = (row: { title?: string | null; text?: string | null }) =>
  row.title?.trim() ||
  (
    row.text
      ?.split('\n')
      .find((l) => l.trim())
      ?.trim() ?? ''
  ).slice(0, 120) ||
  UNTITLED;

export const meetingTitle = (m: { title?: string | null }) => m.title?.trim() || UNTITLED;
export const pageTitle = (p: { title?: string | null }) => p.title?.trim() || UNTITLED;
export const goalTitle = (g: { title?: string | null }) => g.title?.trim() || UNTITLED;
export const pinText = (p: { text?: string | null; title?: string | null }) =>
  p.text?.trim() || p.title?.trim() || UNTITLED;
export const chatName = (c: { name?: string | null }) => c.name?.trim() || 'DM';
export const replyTo = (r: { people?: string | null; source?: string | null }) =>
  r.people?.trim() || (r.source === 'gmail' ? 'Gmail' : 'Slack');
export const jobName = (j: { name?: string | null }) => j.name?.trim() || 'Untitled job';

// Ends a switch that handles every member of a union: adding a member without a case fails the type check.
export function assertNever(x: never): never {
  throw new Error(`Unhandled case: ${JSON.stringify(x)}`);
}
