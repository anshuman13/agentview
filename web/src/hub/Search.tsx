import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useAssistantData, useCodex } from './data';
import {
  GROUP_CAP,
  openedHits,
  searchAll,
  transcriptHits,
  type Group,
  type Hit,
  type Opened,
  type OpenedKind,
} from './ask/data/search';
import { Button, EmptyState, FilterBar, ListRow, SectionHeader, ShowAll, ShowToggle } from '../ui';
import { rememberOpen, rememberQuery, type SearchRecent } from '../../../shared/text/searchRecent';
import { changeRecent, loadRecent, watchRecent } from './ask/data/recent';
import { filterChipsShown, parseQuery, SEARCH_SCOPES, type SearchScope } from '../../../shared/tasks/taskSearch';
import { cx, Hl } from '../ui/util';
import { meetingWhen, when } from './tasks/week/time';
import { QueryField, queryTitle, TaskChips, taskFilters } from './tasks/TaskSearch';
import { openMeeting, openMeetingAt, openTask, setView, takeSearchQuery, useView } from './view';
import { useScrolledHeader } from './scrolledHeader';
import { CodexHead } from './CodexHead';
import { useTranscriptHits } from './meetings/list/useTranscriptHits';
import '../styles/features/wiki.css';
import '../styles/features/meetings.css';

const profileName = (p: string) => (p === 'work' ? 'Work' : 'Personal');

// Profile only under Show All, then the task state, then the rest; Overdue in the error colour, matched words bold.
export function hitMeta(h: Hit, all: boolean): ReactNode {
  const parts = [all && profileName(h.profile), h.state, h.when, h.snippet].filter((p): p is string => !!p);
  const marks = !!h.snippetHits?.length;
  if (h.state !== 'Overdue' && !marks) return parts.join(' \u00b7 ');
  const part = (p: string) =>
    p === h.state && p === 'Overdue' ? (
      <span className="sr-late">{p}</span>
    ) : marks && p === h.snippet ? (
      <Hl text={p} hits={h.snippetHits!} />
    ) : (
      p
    );
  return parts.map((p, i) => (
    <Fragment key={i}>
      {i > 0 && ' \u00b7 '}
      {part(p)}
    </Fragment>
  ));
}

export function Hits({
  label,
  group,
  open,
  onAll,
  said,
  all = true,
  scoped,
}: {
  label: string;
  group: Group;
  open: (h: Hit) => void;
  onAll: () => void;
  said?: boolean;
  all?: boolean;
  scoped?: boolean;
}) {
  if (!group.total) return null;
  const left = group.total - group.hits.length;
  return (
    <section>
      <SectionHeader label={label} count={group.total} />
      <div className="sr-hits" role="tree" aria-label={label}>
        {group.hits.map((h) => (
          <ListRow
            key={h.profile + h.id}
            size="nav"
            data-hit
            tabIndex={0}
            className={cx(said && 'sr-said', h.done && 'past')}
            label={h.titleHits?.length ? <Hl text={h.title} hits={h.titleHits} /> : h.title}
            tip={h.title}
            description={hitMeta(h, all)}
            onClick={() => open(h)}
          />
        ))}
      </div>
      {left > 0 && (
        <div className="sr-more">
          {scoped ? <ShowToggle count={left} onClick={onAll} /> : <ShowAll count={group.total} onClick={onAll} />}
        </div>
      )}
    </section>
  );
}

