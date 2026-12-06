import { useEffect, useState, type ReactElement, type RefObject } from 'react';
import { rememberOpen, rememberQuery } from '../../../../shared/text/searchRecent';
import { hasToken, searchTasks, TASK_CHIPS, toggleToken } from '../../../../shared/tasks/taskSearch';
import {
  Button,
  IconButton,
  EmptyState,
  FilterBar,
  type FilterBarProps,
  joinFilters,
  ListRow,
  sectionCount,
  SectionHeader,
  splitFilters,
  TokenField,
  type TokenFieldProps,
} from '../../ui';
import { useAssistantData } from '../data';
import { changeRecent, clearQueries, loadRecent, watchRecent } from '../data/ask/recent';
import { isTask } from '../data/ask/search';
import type { ItemRow } from '../data/sync';
import { Icon } from '../../ui/Icon';
import { openSearch, useView, type List } from '../view';
import '../../styles/features/meetings.css';

// / on Tasks opens the search when nothing else has focus.
export function useTaskSearch(list: List, root: RefObject<HTMLElement | null>) {
  const [query, setQuery] = useState<string | null>(null);
  useEffect(() => {
    if (list !== 'tasks') return setQuery(null);
    const key = (e: KeyboardEvent) => {
      const at = document.activeElement;
      if (
        e.key !== '/' ||
        e.metaKey ||
        e.ctrlKey ||
        root.current?.offsetParent == null ||
        (at && at !== document.body && !at.matches('[data-row]'))
      )
        return;
      e.preventDefault();
      setQuery((q) => q ?? '');
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [list]);
  return [query, setQuery] as const;
}

export function SearchBar({ query, setQuery }: { query: string; setQuery: (q: string | null) => void }) {
  return (
    <QueryField
      className="as-search"
      autoFocus
      query={query}
      onQuery={setQuery}
      placeholder="Search tasks"
      aria-label="Search tasks"
      enterKeyHint="search"
      onKeyDown={(e) => e.key === 'Escape' && setQuery(null)}
      end={<IconButton icon="close" label="Close search" onClick={() => setQuery(null)} />}
    />
  );
}

const CHIP_KEYS = TASK_CHIPS.map((c) => c.token);
const FILTERS = TASK_CHIPS.map((c) => ({ key: c.token, label: c.label }));

// A search field whose filter words show as tokens ("Due today"), the typed text after them.
export function QueryField({
  query,
  onQuery,
  ...rest
}: { query: string; onQuery: (q: string) => void } & Omit<
  TokenFieldProps,
  'tokens' | 'onRemove' | 'value' | 'onChange'
>) {
  const { on, text } = splitFilters(query, CHIP_KEYS);
  return (
    <TokenField
      {...rest}
      tokens={FILTERS.filter((f) => on.includes(f.key))}
      onRemove={(k) =>
        onQuery(
          joinFilters(
            on.filter((x) => x !== k),
            text,
          ),
        )
      }
      value={text}
      onChange={(e) => onQuery(joinFilters(on, e.target.value))}
    />
  );
}

const TOKEN = /^(is:|due:|@|#)\S/i;
export const queryTitle = (q: string) =>
  q.split(/(\s+)/).map((w, i) =>
    TOKEN.test(w) ? (
      <span key={i} className="sr-tok">
        {w}
      </span>
    ) : (
      w
    ),
  );

// A blank / field lists the last stored queries under the chips; a tap fills the field.
export const blankQueries = (queries: string[], query: string, picking: boolean) =>
  picking || query.trim() ? [] : queries.slice(0, 5);

export function RecentQueries({
  query,
  picking,
  onQuery,
}: {
  query: string;
  picking: boolean;
  onQuery: (q: string) => void;
}) {
  const [recent, setRecent] = useState(loadRecent);
  useEffect(() => watchRecent(setRecent), []);
  const qs = blankQueries(recent.queries, query, picking);
  if (!qs.length) return null;
  return (
    <section>
      <SectionHeader
        label="Recent searches"
        meta={
          <Button small variant="ghost" onMouseDown={(e) => e.preventDefault()} onClick={clearQueries}>
            Clear
          </Button>
        }
      />
      <div className="sr-hits" role="tree" aria-label="Recent searches">
        {qs.map((q) => (
          <ListRow
            key={q}
            size="nav"
            data-hit
            tabIndex={0}
            icon="history"
            label={queryTitle(q)}
            tip={q}
            aria-label={q}
            onClick={() => onQuery(q)}
          />
        ))}
      </div>
    </section>
  );
}

// The filter chips: on when the token is in the query, a press adds or removes it.
export const taskFilters = (query: string, onChange: (q: string) => void) => ({
  filters: FILTERS,
  on: CHIP_KEYS.filter((k) => hasToken(query, k)),
  onToggle: (k: string) => onChange(toggleToken(query, k)),
});

export function TaskChips({
  query,
  onChange,
  type,
}: {
  query: string;
  onChange: (q: string) => void;
  type?: FilterBarProps['type'];
}) {
  return <FilterBar className="task-chips" type={type} {...taskFilters(query, onChange)} />;
}

// All tasks and notes of the shown profile, ranked, not only the rows on screen.
export const slashSearch = (items: ItemRow[], filter: string, query: string, now = Date.now()) =>
  searchTasks(
    items.filter((r) => isTask(r) && (filter === 'all' || r.profile === filter)),
    query,
    now,
  );

// A task opened from the / results goes in the Search page recents, like a Search page hit.
export const rememberFound = (query: string, r: { profile: string; id: string }) =>
  changeRecent((p) => ({
    queries: rememberQuery(p.queries, query),
    opened: rememberOpen(p.opened, `task:${r.profile}:${r.id}`),
  }));

export const SearchEverything = ({ query }: { query: string }) => (
  <ListRow
    size="nav"
    icon={<Icon name="search" />}
    label={`Search everything for "${query.trim()}"`}
    onClick={() => openSearch(query.trim())}
    tabIndex={0}
  />
);

export function SearchResults({
  query,
  rows,
}: {
  query: string;
  rows: (rs: ItemRow[], key?: string, droppable?: boolean, mark?: string) => ReactElement;
}) {
  const { items } = useAssistantData();
  const { filter } = useView();
  const found = slashSearch(items, filter, query);
  return (
    <section className="as-results">
      <SectionHeader label="Results" count={sectionCount(found.length)} />
      {found.length ? (
        rows(found, undefined, false, query)
      ) : (
        <EmptyState look="line" size="sm" icon="search" title="No task matches" />
      )}
      <SearchEverything query={query} />
    </section>
  );
}
