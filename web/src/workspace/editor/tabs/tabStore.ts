import { getState, type OpenRev, setUi } from '../../../app/store';
import { createStore } from '../../../ui/hooks/createStore';
import { bufferKey, getBuffer } from '../buffers';
import { addEditorCommands } from '../commands';
import { enablePreview } from '../settings';
import { isDocPath } from '../../fileApi';
import { isTablePath } from '../../docs/csv';
import { movePathsNav } from '../nav/navHistory';
import { openSwitcher } from '../../files/switcherPrefix';
import {
  closeTabs,
  comparePath,
  compareSides,
  EMPTY_TABS,
  isCompare,
  keepTab,
  movedPath,
  moveTabs,
  nextShown,
  othersOf,
  pinTab,
  openTab,
  reopenTab,
  stepTab,
  swapTab,
  tabName,
  tabsOf,
  takeTab,
  type TabState,
  untitledName,
  withoutTab,
} from './tabs';

// The open file tabs of one chat: a new chat starts from its recent files.
const tabs = createStore<TabState>(EMPTY_TABS);
let tabsChat = '';
export const getTabs = tabs.get;
export const setTabs = tabs.set;
export const useTabs = () => tabs.use();
export const getTabsChat = () => tabsChat;
export function setTabsChat(chat: string) {
  tabsChat = chat;
}

// Editor groups: `tabs` and `ui.openFile` are always the focused group's; the other group of a split waits here
// and swaps in when it takes focus, so following the agent, chat links and the switcher drive the focused group.
export type Group = 0 | 1;
type OpenFrom = NonNullable<ReturnType<typeof getState>['ui']['openFrom']>;
export type OtherGroup = { tabs: TabState; file: string | null; from: OpenFrom | null };
type Groups = { split: boolean; focused: Group; other: OtherGroup };
const NO_OTHER: OtherGroup = { tabs: EMPTY_TABS, file: null, from: null };
const groups = createStore<Groups>({ split: false, focused: 0, other: NO_OTHER });
export const useGroups = () => groups.use();
export const getGroups = groups.get;

// Splits the editor: the focused group's file opens again in a new group on the right, which takes focus.
export function splitEditor() {
  const { openFile, openFrom } = getState().ui;
  if (groups.get().split || !openFile) return;
  groups.set({ split: true, focused: 1, other: { tabs: getTabs(), file: openFile, from: openFrom ?? null } });
  setTabs(tabsOf([openFile]));
}

export function focusGroup(g: Group) {
  const { split, focused, other } = groups.get();
  if (!split || g === focused) return;
  const { openFile, openFrom } = getState().ui;
  groups.set({ split, focused: g, other: { tabs: getTabs(), file: openFile, from: openFrom ?? null } });
  setTabs(other.tabs);
  setUi({ openFile: other.file, openFrom: other.from, openLine: null });
}

// The focused group's last tab closed: the other group fills the editor again.
function unsplit() {
  const { other } = groups.get();
  groups.set({ split: false, focused: 0, other: NO_OTHER });
  setTabs(other.tabs);
  setUi({ openFile: other.file, openFrom: other.from, openLine: null });
}

// Hot exit brings back a chat's saved tabs and groups after a reload.
export function restoreGroups(chat: string, v: { tabs: TabState; split: boolean; focused: Group; other: OtherGroup }) {
  tabsChat = chat;
  tabs.set(v.tabs);
  groups.set({ split: v.split, focused: v.focused, other: v.other });
}
export function onTabsChange(l: () => void) {
  tabs.subscribe(l);
  groups.subscribe(l);
}

// A chat switch drops the split.
export function resetGroups() {
  groups.set({ split: false, focused: 0, other: NO_OTHER });
}

export function closeFiles(paths: string[]) {
  for (const p of paths) tabRevs.delete(p);
  const before = getTabs();
  const after = closeTabs(before, paths);
  setTabs(after);
  if (!after.files.length && groups.get().split) return unsplit();
  const shown = getState().ui.openFile;
  const back = shown && paths.includes(shown) ? compareFrom.get(shown) : undefined;
  const next = back && after.files.includes(back) ? back : nextShown(before.files, after.files, shown);
  if (next !== shown) setUi({ openFile: next, follow: false });
}

// A deleted file or folder: its tabs close in both groups and leave the reopen stack.
export function dropPaths(gone: (p: string) => boolean) {
  const g = groups.get();
  if (g.split) {
    const before = g.other.tabs;
    const after = closeTabs(before, before.files.filter(gone));
    if (!after.files.length) groups.set({ split: false, focused: 0, other: NO_OTHER });
    else {
      const file = nextShown(before.files, after.files, g.other.file);
      groups.set({
        ...g,
        other: { ...g.other, tabs: { ...after, closed: after.closed.filter((p) => !gone(p)) }, file },
      });
    }
  }
  closeFiles(getTabs().files.filter(gone));
  const t = getTabs();
  setTabs({ ...t, closed: t.closed.filter((p) => !gone(p)) });
}

