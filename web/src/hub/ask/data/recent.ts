import {
  RECENT_CAP,
  parseRecent,
  rememberOpen,
  rememberQuery,
  type SearchRecent,
} from '../../../../../shared/text/searchRecent';
import { readText, save, saveText, storedStrings } from '../../../ui/util';

// The Search page start state, also the palette's recently opened list.
export const RECENT = 'codex:search:recent';
const OLD_PALETTE = 'agentview.palette.items';
const CHANGED = 'codex:search:recent-changed';

function store(next: SearchRecent) {
  save(RECENT, next);
  try {
    window.dispatchEvent(new Event(CHANGED));
  } catch {}
}

export function watchRecent(f: (r: SearchRecent) => void): () => void {
  const local = () => f(loadRecent());
  const other = (e: StorageEvent) => {
    if (e.key === RECENT) local();
  };
  window.addEventListener(CHANGED, local);
  window.addEventListener('storage', other);
  return () => {
    window.removeEventListener(CHANGED, local);
    window.removeEventListener('storage', other);
  };
}

export function carryOver(opened: string[], old: string[]): string[] {
  const keys = old.filter((k) => /^(task|meeting|wiki|job):/.test(k));
  return [...opened, ...keys.filter((k) => !opened.includes(k))].slice(0, RECENT_CAP);
}

export function loadRecent(): SearchRecent {
  const r = parseRecent(readText(RECENT));
  if (readText(OLD_PALETTE) === null) return r;
  const next = { ...r, opened: carryOver(r.opened, storedStrings(OLD_PALETTE)) };
  save(RECENT, next);
  saveText(OLD_PALETTE, null);
  return next;
}

export function changeRecent(f: (p: SearchRecent) => SearchRecent): SearchRecent {
  const next = f(loadRecent());
  store(next);
  return next;
}

export const rememberPicked = (query: string, key: string | null) =>
  changeRecent((p) => ({
    queries: query.trim() ? rememberQuery(p.queries, query.trim()) : p.queries,
    opened: key ? rememberOpen(p.opened, key) : p.opened,
  }));

export const clearQueries = () => changeRecent((p) => ({ ...p, queries: [] }));
