import type { GitFile, GraphPage } from '../../../../shared/protocol';

// Row selection in the Changes tree: a row's key tells staged from working-tree copies of one path.
export const keyOf = (f: GitFile) => `${f.staged ? 's' : 'w'}:${f.path}`;

// The labels of a conflicted row's Accept All items; a rebase swaps ours (upstream) and theirs (your commit), and a
// revert's theirs is the parent of the reverted commit.
export function conflictSides(page: GraphPage | null | undefined) {
  const from = (name: string | undefined, fallback: string) => (name ? `Accept All from ${name}` : fallback);
  if (page?.operation === 'rebase')
    return {
      ours: from(page.onto, 'Accept All from Upstream'),
      theirs: from(page.branch, 'Accept All from Your Commit'),
    };
  const sha = page?.pick?.sha;
  const incoming =
    page?.operation === 'merge'
      ? page.branch
      : page?.operation === 'cherry-pick'
        ? sha
        : page?.operation === 'revert' && sha
          ? `Revert of ${sha}`
          : undefined;
  return {
    ours: 'Accept All Current',
    theirs: from(incoming, 'Accept All Incoming'),
  };
}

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
    return {
      picked: new Set(list.slice(Math.min(a, b), Math.max(a, b) + 1).map(keyOf)),
      anchor,
      open: false,
    };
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

// Subjects ArrowUp recalls in the commit box: commits by HEAD's author on the graph page, HEAD first, stashes left out.
export function recallSubjects(page: GraphPage | null | undefined, head: string | undefined) {
  const commits = page?.commits ?? [];
  const own = commits.find((c) => c.hash === head);
  if (!own) return [];
  const mine = commits.filter((c) => c.email === own.email && !c.refs.some((r) => r.kind === 'stash'));
  return [...new Set([own, ...mine].map((c) => c.subject))];
}

// One ArrowUp (older) or ArrowDown (newer) step through `list` from `index` (-1: not recalling); past the newest
// the box clears. Null when there is nothing to step to.
export function recallStep(list: string[], index: number, older: boolean) {
  const next = older ? index + 1 : index - 1;
  if (next >= list.length || next < -1 || (next === -1 && index === -1)) return null;
  return { index: next, text: next === -1 ? '' : list[next] };
}