export function reopenClosed() {
  const r = reopenTab(getTabs());
  if (!r) return;
  setTabs(r.state);
  setUi({ openFile: r.path, follow: false });
}

export function showTab(step: number) {
  const path = stepTab(getTabs(), getState().ui.openFile, step);
  if (path) setUi(tabFile(path));
}

// Palette entries for the tab strip; Close Other Editors leaves files with unsaved text open.
const shownFile = () => getState().ui.openFile;
addEditorCommands([
  {
    id: 'editor:tabs.reopen',
    label: 'View: Reopen Closed Editor',
    key: 'Mod-Shift-t',
    run: () => {
      reopenClosed();
      return true;
    },
  },
  {
    id: 'editor:tabs.closeOthers',
    label: 'View: Close Other Editors',
    key: '',
    run: () => {
      const shown = shownFile();
      const chat = getState().session.id;
      if (shown) closeFiles(othersOf(getTabs(), shown).filter((f) => !getBuffer(bufferKey(chat, f))));
      return true;
    },
  },
  {
    id: 'editor:tabs.pin',
    label: 'View: Pin or Unpin Editor',
    key: '',
    run: () => {
      const shown = shownFile();
      if (shown) setTabs(pinTab(getTabs(), shown, !getTabs().pinned.includes(shown)));
      return true;
    },
  },
]);

// A renamed file or folder: tabs in both groups, the shown file and the reopen stack follow it.
export function movePaths(from: string, to: string) {
  movePathsNav(from, to);
  setTabs(moveTabs(getTabs(), from, to));
  const g = groups.get();
  const file = g.other.file && movedPath(g.other.file, from, to);
  groups.set({ ...g, other: { ...g.other, tabs: moveTabs(g.other.tabs, from, to), file } });
  const shown = getState().ui.openFile;
  if (shown && movedPath(shown, from, to) !== shown) setUi({ openFile: movedPath(shown, from, to), follow: false });
}

// The text an untitled tab starts with, such as a tool's output opened from the chat.
const untitledSeeds = new Map<string, string>();
export const untitledSeed = (path: string) => untitledSeeds.get(path) ?? '';

// ⌘N: a new untitled tab in the focused group, shown at once, empty or holding text.
export function newUntitled(text = '') {
  const path = untitledName([...getTabs().files, ...groups.get().other.tabs.files]);
  untitledSeeds.set(path, text);
  setTabs(openTab(getTabs(), path));
  setUi({ openFile: path, follow: false });
  return path;
}

// Save As: the file's tabs in both groups and the shown file take the new path.
export function swapPath(from: string, to: string) {
  setTabs(swapTab(getTabs(), from, to));
  const g = groups.get();
  groups.set({
    ...g,
    other: { ...g.other, tabs: swapTab(g.other.tabs, from, to), file: g.other.file === from ? to : g.other.file },
  });
  if (getState().ui.openFile === from) setUi({ openFile: to, follow: false });
}

// A single click in the Explorer, quick open, search, references or Problems opens a preview tab, which the
// next preview open replaces; CodePane's tab effect takes the mark when it adds the tab.
let previewNext: string | null = null;
export function openPreview(path: string, ui: Partial<ReturnType<typeof getState>['ui']> = {}) {
  previewNext = enablePreview.get() && getState().ui.openFile !== path ? path : null;
  setUi({ openFile: path, follow: false, ...ui });
}
export function takePreview(path: string) {
  const on = previewNext === path;
  previewNext = null;
  return on;
}

// Editing, a double-click or Keep Editor: the preview tab stays as a normal tab.
export function keepFile(path: string | null) {
  if (path === previewNext) previewNext = null;
  if (path && getTabs().preview === path) setTabs(keepTab(getTabs(), path));
}

// The rendered Markdown or CSV view per group and file, on by default; ⌘\ then shows the document in both groups.
const docViews = createStore<Readonly<Record<string, boolean>>>({});
const docKey = (g: Group, path: string) => `${g}\n${path}`;
export const useDocView = (g: Group, path: string) => docViews.use((m) => m[docKey(g, path)] ?? true);
export const setDocView = (g: Group, path: string, on: boolean) =>
  docViews.set({ ...docViews.get(), [docKey(g, path)]: on });

// ⌘K V: the focused file's source stays in this group and its document opens in the other one, splitting if needed.
export function openPreviewToSide() {
  const path = getState().ui.openFile;
  if (!path || !(isDocPath(path) || isTablePath(path))) return false;
  const g = groups.get();
  const source = g.focused;
  if (!g.split) {
    splitEditor();
    focusGroup(source);
  } else {
    const from = getState().ui.openFrom ?? null;
    groups.set({ ...g, other: { tabs: openTab(g.other.tabs, path), file: path, from } });
  }
  setDocView(source, path, false);
  setDocView((1 - source) as Group, path, true);
  return true;
}

