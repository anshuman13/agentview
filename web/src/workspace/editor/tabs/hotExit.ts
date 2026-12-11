import { getState, setUi, subscribe } from '../../../app/store';
import { readText, saveText } from '../../../ui/util';
import { allBuffers, type Buffer, onBuffersChange, setBuffer } from '../buffers';
import type { TabState } from './tabs';
import { getGroups, getTabs, getTabsChat, onTabsChange, type OtherGroup, restoreGroups } from './tabStore';

// Hot exit: unsaved buffers and each chat's open tabs and groups are kept in this browser, so a reload brings them back.
export type View = { tabs: TabState; file: string | null; split: boolean; focused: 0 | 1; other: OtherGroup };
export type HotExit = { buffers: Record<string, Buffer>; views: Record<string, View> };

const KEY = 'agentview.hotExit';
const VIEWS_CAP = 20;
export const EMPTY_HOT_EXIT: HotExit = { buffers: {}, views: {} };

export function parseHotExit(raw: string | null): HotExit {
  try {
    const d = JSON.parse(raw ?? '') as Partial<HotExit>;
    return { buffers: d.buffers ?? {}, views: d.views ?? {} };
  } catch {
    return EMPTY_HOT_EXIT;
  }
}

// Saved and dropped buffers follow the store: a save or Don't Save removes the key, so it leaves the record too.
export function withBuffers(saved: HotExit, map: ReadonlyMap<string, Buffer>): HotExit {
  return { ...saved, buffers: Object.fromEntries(map) };
}

export function withView(saved: HotExit, chat: string, view: View): HotExit {
  const others = Object.entries(saved.views).filter(([c]) => c !== chat);
  return { ...saved, views: Object.fromEntries([...others.slice(-(VIEWS_CAP - 1)), [chat, view]]) };
}

// The file changed on disk after the buffer's text was read from it.
export const isStale = (buffer: Buffer | undefined, diskMtime: number | undefined) =>
  buffer?.mtime !== undefined && diskMtime !== undefined && buffer.mtime !== diskMtime;

let saved = parseHotExit(readText(KEY));
let timer: ReturnType<typeof setTimeout> | undefined;
let restoredChat = '';

function write() {
  clearTimeout(timer);
  timer = undefined;
  saved = withBuffers(saved, allBuffers());
  const chat = getTabsChat();
  if (chat && chat === getState().session.id) {
    const { split, focused, other } = getGroups();
    saved = withView(saved, chat, { tabs: getTabs(), file: getState().ui.openFile, split, focused, other });
  }
  saveText(KEY, JSON.stringify(saved));
}
const later = () => {
  clearTimeout(timer);
  timer = setTimeout(write, 300);
};

// Opens the chat's saved tabs once, when it shows with no file open.
function restoreView() {
  const { session, ui } = getState();
  if (!session.id || restoredChat === session.id) return;
  restoredChat = session.id;
  const view = saved.views[session.id];
  if (ui.openFile || !view?.file) return;
  restoreGroups(session.id, view);
  setUi({ openFile: view.file, follow: false });
}

export function startHotExit() {
  for (const [k, b] of Object.entries(saved.buffers)) setBuffer(k, b);
  onBuffersChange(later);
  onTabsChange(later);
  restoreView();
  let shown = getState().ui.openFile;
  subscribe(() => {
    restoreView();
    if (getState().ui.openFile !== shown) {
      shown = getState().ui.openFile;
      later();
    }
  });
  window.addEventListener('pagehide', () => timer && write());
}
