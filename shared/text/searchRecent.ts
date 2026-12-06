// The Search page start state: the last 5 queries and the last 5 opened hits, newest first, per device.
export const RECENT_CAP = 5;
export type SearchRecent = { queries: string[]; opened: string[] };

const remember = (list: string[], v: string) => {
  const s = v.trim();
  return s ? [s, ...list.filter((x) => x !== s)].slice(0, RECENT_CAP) : list;
};

export const rememberQuery = (list: string[], q: string) => remember(list, q);
// key is "<kind>:<profile>:<id>", kind task, meeting, wiki or job.
export const rememberOpen = (list: string[], key: string) => remember(list, key);

export function parseRecent(json: string | null | undefined): SearchRecent {
  const strings = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, RECENT_CAP) : [];
  try {
    const v = JSON.parse(json || '{}');
    return { queries: strings(v?.queries), opened: strings(v?.opened) };
  } catch {
    return { queries: [], opened: [] };
  }
}
