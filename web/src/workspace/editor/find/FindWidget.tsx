import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { EditorView, type Panel, type ViewUpdate } from '@codemirror/view';
import type { EditorState, SelectionRange } from '@codemirror/state';
import { closeSearchPanel, getSearchQuery, search, setSearchQuery } from '@codemirror/search';
import { IconButton, TextField } from '../../../ui';
import {
  buildQuery,
  findScope,
  MATCH_CAP,
  matchCount,
  matchFrom,
  queryError,
  replaceAllChanges,
  replaceOneChange,
  setFindScope,
  type FindOptions,
} from './findQuery';
import {
  findHistory,
  findScopeShown,
  rememberQuery,
  replaceShown,
  showReplace,
  stepFind,
  toggleFindInSelection,
} from './find';

type Toggle = 'caseSensitive' | 'wholeWord' | 'regexp';
const TOGGLES: { key: Toggle; code: string; icon: string; label: string; keys: string }[] = [
  { key: 'caseSensitive', code: 'KeyC', icon: 'case-sensitive', label: 'Match Case', keys: '⌥⌘C' },
  { key: 'wholeWord', code: 'KeyW', icon: 'whole-word', label: 'Match Whole Word', keys: '⌥⌘W' },
  { key: 'regexp', code: 'KeyR', icon: 'regex', label: 'Use Regular Expression', keys: '⌥⌘R' },
];

// Preserve Case outlives the widget, like VS Code's.
let keepCase = false;

function countLabel(state: EditorState, error: string | null, search: string) {
  if (error) return 'Invalid pattern';
  if (!search) return 'No results';
  const { total, current } = matchCount(state, getSearchQuery(state));
  if (!total) return 'No results';
  return `${current || '?'} of ${total}${total >= MATCH_CAP ? '+' : ''}`;
}

// Up and Down in a field step through its last 20 queries; past the newest the field is empty.
function useHistory(list: () => string[], apply: (text: string) => void) {
  const at = useRef<number | null>(null);
  return (e: KeyboardEvent) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return false;
    const items = list();
    const now = at.current ?? items.length;
    const next = Math.min(Math.max(now + (e.key === 'ArrowUp' ? -1 : 1), 0), items.length);
    at.current = next;
    apply(items[next] ?? '');
    return true;
  };
}

