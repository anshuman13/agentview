import { RECENT_CAP, parseRecent, rememberOpen, type SearchRecent } from '../../../../../shared/searchRecent';
import { save, storedStrings } from '../../../ui/util';

// The Search page start state, also the palette's recently opened list.
export const RECENT = 'codex:search:recent';
const OLD_PALETTE = 'agentview.palette.items';

// The palette's old list goes after the Search page's once: its task, meeting, wiki and job keys.
export function carryOver(opened: string[], old: string[]): string[] {
  const keys = old.filter((k) => /^(task|meeting|wiki|job):/.test(k));
  return [...opened, ...keys.filter((k) => !opened.includes(k))].slice(0, RECENT_CAP);
}

export function loadRecent(): SearchRecent {
  try {
    const r = parseRecent(localStorage.getItem(RECENT));
    if (localStorage.getItem(OLD_PALETTE) === null) return r;
    const next = { ...r, opened: carryOver(r.opened, storedStrings(OLD_PALETTE)) };
    save(RECENT, next);
    localStorage.removeItem(OLD_PALETTE);
    return next;
  } catch {
    return parseRecent(null);
  }
}

export function changeRecent(f: (p: SearchRecent) => SearchRecent): SearchRecent {
  const next = f(loadRecent());
  save(RECENT, next);
  return next;
}

export const rememberOpened = (key: string) => changeRecent((p) => ({ ...p, opened: rememberOpen(p.opened, key) }));
