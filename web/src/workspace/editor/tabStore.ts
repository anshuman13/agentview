import { getState, setUi } from '../../app/store';
import { createStore } from '../../ui/hooks/createStore';
import { closeTabs, EMPTY_TABS, nextShown, reopenTab, stepTab, tabsOf, type TabState } from './tabs';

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

// A chat switch drops the split.
export function resetGroups() {
  groups.set({ split: false, focused: 0, other: NO_OTHER });
}

export function closeFiles(paths: string[]) {
  const before = getTabs();
  const after = closeTabs(before, paths);
  setTabs(after);
  if (!after.files.length && groups.get().split) return unsplit();
  const shown = getState().ui.openFile;
  const next = nextShown(before.files, after.files, shown);
  if (next !== shown) setUi({ openFile: next, follow: false });
}

export function reopenClosed() {
  const r = reopenTab(getTabs());
  if (!r) return;
  setTabs(r.state);
  setUi({ openFile: r.path, follow: false });
}

export function showTab(step: number) {
  const path = stepTab(getTabs(), getState().ui.openFile, step);
  if (path) setUi({ openFile: path, follow: false });
}
