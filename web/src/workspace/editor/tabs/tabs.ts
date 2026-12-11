// The editor's file tabs (also the Explorer's Open editors list): pinned tabs first, and a stack of the last
// 10 closed files for Reopen Closed Editor. `preview` is the one tab the next preview open replaces.
export type TabState = { files: string[]; pinned: string[]; closed: string[]; preview: string | null };

export const EMPTY_TABS: TabState = { files: [], pinned: [], closed: [], preview: null };
const CLOSED_CAP = 10;

const ordered = (s: TabState): TabState => {
  const pinned = s.pinned.filter((f) => s.files.includes(f));
  return { ...s, pinned, files: [...pinned, ...s.files.filter((f) => !pinned.includes(f))] };
};

export const tabsOf = (files: string[]): TabState => ({ ...EMPTY_TABS, files });

// A preview open takes the preview tab's place; untitled and dirty files never open as preview, and a dirty
// preview tab stays. A normal open of the preview tab keeps it.
export function openTab(s: TabState, path: string, preview = false, dirty: string[] = []): TabState {
  if (s.files.includes(path)) return preview || s.preview !== path ? s : keepTab(s, path);
  const closed = s.closed.filter((f) => f !== path);
  if (!preview || isUntitled(path) || dirty.includes(path)) return { ...s, files: [...s.files, path], closed };
  const old = s.preview && !dirty.includes(s.preview) ? s.preview : null;
  const files = old ? s.files.map((f) => (f === old ? path : f)) : [...s.files, path];
  return { ...s, files, closed, preview: path };
}

// Editing, a double-click or Keep Editor turns the preview tab into a normal one.
export const keepTab = (s: TabState, path: string): TabState => (s.preview === path ? { ...s, preview: null } : s);

export function closeTabs(s: TabState, paths: string[]): TabState {
  const gone = s.files.filter((f) => paths.includes(f));
  if (!gone.length) return s;
  return {
    files: s.files.filter((f) => !gone.includes(f)),
    pinned: s.pinned.filter((f) => !gone.includes(f)),
    preview: s.preview && gone.includes(s.preview) ? null : s.preview,
    closed: [...s.closed.filter((f) => !gone.includes(f)), ...gone.filter((f) => !isUntitled(f))].slice(-CLOSED_CAP),
  };
}

// The files each close command takes; pinned tabs stay for Others, to the Right and Saved.
export function othersOf(s: TabState, keep: string) {
  return s.files.filter((f) => f !== keep && !s.pinned.includes(f));
}
export function rightOf(s: TabState, path: string) {
  return s.files.slice(s.files.indexOf(path) + 1).filter((f) => !s.pinned.includes(f));
}
export function savedOf(s: TabState, dirty: string[]) {
  return s.files.filter((f) => !dirty.includes(f) && !s.pinned.includes(f));
}

export function pinTab(s: TabState, path: string, on: boolean): TabState {
  if (!s.files.includes(path) || s.pinned.includes(path) === on) return s;
  return ordered({ ...keepTab(s, path), pinned: on ? [...s.pinned, path] : s.pinned.filter((f) => f !== path) });
}

// Moves a tab to `to` (an index in files); it stays within its own group, pinned or not.
export function moveTab(s: TabState, path: string, to: number): TabState {
  const from = s.files.indexOf(path);
  if (from < 0) return s;
  const pins = s.pinned.length;
  const [lo, hi] = s.pinned.includes(path) ? [0, pins - 1] : [pins, s.files.length - 1];
  const at = Math.max(lo, Math.min(hi, to));
  if (at === from) return s;
  const files = s.files.filter((f) => f !== path);
  files.splice(at, 0, path);
  const pinned = files.filter((f) => s.pinned.includes(f));
  return { ...s, files, pinned };
}

// The last closed file that is not open again, and the state with it reopened.
export function reopenTab(s: TabState): { state: TabState; path: string } | null {
  const path = [...s.closed].reverse().find((f) => !s.files.includes(f));
  if (!path) return null;
  return { state: openTab({ ...s, closed: s.closed.filter((f) => f !== path) }, path), path };
}

