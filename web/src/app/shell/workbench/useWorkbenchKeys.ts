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
import { commandStroke, isWorkbenchKey, startsChord } from '../../../workspace/editor/keys/workbenchKeys';

// A chord's first stroke (⌘K of ⌘K ⌘S) outside an editor or terminal, which run their own chords.
const CHORD_MS = 2000;
const chord = { stroke: '', at: 0 };
const ownsKeys = (e: KeyboardEvent) => e.target instanceof Element && !!e.target.closest('.cm-editor, .xterm');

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

// A workbench command: its id in WORKBENCH_KEYS (key changes come from the Keyboard Shortcuts page), when it applies,
// and whether its handler decides on preventDefault itself.
type KeyRow = { id: string; run: (e: KeyboardEvent) => void; when?: () => boolean; own?: boolean };

// Runs the row whose key the stroke ends, or keeps the stroke when it starts a chord. A key the editor or terminal
// already ran (⌘I ending ⌘K ⌘I) is theirs.
function runKey(e: KeyboardEvent, table: KeyRow[]) {
  const stroke = commandStroke(e, MAC);
  if (!stroke || (e.defaultPrevented && ownsKeys(e))) return;
  const first = Date.now() - chord.at < CHORD_MS ? chord.stroke : '';
  chord.stroke = '';
  const strokes = first ? `${first} ${stroke}` : stroke;
  const row = table.find((r) => isWorkbenchKey(strokes, r.id) && (r.when?.() ?? true));
  if (row) {
    if (!row.own) e.preventDefault();
    row.run(e);
  } else if (!first && startsChord(stroke) && !ownsKeys(e)) {
    chord.stroke = stroke;
    chord.at = Date.now();
  }
}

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
    const table: KeyRow[] = [
      { id: 'workbench.find', run: (e) => find(e, view.current), own: true },
      { id: 'workbench.keybindings', run: () => openKeybindings() },
      { id: 'workbench.quickOpen', run: () => setUi({ switcherOpen: true }) },
      { id: 'workbench.symbol', when: () => !!activeEditorView(), run: () => openSwitcher('@') },
      { id: 'workbench.workspaceSymbol', when: () => !!activeEditorView(), run: () => openSwitcher('#') },
      { id: 'workbench.repo', run: () => setUi({ repoPicker: true }) },
      { id: 'workbench.sideChat', run: () => sideChat() },
      { id: 'workbench.toggleChat', run: () => toggleChat() },
      { id: 'workbench.toggleSidebar', run: () => toggleSidebar() },
      { id: 'workbench.terminal', run: () => toggleTerminal() },
      { id: 'workbench.switchEditor', run: () => switchEditor() },
      {
        id: 'workbench.settings',
        run: () => {
          command('page:settings');
          setTimeout(() => window.dispatchEvent(new Event('settings:search')), 50);
        },
      },
      {
        id: 'workbench.assistant',
        run: () => {
          command('assistant');
          setTimeout(() => window.dispatchEvent(new Event('assistant:focus')), 50);
        },
      },
    ];
    const onKey = (e: KeyboardEvent) => runKey(e, table);
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPress, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPress, true);
    };
  }, []);
}
