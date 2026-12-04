import { useEffect, useState, type ReactElement, type RefObject } from 'react';
import { rememberOpen, rememberQuery } from '../../../../shared/searchRecent';
import { hasToken, searchTasks, TASK_CHIPS, toggleToken } from '../../../../shared/taskSearch';
import { Button, Chip } from '../../ui/Button';
import { useAssistantData } from '../data';
import { changeRecent, clearQueries, loadRecent, watchRecent } from '../data/ask/recent';
import { isTask } from '../data/ask/search';
import type { ItemRow } from '../data/sync';
import { Icon } from '../../ui/Icon';
import { IconButton } from '../../ui/Button';
import { EmptyState } from '../../ui/Panel';
import { Row } from '../../ui/Row';
import { Section, sectionCount } from '../../ui/Section';
import { openSearch, useView, type List } from '../view';
import '../../styles/features/meetings.css';

// / on Tasks opens the search when nothing else has focus.
export function useTaskSearch(list: List, root: RefObject<HTMLElement | null>) {
  const [query, setQuery] = useState<string | null>(null);
  useEffect(() => {
    if (list !== 'tasks') return setQuery(null);
    const key = (e: KeyboardEvent) => {
      const at = document.activeElement;
      if (e.key !== '/' || e.metaKey || e.ctrlKey || root.current?.offsetParent == null || (at && at !== document.body && !at.matches('[data-row]'))) return;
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
    <div className="as-search">
      <Icon name="search" />
      <input autoFocus value={query} placeholder="Search tasks" aria-label="Search tasks" enterKeyHint="search" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQuery(null)} />
      <IconButton icon="close" label="Close search" onClick={() => setQuery(null)} />
    </div>
  );
}

const TOKEN = /^(is:|due:|@|#)\S/i;
export const queryTitle = (q: string) => q.split(/(\s+)/).map((w, i) => (TOKEN.test(w) ? <span key={i} className="sr-tok">{w}</span> : w));

// A blank / field lists the last stored queries under the chips; a tap fills the field.
export const blankQueries = (queries: string[], query: string, picking: boolean) => (picking || query.trim() ? [] : queries.slice(0, 5));

export function RecentQueries({ query, picking, onQuery }: { query: string; picking: boolean; onQuery: (q: string) => void }) {
  const [recent, setRecent] = useState(loadRecent);
  useEffect(() => watchRecent(setRecent), []);
  const qs = blankQueries(recent.queries, query, picking);
  if (!qs.length) return null;
  return (
    <section>
      <Section label="Recent searches" action={<Button size="sm" variant="plain" onMouseDown={(e) => e.preventDefault()} onClick={clearQueries}>Clear</Button>} />
      <div className="ui-group sr-hits">
        {qs.map((q) => <Row key={q} data-hit leading={<Icon name="history" />} title={queryTitle(q)} aria-label={q} lines={1} onClick={() => onQuery(q)} />)}
      </div>
    </section>
  );
}

// The filter chips: on when the token is in the query, a tap adds or removes it.
export function TaskChips({ query, onChange }: { query: string; onChange: (q: string) => void }) {
  return (
    <div className="task-chips" role="group" aria-label="Filters">
      {TASK_CHIPS.map((c) => {
        const on = hasToken(query, c.token);
        return <Chip key={c.token} on={on} aria-pressed={on} onClick={() => onChange(toggleToken(query, c.token))}>{c.label}</Chip>;
      })}
    </div>
  );
}

// All tasks and notes of the shown profile, ranked, not only the rows on screen.
export const slashSearch = (items: ItemRow[], filter: string, query: string, now = Date.now()) => searchTasks(items.filter((r) => isTask(r) && (filter === 'all' || r.profile === filter)), query, now);

// A task opened from the / results goes in the Search page recents, like a Search page hit.
export const rememberFound = (query: string, r: { profile: string; id: string }) =>
  changeRecent((p) => ({ queries: rememberQuery(p.queries, query), opened: rememberOpen(p.opened, `task:${r.profile}:${r.id}`) }));

export const SearchEverything = ({ query }: { query: string }) => <Row leading={<Icon name="search" />} title={`Search everything for "${query.trim()}"`} onClick={() => openSearch(query.trim())} />;

export function SearchResults({ query, rows }: { query: string; rows: (rs: ItemRow[], key?: string, droppable?: boolean, mark?: string) => ReactElement }) {
  const { items } = useAssistantData();
  const { filter } = useView();
  const found = slashSearch(items, filter, query);
  return (
    <section className="as-results">
      <Section label="Results" count={sectionCount(found.length)} />
      {found.length ? rows(found, undefined, false, query) : <EmptyState size="sm" icon="search" title="No task matches" />}
      <SearchEverything query={query} />
    </section>
  );
}
