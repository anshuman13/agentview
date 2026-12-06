import type { GitFile } from '../../../../shared/protocol';

// Row selection in the Changes tree: a row's key tells staged from working-tree copies of one path.
export const keyOf = (f: GitFile) => `${f.staged ? 's' : 'w'}:${f.path}`;

export type ClickMods = { shift: boolean; toggle: boolean };
export type PickState = { picked: Set<string>; anchor: string | null };

// Shift picks the range from the anchor, ⌘/Ctrl toggles one row (starting from the open file), a plain click clears and opens.
export function clickPick(
  state: PickState,
  list: GitFile[],
  f: GitFile,
  mods: ClickMods,
  openFile: string | null | undefined,
): PickState & { open: boolean } {
  const key = keyOf(f);
  const { picked, anchor } = state;
  if (mods.shift && anchor && list.some((g) => keyOf(g) === anchor)) {
    const a = list.findIndex((g) => keyOf(g) === anchor);
    const b = list.indexOf(f);
    return { picked: new Set(list.slice(Math.min(a, b), Math.max(a, b) + 1).map(keyOf)), anchor, open: false };
  }
  if (mods.toggle) {
    const next = new Set(picked.size ? picked : list.filter((g) => g.path === openFile).map(keyOf));
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return { picked: next, anchor: key, open: false };
  }
  return { picked: new Set(), anchor: key, open: true };
}

// A row action applies to all picked rows when the row is one of them, else to the row alone.
export const targets = (picked: ReadonlySet<string>, f: GitFile, list: GitFile[]) =>
  picked.has(keyOf(f)) ? list.filter((g) => picked.has(keyOf(g))) : [f];

export function discardAsk(list: GitFile[]) {
  const removes = list.some((f) => f.status === '?');
  return {
    title: list.length === 1 ? `Discard changes in ${list[0].path}?` : `Discard changes in ${list.length} files?`,
    detail: removes
      ? 'Untracked files are deleted, other files go back to their last staged or committed version.'
      : 'The files go back to their last staged or committed version.',
    warning: 'This cannot be undone.',
    action: removes ? 'Discard and Delete' : 'Discard',
  };
}
