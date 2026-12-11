import { getState, setUi } from '../../app/store';
import { createStore } from '../../ui/hooks/createStore';
import { closeTabs, EMPTY_TABS, nextShown, reopenTab, stepTab, type TabState } from './tabs';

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

export function closeFiles(paths: string[]) {
  const before = getTabs();
  const after = closeTabs(before, paths);
  setTabs(after);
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
