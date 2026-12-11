import { useEffect, useRef } from 'react';
import { getState, setUi } from '../../store';
import { sideChat } from '../../../chat/chatActions';
import { requestFind } from '../../../chat/transcript/FindBar';
import { openSearch, useView, type View } from '../../../hub/view';
import { command } from '../../../ui/util';
import { findFocus, findScope } from './findScope';
import { MAC } from './keys';
import { activeEditorView } from '../../../workspace/editor/commands';
import { openSwitcher } from '../../../workspace/files/switcherPrefix';
import { openKeybindings } from '../../../workspace/editor/keys/keybindings';

// ⌘K outside an editor or terminal (they own it), so ⌘S right after opens Keyboard Shortcuts.
const CHORD_MS = 2000;
let chordAt = 0;
const ownsK = (e: KeyboardEvent) => e.target instanceof Element && !!e.target.closest('.cm-editor, .xterm');

const shown = (selector: string) => document.querySelector<HTMLElement>(selector)?.offsetParent != null;

let pressed: Element | null = null;
const onPress = (e: PointerEvent) => {
  pressed = e.target instanceof Element ? e.target : null;
};

function find(e: KeyboardEvent, view: View) {
  const at = document.activeElement;
  const focus = findFocus(at, pressed);
  const scope = findScope({
    focus,
    chatShown: shown('.brief .tr'),
    codexShown: shown('.as-editor .assistant'),
    list: view.open || view.tag ? null : view.list,
  });
  if (!scope) return;
  e.preventDefault();
  if (scope === 'chat') {
    const query = focus === 'sidebar' && at instanceof HTMLInputElement ? at.value.trim() : '';
    const sessionId = getState().session.sessionId;
    if (query && sessionId) requestFind({ sessionId, query, at: null }, true);
    else window.dispatchEvent(new Event('agentview:find'));
  } else if (scope === 'tasks') {
    const el = document.querySelector<HTMLElement>('.assistant [aria-label="Search tasks"]');
    if (el instanceof HTMLInputElement) el.focus();
    else el?.click();
  } else if (scope === 'wiki') document.querySelector<HTMLInputElement>('.wk-search input')?.focus();
  else if (view.list === 'search' && !view.open)
    document.querySelector<HTMLInputElement>('.assistant input[aria-label="Search"]')?.focus();
  else openSearch(window.getSelection()?.toString().trim() ?? '');
}

type KeyRow = { match: (e: KeyboardEvent) => boolean; run: (e: KeyboardEvent) => void; own?: boolean };

type Toggles = {
  toggleChat: () => void;
  toggleSidebar: () => void;
  toggleTerminal: () => void;
  switchEditor: () => void;
};

export function useWorkbenchKeys({ toggleChat, toggleSidebar, toggleTerminal, switchEditor }: Toggles) {
  const shownView = useView();
  const view = useRef(shownView);
  view.current = shownView;
  // biome-ignore lint/correctness/useExhaustiveDependencies: listens once per mount; the toggles only call setters and the view comes from a ref
  useEffect(() => {
    const plain = (key: string) => (e: KeyboardEvent) => e.key.toLowerCase() === key && !e.shiftKey;
    const table: KeyRow[] = [
      { match: (e) => plain('f')(e) && !e.altKey, run: (e) => find(e, view.current), own: true },
      {
        match: (e) => plain('s')(e) && !e.altKey && Date.now() - chordAt < CHORD_MS,
        run: () => {
          chordAt = 0;
          openKeybindings();
        },
      },
      {
        match: (e) => plain('k')(e) && !e.altKey && !ownsK(e),
        run: () => {
          chordAt = Date.now();
        },
      },
      { match: (e) => e.key.toLowerCase() === 'p', run: () => setUi({ switcherOpen: true }) },
      { match: (e) => e.key.toLowerCase() === 'o' && e.shiftKey && !!activeEditorView(), run: () => openSwitcher('@') },
      { match: (e) => plain('t')(e) && !e.altKey && !!activeEditorView(), run: () => openSwitcher('#') },
      { match: (e) => e.key.toLowerCase() === 'o', run: () => setUi({ repoPicker: true }) },
      { match: (e) => e.key === ';', run: () => sideChat() },
      { match: (e) => e.code === 'KeyB' && e.altKey, run: () => toggleChat() },
      { match: (e) => e.key.toLowerCase() === 'b', run: () => toggleSidebar() },
      { match: (e) => e.key.toLowerCase() === 'j', run: () => toggleTerminal() },
      { match: plain('e'), run: () => switchEditor() },
      {
        match: (e) => e.key === ',',
        run: () => {
          command('page:settings');
          setTimeout(() => window.dispatchEvent(new Event('settings:search')), 50);
        },
      },
      {
        match: plain('i'),
        run: () => {
          command('assistant');
          setTimeout(() => window.dispatchEvent(new Event('assistant:focus')), 50);
        },
      },
    ];
    const onKey = (e: KeyboardEvent) => {
      if (!(MAC ? e.metaKey : e.ctrlKey)) return;
      const row = table.find((r) => r.match(e));
      if (!row) return;
      if (!row.own) e.preventDefault();
      row.run(e);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPress, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPress, true);
    };
  }, []);
}
