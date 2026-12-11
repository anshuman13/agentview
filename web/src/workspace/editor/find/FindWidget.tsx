import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { EditorView, type Panel, type ViewUpdate } from '@codemirror/view';
import type { EditorState } from '@codemirror/state';
import { closeSearchPanel, getSearchQuery, replaceAll, replaceNext, search, setSearchQuery } from '@codemirror/search';
import { IconButton, TextField } from '../../../ui';
import { buildQuery, MATCH_CAP, matchCount, matchFrom, queryError, stepMatch, type FindOptions } from './findQuery';
import { replaceShown, showReplace } from './find';

type Toggle = 'caseSensitive' | 'wholeWord' | 'regexp';
const TOGGLES: { key: Toggle; code: string; icon: string; label: string; keys: string }[] = [
  { key: 'caseSensitive', code: 'KeyC', icon: 'case-sensitive', label: 'Match Case', keys: '⌥⌘C' },
  { key: 'wholeWord', code: 'KeyW', icon: 'whole-word', label: 'Match Whole Word', keys: '⌥⌘W' },
  { key: 'regexp', code: 'KeyR', icon: 'regex', label: 'Use Regular Expression', keys: '⌥⌘R' },
];

function countLabel(state: EditorState, error: string | null, search: string) {
  if (error) return 'Invalid pattern';
  if (!search) return 'No results';
  const { total, current } = matchCount(state, getSearchQuery(state));
  if (!total) return 'No results';
  return `${current || '?'} of ${total}${total >= MATCH_CAP ? '+' : ''}`;
}

// VS Code's find widget at the top right of the editor: Match Case, Whole Word and Regex toggles, the match count,
// Previous and Next (Shift+Enter and Enter), Replace and Replace All (not in read-only views), Esc closes.
function FindWidget({ view, state }: { view: EditorView; state: EditorState }) {
  const query = getSearchQuery(state);
  const [text, setText] = useState(query.search);
  const [with_, setWith] = useState(query.replace);
  const replacing = state.field(replaceShown, false) ?? false;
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
  const step = (dir: 1 | -1) => {
    const hit = stepMatch(view.state, query, dir);
    if (hit)
      view.dispatch({
        selection: { anchor: hit.from, head: hit.to },
        effects: EditorView.scrollIntoView(hit.from, { y: 'center' }),
        userEvent: 'select.search',
      });
  };
  const close = () => {
    closeSearchPanel(view);
    view.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const toggle = TOGGLES.find((t) => t.code === e.code);
    if (toggle && e.altKey && (e.metaKey || e.ctrlKey)) set({ [toggle.key]: !query[toggle.key] }, true);
    else if (e.key === 'Escape') close();
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      view.dispatch({ effects: showReplace.of(e.altKey) });
      (e.target as HTMLInputElement).select?.();
    } else return;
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
                if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                e.preventDefault();
                step(e.shiftKey ? -1 : 1);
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
          <IconButton icon="arrow-up" label="Previous Match (⇧Enter)" toolbar onClick={() => step(-1)} />
          <IconButton icon="arrow-down" label="Next Match (Enter)" toolbar onClick={() => step(1)} />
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
                  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  if (e.metaKey || e.ctrlKey) replaceAll(view);
                  else replaceNext(view);
                }}
              />
            </div>
            <IconButton icon="replace" label="Replace (Enter)" toolbar onClick={() => replaceNext(view)} />
            <IconButton icon="replace-all" label="Replace All (⌘Enter)" toolbar onClick={() => replaceAll(view)} />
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
  const render = () => root.render(<FindWidget view={view} state={view.state} />);
  return {
    dom,
    top: true,
    mount() {
      flushSync(render);
      dom.querySelector<HTMLInputElement>('[main-field]')?.select();
    },
    update(u: ViewUpdate) {
      const effects = u.transactions.some((tr) => tr.effects.some((e) => e.is(setSearchQuery) || e.is(showReplace)));
      if (u.docChanged || u.selectionSet || effects) render();
    },
    destroy() {
      setTimeout(() => root.unmount());
    },
  };
}

export const findWidget = [search({ top: true, literal: true, createPanel: findPanel }), replaceShown];