// Compare Files: the Explorer's Select for Compare holds the left file until Compare with Selected or a new pick.
const compareFirst = createStore<string | null>(null);
export const useCompareSelected = () => compareFirst.use();
export const selectForCompare = (path: string) => compareFirst.set(path);
// The file each compare tab was opened from: Esc or closing the tab shows it again.
const compareFrom = new Map<string, string>();

export function openCompare(a: string, b: string) {
  const path = comparePath(a, b);
  const from = getState().ui.openFile;
  compareFrom.set(path, from && !isCompare(from) ? from : a);
  compareFirst.set(null);
  setTabs(openTab(getTabs(), path));
  setUi({ openFile: path, follow: false });
}

export function swapCompare(path: string) {
  const [a, b] = compareSides(path);
  const to = comparePath(b, a);
  compareFrom.set(to, compareFrom.get(path) ?? a);
  swapPath(path, to);
}

addEditorCommands([
  {
    id: 'editor:compare.with',
    label: 'File: Compare Active File With...',
    key: '',
    run: () => {
      const shown = shownFile();
      if (!shown || isCompare(shown)) return false;
      openSwitcher('', {
        placeholder: `Select a file to compare with ${tabName(shown)}`,
        run: (b) => openCompare(shown, b),
      });
      return true;
    },
  },
]);

// Moves a tab of the focused group into the other one at `at` (the end by default), splitting first if there is one
// group. The tab keeps its pin, preview mark and document view (unsaved text is per file), the target group takes
// focus and shows it, and a group left empty closes.
export function moveToOtherGroup(path: string, at?: number) {
  const g = groups.get();
  const src = getTabs();
  if (!src.files.includes(path) || (!g.split && src.files.length < 2)) return false;
  const { openFile } = getState().ui;
  const openFrom = getState().ui.openFrom ?? null;
  const to = (1 - g.focused) as Group;
  const target = g.split ? g.other.tabs : EMPTY_TABS;
  const into = takeTab(target, src, path, at);
  const rest = withoutTab(src, path);
  setDocView(to, path, docViews.get()[docKey(g.focused, path)] ?? true);
  if (into.preview === path) previewNext = path;
  const from = openFile === path ? openFrom : g.other.from;
  if (!rest.files.length) groups.set({ split: false, focused: 0, other: NO_OTHER });
  else {
    const file = nextShown(src.files, rest.files, openFile);
    groups.set({
      split: true,
      focused: to,
      other: { tabs: rest, file, from: file === openFile ? openFrom : null },
    });
  }
  setTabs(into);
  setUi({ openFile: path, openFrom: from, openLine: null, follow: false });
  return true;
}

// ⌃⌘← / ⌃⌘→: the shown tab moves into the left or right group; with one group it splits.
export function moveShownToGroup(dir: -1 | 1) {
  const g = groups.get();
  const shown = getState().ui.openFile;
  if (!shown || (g.split && g.focused === (dir < 0 ? 0 : 1))) return false;
  return moveToOtherGroup(shown);
}

// A file tab dragged from one group: the other group's strip and editor area take it, `over` gets the drop shade.
type TabDrag = { group: Group; path: string; over: Group | null };
const tabDrag = createStore<TabDrag | null>(null);
export const useTabDrag = () => tabDrag.use();
export const startTabDrag = (group: Group, path: string) => tabDrag.set({ group, path, over: null });
export const endTabDrag = () => tabDrag.set(null);
export const canDropTab = (group: Group) => {
  const d = tabDrag.get();
  return Boolean(d && d.group !== group);
};
export function dragOverGroup(group: Group | null) {
  const d = tabDrag.get();
  if (d && d.over !== group) tabDrag.set({ ...d, over: group });
}
export function dropTab(group: Group, at?: number) {
  const d = tabDrag.get();
  tabDrag.set(null);
  if (!d || d.group === group) return false;
  focusGroup(d.group);
  return moveToOtherGroup(d.path, at);
}

addEditorCommands([
  {
    id: 'editor:group.movePrev',
    label: 'View: Move Editor into Previous Group',
    key: 'Ctrl-Mod-ArrowLeft',
    run: () => moveShownToGroup(-1),
  },
  {
    id: 'editor:group.moveNext',
    label: 'View: Move Editor into Next Group',
    key: 'Ctrl-Mod-ArrowRight',
    run: () => moveShownToGroup(1),
  },
]);

// Open All Changes: a tab per file in order, the first shown; a tab it opened shows its commit diff again when
// picked, until it closes or the next Open All.
const tabRevs = new Map<string, OpenRev>();
export const tabFile = (path: string) => ({ openFile: path, follow: false, openRev: tabRevs.get(path) ?? null });
export function openAll(files: { path: string; rev?: OpenRev }[]) {
  if (!files.length) return;
  tabRevs.clear();
  let t = getTabs();
  for (const f of files) {
    t = openTab(t, f.path);
    if (f.rev) tabRevs.set(f.path, f.rev);
  }
  setTabs(t);
  setUi(tabFile(files[0].path));
}
