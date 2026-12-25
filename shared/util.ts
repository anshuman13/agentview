export const clock = (t: number) => new Date(t).toTimeString().slice(0, 5);
export const span = (ms: number) => (ms % 3_600_000 === 0 ? `${ms / 3_600_000}h` : `${Math.round(ms / 60_000)}m`);
export const inside = (cwd: string, dir: string) => cwd === dir || cwd.startsWith(`${dir}/`);

export const blockId = (itemId: string) => `block:${itemId}`;
export const isBlock = (meetingId: string) => meetingId.startsWith('block:');
const pad = (n: number) => String(n).padStart(2, '0');
export const ymd = (t: number, sep = '-') => {
  const d = new Date(t);
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join(sep);
};
export const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// The map without these keys, and the same one when it has none of them, so a store is not written again.
export const withoutKeys = <T>(map: Record<string, T>, gone: Iterable<string>): Record<string, T> => {
  const drop = new Set(gone);
  const left = Object.entries(map).filter(([key]) => !drop.has(key));
  return left.length === Object.keys(map).length ? map : Object.fromEntries(left);
};

export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const LEADING_MENTIONS = /^\s*(?:@\S+\s*)+/;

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

export function assertNever(x: never): never {
  throw new Error(`Unhandled case: ${JSON.stringify(x)}`);
}