// The file shown after closing: the shown one if it stays, else its right neighbour, else its left one.
export function nextShown(before: string[], after: string[], shown: string | null): string | null {
  if (shown && after.includes(shown)) return shown;
  const i = shown ? before.indexOf(shown) : -1;
  const right = before.slice(i + 1).find((f) => after.includes(f));
  const left = [...before.slice(0, Math.max(i, 0))].reverse().find((f) => after.includes(f));
  return right ?? left ?? null;
}

// The tab `step` places away from the shown one, wrapping around.
export function stepTab(s: TabState, shown: string | null, step: number): string | null {
  if (!s.files.length) return null;
  const i = shown ? s.files.indexOf(shown) : -1;
  const n = s.files.length;
  return s.files[(((i < 0 ? 0 : i + step) % n) + n) % n];
}

// A path after from moved to to: the path itself or one inside it as a folder; other paths stay.
export const movedPath = (p: string, from: string, to: string) =>
  p === from ? to : p.startsWith(`${from}/`) ? to + p.slice(from.length) : p;

export const moveTabs = (s: TabState, from: string, to: string): TabState => ({
  files: s.files.map((p) => movedPath(p, from, to)),
  pinned: s.pinned.map((p) => movedPath(p, from, to)),
  closed: s.closed.map((p) => movedPath(p, from, to)),
  preview: s.preview && movedPath(s.preview, from, to),
});

export const underPath = (p: string, dir: string) => p === dir || p.startsWith(`${dir}/`);

// Untitled files (⌘N): an editable buffer with no file on disk until Save As names it.
export const UNTITLED = 'untitled:';
export const isUntitled = (p: string) => p.startsWith(UNTITLED);
const baseName = (p: string) => p.split('/').pop() ?? p;
export const tabName = (p: string) =>
  isUntitled(p) ? p.slice(UNTITLED.length) : isCompare(p) ? compareSides(p).map(baseName).join(' ↔ ') : baseName(p);

// Compare Files: a read-only tab of two files' diff, its path both paths after the prefix.
export const COMPARE = 'compare:';
export const isCompare = (p: string) => p.startsWith(COMPARE);
export const comparePath = (a: string, b: string) => `${COMPARE}${a}\n${b}`;
export const compareSides = (p: string) => p.slice(COMPARE.length).split('\n') as [string, string];
export const tabTitle = (p: string) => (isCompare(p) ? compareSides(p).join(' ↔ ') : p);

// The lowest free "Untitled-N" among the open tabs.
export function untitledName(open: string[]) {
  let n = 1;
  while (open.includes(`${UNTITLED}Untitled-${n}`)) n++;
  return `${UNTITLED}Untitled-${n}`;
}

// Save As: the tab takes the new path in its place; a tab already open at that path is dropped.
export function swapTab(s: TabState, from: string, to: string): TabState {
  if (!s.files.includes(from) || from === to) return s;
  const swap = (list: string[]) => list.filter((f) => f !== to).map((f) => (f === from ? to : f));
  const closed = s.closed.filter((f) => f !== to);
  return { files: swap(s.files), pinned: swap(s.pinned), closed, preview: s.preview === from ? null : s.preview };
}

// Moving a tab between groups: the target takes it at `at` (the end for a new tab, where it is otherwise) with its pin
// and preview mark, and the source drops it without adding it to the reopen stack.
export function takeTab(target: TabState, src: TabState, path: string, at?: number): TabState {
  const had = target.files.includes(path);
  let into = had
    ? target
    : { ...target, files: [...target.files, path], preview: src.preview === path ? path : target.preview };
  if (src.pinned.includes(path)) into = pinTab(into, path, true);
  return at !== undefined || !had ? moveTab(into, path, at ?? into.files.length) : into;
}
export const withoutTab = (s: TabState, path: string): TabState => ({
  ...s,
  files: s.files.filter((f) => f !== path),
  pinned: s.pinned.filter((f) => f !== path),
  preview: s.preview === path ? null : s.preview,
});
