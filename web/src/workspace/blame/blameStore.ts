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

// A Line history request from the hover card or the palette: the file and its 1-based line range.
export type LineRange = { path: string; start: number; end: number };
export const lineHistory = createStore<LineRange | null>(null);

// Shows Source Control with the commit's details open in the graph, which takes the hash once it is mounted.
export const commitToOpen = createStore<string | null>(null);
export function openCommit(hash: string) {
  commitToOpen.set(hash);
  command('view:changes');
}