// A blank field: the last queries (a tap fills the field) and the last opened hits with their live state, each with Clear.
export function SearchStart({
  recent,
  opened,
  all,
  onQuery,
  onOpen,
  onClear,
}: {
  recent: SearchRecent;
  opened: Opened[];
  all: boolean;
  onQuery: (q: string) => void;
  onOpen: (h: Opened) => void;
  onClear: (which: keyof SearchRecent) => void;
}) {
  const clear = (which: keyof SearchRecent) => (
    <Button small variant="ghost" onClick={() => onClear(which)}>
      Clear
    </Button>
  );
  return (
    <>
      {recent.queries.length > 0 && (
        <section>
          <SectionHeader label="Recent searches" meta={clear('queries')} />
          <div className="sr-hits" role="tree" aria-label="Recent searches">
            {recent.queries.map((q) => (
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
      )}
      {opened.length > 0 && (
        <section>
          <SectionHeader label="Recently opened" meta={clear('opened')} />
          <div className="sr-hits" role="tree" aria-label="Recently opened">
            {opened.map((h) => (
              <ListRow
                key={`${h.kind}:${h.profile}:${h.id}`}
                size="nav"
                data-hit
                tabIndex={0}
                className={cx(h.done && 'past')}
                label={h.title}
                description={hitMeta(h, all)}
                onClick={() => onOpen(h)}
              />
            ))}
          </div>
        </section>
      )}
    </>
  );
}

export const SCOPE_PAGE = 50;
export type ScopeGroup = {
  key: Exclude<SearchScope, 'all'>;
  label: string;
  group: Group;
  open: (h: Hit) => void;
  said?: boolean;
};

// One filter row: the scope (All always, the rest only with hits) and the filter chips under All, Tasks or no matches, then every group 5 at a time under All, or the scoped group alone.
export function SearchResults({
  groups,
  scope,
  all,
  query,
  setQuery,
  onScope,
  onMore,
}: {
  groups: ScopeGroup[];
  scope: SearchScope;
  all: boolean;
  query: string;
  setQuery: (q: string) => void;
  onScope: (s: SearchScope) => void;
  onMore: () => void;
}) {
  const total = (k: SearchScope) =>
    k === 'all' ? groups.reduce((n, g) => n + g.group.total, 0) : (groups.find((g) => g.key === k)?.group.total ?? 0);
  return (
    <>
      <FilterBar
        className="task-chips"
        type={{
          label: 'Search scope',
          value: scope,
          onChange: onScope,
          options: SEARCH_SCOPES.filter((s) => s.key === 'all' || total(s.key) > 0).map((s) => ({
            value: s.key,
            label: s.label,
            count: total(s.key),
          })),
        }}
        {...(filterChipsShown(scope) || !total('all') ? taskFilters(query, setQuery) : {})}
      />
      {groups
        .filter((g) => scope === 'all' || g.key === scope)
        .map((g) => (
          <Hits
            key={g.key}
            label={g.label}
            group={g.group}
            open={g.open}
            said={g.said}
            all={all}
            scoped={scope !== 'all'}
            onAll={scope === 'all' ? () => onScope(g.key) : onMore}
          />
        ))}
    </>
  );
}

// The row index to move to from active (-1 is the field): Down past the last row stays, Up from the first row is the field.
export function nextHit(count: number, active: number, dir: 1 | -1): number {
  if (!count) return -1;
  return Math.max(-1, Math.min(count - 1, active + dir));
}

const HIT = '[data-hit], .sr-more button';

type PanelProps = {
  query: string;
  setQuery: (q: string) => void;
  field: RefObject<HTMLInputElement | null>;
  onEscape?: () => void;
  onPick?: () => void;
};
type Key = { key: string; target: EventTarget | null; preventDefault: () => void };

// Everything under a search field: the chips and recents of a blank field, the scoped results, arrow keys and Escape.
export function SearchPanel({ query, setQuery, field, onEscape, onPick }: PanelProps) {
  const snap = useAssistantData();
  const { meetings } = useCodex();
  const { filter } = useView();
  const [scope, setScope] = useState<SearchScope>('all');
  const [shown, setShown] = useState(SCOPE_PAGE);
  const blank = !query.trim();
  useEffect(() => setShown(SCOPE_PAGE), [query, scope]);
  useEffect(() => {
    if (blank) setScope('all');
  }, [blank]);
  const caps = useMemo(
    (): Partial<Record<string, number>> => (scope === 'all' ? {} : { [scope]: shown }),
    [scope, shown],
  );
  const r = useMemo(() => {
    const keep = <T extends { profile: string }>(rows: T[]) =>
      rows.filter((x) => filter === 'all' || x.profile === filter);
    const now = Date.now();
    return searchAll(
      {
        items: keep(snap.items),
        meetings: keep(meetings),
        facts: keep(snap.facts),
        pages: keep(snap.pages),
        jobs: keep(snap.jobs),
      },
      query,
      caps,
      now,
      (at) => when(at, now),
      (at) => meetingWhen(at, now),
    );
  }, [snap.items, meetings, snap.facts, snap.pages, snap.jobs, filter, query, caps]);
  const parsed = useMemo(() => parseQuery(query), [query]);
  const plain = parsed.words.join(' ');
  const said = useTranscriptHits(plain);
  const transcripts = useMemo((): Group => {
    const hits = transcriptHits(said, meetings, filter, plain, parsed.people);
    return { hits: hits.slice(0, caps.transcripts ?? GROUP_CAP), total: hits.length };
  }, [said, meetings, filter, caps, plain, parsed]);
  const all = filter === 'all';
  const key = (h: Hit) => `${h.profile}:${h.id}`;
  const [recent, setRecent] = useState(loadRecent);
  const change = (f: (p: SearchRecent) => SearchRecent) => setRecent(changeRecent(f));
  useEffect(() => watchRecent(setRecent), []);
  const found = r.total + transcripts.total;
  useEffect(() => {
    if (blank || !found) return;
    const t = setTimeout(() => change((p) => ({ ...p, queries: rememberQuery(p.queries, query) })), 2000);
    return () => clearTimeout(t);
  }, [query, blank, found]);
  const remember = (kind: OpenedKind, h: Hit, id = h.id) =>
    change((p) => ({
      queries: rememberQuery(p.queries, query),
      opened: rememberOpen(p.opened, `${kind}:${h.profile}:${id}`),
    }));
  const opened = useMemo(() => {
    const keep = <T extends { profile: string }>(rows: T[]) =>
      rows.filter((x) => filter === 'all' || x.profile === filter);
    return blank
      ? openedHits(
          recent.opened,
          { items: keep(snap.items), meetings: keep(meetings), pages: keep(snap.pages), jobs: keep(snap.jobs) },
          Date.now(),
          (at) => when(at),
        )
      : [];
  }, [blank, recent.opened, snap.items, meetings, snap.pages, snap.jobs, filter]);
  const pick =
    <T,>(f: (h: T) => void) =>
    (h: T) => {
      f(h);
      onPick?.();
    };
  const groups: ScopeGroup[] = [
    {
      key: 'tasks',
      label: 'Tasks and notes',
      group: r.tasks,
      open: pick((h: Hit) =>
        h.page
          ? (remember('meeting', h, h.page), openMeeting({ profile: h.profile, id: h.page }))
          : (remember('task', h), openTask(h)),
      ),
    },
    {
      key: 'meetings',
      label: 'Meetings',
      group: r.meetings,
      open: pick((h: Hit) => (remember('meeting', h), openMeeting(h))),
    },
    {
      key: 'transcripts',
      label: 'Transcripts',
      group: transcripts,
      said: true,
      open: pick((h: Hit) => (remember('meeting', h), openMeetingAt(h, plain))),
    },
    {
      key: 'wiki',
      label: 'Library',
      group: r.wiki,
      open: pick(
        (h: Hit) => (
          h.page && remember('wiki', h, h.page), setView({ list: 'wiki', open: h.page ?? null, anchor: null })
        ),
      ),
    },
    {
      key: 'jobs',
      label: 'Routines',
      group: r.jobs,
      open: pick((h: Hit) => (remember('job', h), setView({ list: 'jobs', open: key(h) }))),
    },
  ];
  const root = useRef<HTMLDivElement>(null);
  const onKey = (e: Key, onField: boolean) => {
    if (e.key === 'Escape') {
      if (!onField) field.current?.focus();
      else if (onEscape) onEscape();
      else if (query) setQuery('');
      else return;
      e.preventDefault();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = [...(root.current?.querySelectorAll<HTMLElement>(HIT) ?? [])];
    const active = onField ? -1 : rows.indexOf(e.target as HTMLElement);
    if (!onField && active < 0) return;
    e.preventDefault();
    const next = nextHit(rows.length, active, e.key === 'ArrowDown' ? 1 : -1);
    (next < 0 ? field.current : rows[next])?.focus();
  };
  const keys = useRef(onKey);
  keys.current = onKey;
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const h = (e: KeyboardEvent) => keys.current(e, true);
    el.addEventListener('keydown', h);
    return () => el.removeEventListener('keydown', h);
  }, [field]);
  const reopen = pick((h: Opened) => {
    remember(h.kind, h);
    if (h.kind === 'task') openTask(h);
    else if (h.kind === 'meeting') openMeeting(h);
    else if (h.kind === 'wiki') setView({ list: 'wiki', open: h.id, anchor: null });
    else setView({ list: 'jobs', open: key(h) });
  });
  return (
    <div className="sr-panel" ref={root} onKeyDown={(e) => e.target !== field.current && onKey(e, false)}>
      {blank && <TaskChips query="" onChange={setQuery} />}
      {blank && (
        <SearchStart
          recent={recent}
          opened={opened}
          all={all}
          onQuery={setQuery}
          onOpen={reopen}
          onClear={(which) => change((p) => ({ ...p, [which]: [] }))}
        />
      )}
      {!blank && (
        <SearchResults
          groups={groups}
          scope={scope}
          all={all}
          query={query}
          setQuery={setQuery}
          onScope={setScope}
          onMore={() => setShown((n) => n + SCOPE_PAGE)}
        />
      )}
      {!blank && !r.total && !transcripts.total && <EmptyState look="line" title="No matches" />}
    </div>
  );
}

export function Search({ onMenu }: { onMenu: () => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  useScrolledHeader(scroller, true);
  const [query, setQuery] = useState(takeSearchQuery);
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className="wk narrow">
      <CodexHead title="Search" onMenu={onMenu} />
      <div className="wk-scroll" ref={scroller}>
        <div className="mt-page">
          <QueryField
            className="sr-field"
            ref={field}
            autoFocus
            type="search"
            enterKeyHint="search"
            query={query}
            onQuery={setQuery}
            placeholder="Search tasks, meetings, transcripts, wiki and jobs"
            aria-label="Search"
          />
          <SearchPanel query={query} setQuery={setQuery} field={field} />
        </div>
      </div>
    </div>
  );
}
