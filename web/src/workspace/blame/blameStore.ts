import { createStore } from '../../ui/hooks/createStore';
import { command, readFlag, saveFlag } from '../../ui/util';

const GUTTER_KEY = 'blame-gutter';

// The blame gutter is one switch for every editor, kept in local storage.
export const gutterOn = createStore(readFlag(GUTTER_KEY, false));
export function toggleGutter() {
  const on = !gutterOn.get();
  saveFlag(GUTTER_KEY, on);
  gutterOn.set(on);
}

const RECENT_KEY = 'blame-recent-line';

// The recent change line above a file, on until switched off.
export const recentOn = createStore(readFlag(RECENT_KEY, true));
export function toggleRecent() {
  const on = !recentOn.get();
  saveFlag(RECENT_KEY, on);
  recentOn.set(on);
}

// A file and its 1-based line range.
export type LineRange = { path: string; start: number; end: number };
// What Source Control's history section shows: a file's or folder's commits, or with a range those that touched its lines.
export type HistoryTarget = { path: string; dir?: boolean; start?: number; end?: number };
export const historyOf = createStore<HistoryTarget | null>(null);
export function showHistory(target: HistoryTarget) {
  historyOf.set(target);
  command('view:changes');
}

// Shows Source Control with the commit's details open in the graph, which takes the hash once it is mounted.
export const commitToOpen = createStore<string | null>(null);
export function openCommit(hash: string) {
  commitToOpen.set(hash);
  command('view:changes');
}

// A query for the commit graph's search box; contributor rows set `author:<email>`.
export const graphSearch = createStore<string | null>(null);

const WS_KEY = 'blame-ignore-ws';

// Blame skipping whitespace-only changes, one switch for every editor, kept in local storage.
export const ignoreWs = createStore(readFlag(WS_KEY, false));
export function toggleIgnoreWs() {
  const on = !ignoreWs.get();
  saveFlag(WS_KEY, on);
  ignoreWs.set(on);
}
