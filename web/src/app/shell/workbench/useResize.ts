import { useEffect, useState, type PointerEvent } from 'react';
import { save, stored } from '../../../ui/util';

function drag(e: PointerEvent, move: (ev: globalThis.PointerEvent) => void, cls: string) {
  e.preventDefault();
  document.body.classList.add(cls);
  const up = () => {
    document.body.classList.remove(cls);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

// Min sizes come from the layout tokens; the fallbacks match tokens.css for tests without styles.
function px(name: string, fallback: number) {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || fallback;
}

export type Limits = {
  bar: number;
  sideMin: number;
  sideMax: number;
  chatMin: number;
  pageMin: number;
  pageFit: number;
};

function limits(): Limits {
  return {
    bar: px('--activitybar-w', 48),
    sideMin: px('--sidebar-min', 200),
    sideMax: px('--sidebar-max', 640),
    chatMin: px('--chat-min', 360),
    pageMin: px('--page-min', 360),
    pageFit: px('--page-fit', 440),
  };
}

// Whether the sidebar fits beside the page (and the chat, when it is open beside it): below this it collapses.
export const sidebarFits = (win: number, chat: boolean, l: Limits) =>
  win >= 700 && win - l.bar - (chat ? l.chatMin : 0) - l.sideMin >= l.pageMin;

// The widths the sidebar and chat show in a window: the page beside them gives up width last. Until the page has
// --page-fit, the chat shrinks to its minimum first, then the sidebar to its minimum; the saved widths stay as they are.
export function fitPanes(
  win: number,
  pref: { side: number; chat: number },
  open: { side: boolean; chat: boolean },
  l: Limits,
) {
  const avail = win - l.bar;
  let side = open.side ? Math.min(Math.max(pref.side, l.sideMin), l.sideMax) : 0;
  let chat = open.chat ? Math.max(pref.chat, l.chatMin) : 0;
  const over = () => side + chat + l.pageFit - avail;
  // Once the sidebar no longer fits, the chat stays at its minimum and the page takes the rest.
  if (open.chat && !sidebarFits(win, true, l)) chat = l.chatMin;
  if (open.chat && over() > 0) chat = Math.max(l.chatMin, chat - over());
  if (open.side && over() > 0) side = Math.max(l.sideMin, side - over());
  return { side: side || l.sideMin, chat: chat || Math.max(pref.chat, l.chatMin) };
}

// `sidebar` and `chat` say which panes are open beside the page; `fit` folds the sidebar away when the window gets
// too narrow for it and brings it back when it fits again.
export function useResize({ sidebar, chat, fit }: { sidebar: boolean; chat: boolean; fit: (fits: boolean) => void }) {
  const [chatW, setChatW] = useState(() => stored<number>('agentview.chatW', 480) || 480);
  const [termH, setTermH] = useState(() => stored<number>('agentview.termH', 240) || 240);
  const [sideW, setSideW] = useState(() => stored<number>('agentview.sideW', 300) || 300);
  const [winW, setWinW] = useState(() => window.innerWidth);

  useEffect(() => {
    const resize = () => setWinW(window.innerWidth);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  useEffect(() => {
    save('agentview.chatW', chatW);
    save('agentview.termH', termH);
    save('agentview.sideW', sideW);
  }, [chatW, termH, sideW]);

  const l = limits();
  const fits = sidebarFits(winW, chat, l);
  useEffect(() => fit(fits), [fit, fits]);
  const shown = fitPanes(winW, { side: sideW, chat: chatW }, { side: sidebar, chat }, l);
  // A drag keeps --page-fit for the page and never saves a width under a minimum, however narrow the window.
  const avail = () => window.innerWidth - l.bar - l.pageFit;

  const startResize = (e: PointerEvent) =>
    drag(
      e,
      (ev) =>
        setChatW(
          Math.round(
            Math.max(l.chatMin, Math.min(window.innerWidth - ev.clientX, avail() - (sidebar ? shown.side : 0))),
          ),
        ),
      'resizing',
    );
  const startTermResize = (e: PointerEvent) =>
    drag(
      e,
      (ev) =>
        setTermH(Math.round(Math.min(Math.max(window.innerHeight - 22 - ev.clientY, 100), window.innerHeight - 200))),
      'resizing-v',
    );
  const startSideResize = (e: PointerEvent) => {
    const left = (e.currentTarget.previousElementSibling as HTMLElement).getBoundingClientRect().left;
    drag(
      e,
      (ev) =>
        setSideW(
          Math.round(Math.max(l.sideMin, Math.min(ev.clientX - left, l.sideMax, avail() - (chat ? shown.chat : 0)))),
        ),
      'resizing',
    );
  };
  return { chatW: shown.chat, termH, sideW: shown.side, startResize, startTermResize, startSideResize };
}