// VS Code's find widget at the top right of the editor: Match Case, Whole Word and Regex toggles, Find in Selection,
// the match count, Previous and Next (Shift+Enter and Enter), Replace and Replace All with Preserve Case (not in
// read-only views), Esc closes.
function FindWidget({ view, state, opened }: { view: EditorView; state: EditorState; opened: SelectionRange }) {
  const query = getSearchQuery(state);
  const [text, setText] = useState(query.search);
  const [with_, setWith] = useState(query.replace);
  const [preserve, setPreserve] = useState(keepCase);
  const replacing = state.field(replaceShown, false) ?? false;
  const inSelection = !!state.field(findScope, false);
  const readOnly = state.readOnly;
  // Cmd+F with a selection puts it in the field.
  useEffect(() => setText(query.search), [query.search]);
  const error = queryError(query);
  const label = useMemo(() => countLabel(state, error, query.search), [state, error, query.search]);

  const set = (o: Partial<FindOptions>, jump = false) => {
    const { query: next } = buildQuery({
      search: query.search,
      caseSensitive: query.caseSensitive,
      wholeWord: query.wholeWord,
      regexp: query.regexp,
      replace: query.replace,
      ...o,
    });
    const hit = jump ? matchFrom(view.state, next, view.state.selection.main.from) : null;
    view.dispatch({
      effects: [setSearchQuery.of(next), ...(hit ? [EditorView.scrollIntoView(hit.from, { y: 'center' })] : [])],
      selection: hit ? { anchor: hit.from, head: hit.to } : undefined,
    });
  };
  const findHistoryKey = useHistory(
    () => findHistory.find,
    (t) => {
      setText(t);
      set({ search: t });
    },
  );
  const replaceHistoryKey = useHistory(
    () => findHistory.replace,
    (t) => {
      setWith(t);
      set({ replace: t });
    },
  );
  const togglePreserve = () => {
    keepCase = !keepCase;
    setPreserve(keepCase);
  };
  const replaceOne = () => {
    rememberQuery(view);
    const change = replaceOneChange(view.state, query, keepCase);
    if (change) view.dispatch({ changes: change, userEvent: 'input.replace' });
    stepFind(view, 1);
  };
  const replaceEvery = () => {
    rememberQuery(view);
    const changes = replaceAllChanges(view.state, query, keepCase);
    if (changes.length) view.dispatch({ changes, userEvent: 'input.replace.all' });
  };
  const close = () => {
    rememberQuery(view);
    closeSearchPanel(view);
    view.focus();
  };
  // Alt+Cmd+letter toggles, Cmd+G steps, Cmd+F and Alt+Cmd+F switch the replace row.
  const modKey = (e: KeyboardEvent): (() => void) | undefined => {
    const toggle = TOGGLES.find((t) => t.code === e.code);
    if (toggle && e.altKey) return () => set({ [toggle.key]: !query[toggle.key] }, true);
    if (e.code === 'KeyL' && e.altKey) return () => toggleFindInSelection(view, opened);
    if (e.code === 'KeyP' && e.altKey && !readOnly) return togglePreserve;
    if (e.code === 'KeyG' && !e.altKey) return () => stepFind(view, e.shiftKey ? -1 : 1);
    if (e.key.toLowerCase() !== 'f') return undefined;
    return () => {
      view.dispatch({ effects: showReplace.of(e.altKey) });
      (e.target as HTMLInputElement).select?.();
    };
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const run = e.metaKey || e.ctrlKey ? modKey(e) : e.key === 'Escape' ? close : undefined;
    if (!run) return;
    run();
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="cd-find" role="search" aria-label="Find in file" onKeyDown={onKeyDown}>
      {!readOnly && (
        <IconButton
          icon={replacing ? 'chevron-down' : 'chevron-right'}
          label="Toggle Replace"
          className="cd-find-expand"
          on={replacing}
          onClick={() => view.dispatch({ effects: showReplace.of(!replacing) })}
        />
      )}
      <div className="cd-find-rows">
        <div className="cd-find-row">
          <div className="cd-find-field" data-invalid={error ? true : undefined}>
            <TextField
              bare
              main-field="true"
              value={text}
              placeholder="Find"
              aria-label="Find"
              aria-invalid={error ? true : undefined}
              title={error ?? undefined}
              onChange={(e) => {
                setText(e.target.value);
                set({ search: e.target.value }, true);
              }}
              onKeyDown={(e) => {
                if (findHistoryKey(e)) return e.preventDefault();
                if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                e.preventDefault();
                stepFind(view, e.shiftKey ? -1 : 1);
              }}
            />
            {TOGGLES.map((t) => (
              <IconButton
                key={t.key}
                icon={t.icon}
                label={t.label}
                title={`${t.label} (${t.keys})`}
                toolbar
                on={query[t.key]}
                onClick={() => set({ [t.key]: !query[t.key] }, true)}
              />
            ))}
          </div>
          <span
            className={`small cd-find-count${error || label === 'No results' ? ' cd-find-none' : ''}`}
            role="status"
          >
            {label}
          </span>
          <IconButton icon="arrow-up" label="Previous Match (⇧Enter)" toolbar onClick={() => stepFind(view, -1)} />
          <IconButton icon="arrow-down" label="Next Match (Enter)" toolbar onClick={() => stepFind(view, 1)} />
          <IconButton
            icon="list-selection"
            label="Find in Selection (⌥⌘L)"
            toolbar
            on={inSelection}
            onClick={() => toggleFindInSelection(view, opened)}
          />
          <IconButton icon="close" label="Close (Escape)" toolbar onClick={close} />
        </div>
        {replacing && (
          <div className="cd-find-row">
            <div className="cd-find-field">
              <TextField
                bare
                value={with_}
                placeholder="Replace"
                aria-label="Replace"
                onChange={(e) => {
                  setWith(e.target.value);
                  set({ replace: e.target.value });
                }}
                onKeyDown={(e) => {
                  if (replaceHistoryKey(e)) return e.preventDefault();
                  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  if (e.metaKey || e.ctrlKey) replaceEvery();
                  else replaceOne();
                }}
              />
              <IconButton
                icon="preserve-case"
                label="Preserve Case"
                title="Preserve Case (⌥⌘P)"
                toolbar
                on={preserve}
                onClick={togglePreserve}
              />
            </div>
            <IconButton icon="replace" label="Replace (Enter)" toolbar onClick={replaceOne} />
            <IconButton icon="replace-all" label="Replace All (⌘Enter)" toolbar onClick={replaceEvery} />
          </div>
        )}
      </div>
    </div>
  );
}

// CodeMirror's search panel, drawn by FindWidget in its own React root; the panel host floats it over the text.
function findPanel(view: EditorView): Panel {
  const dom = document.createElement('div');
  dom.className = 'cd-find-host';
  const root = createRoot(dom);
  const opened = view.state.selection.main;
  const render = () => root.render(<FindWidget view={view} state={view.state} opened={opened} />);
  return {
    dom,
    top: true,
    mount() {
      flushSync(render);
      dom.querySelector<HTMLInputElement>('[main-field]')?.select();
    },
    update(u: ViewUpdate) {
      const effects = u.transactions.some((tr) =>
        tr.effects.some((e) => e.is(setSearchQuery) || e.is(showReplace) || e.is(setFindScope)),
      );
      if (u.docChanged || u.selectionSet || effects) render();
    },
    destroy() {
      setTimeout(() => {
        root.unmount();
        if (view.dom.isConnected && view.state.field(findScope, false))
          view.dispatch({ effects: setFindScope.of(null) });
      });
    },
  };
}

export const findWidget = [
  search({ top: true, literal: true, createPanel: findPanel }),
  replaceShown,
  findScope,
  findScopeShown,
];
