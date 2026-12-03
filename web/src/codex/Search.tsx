import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAssistantData, useCodex } from './data';
import { GROUP_CAP, marked, openedHits, searchAll, type Group, type Hit, type Opened, type OpenedKind } from './data/ask/search';
import { Button, Chip, ShowAll, ShowToggle } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { parseRecent, rememberOpen, rememberQuery, type SearchRecent } from '../../../shared/searchRecent';
import { parseQuery, SEARCH_SCOPES, type SearchScope } from '../../../shared/taskSearch';
import { EmptyState } from '../ui/Panel';
import { Row } from '../ui/Row';
import { cx, Hl, save } from '../ui/util';
import { meetingWhen, when } from './tasks/time';
import { TaskChips } from './tasks/TaskSearch';
import { Section } from '../ui/Section';
import { openMeeting, openMeetingAt, openTask, setView, takeSearchQuery, useView } from './view';
import { useScrolledHeader } from './gestures/usePullRefresh';
import { CodexHead } from './CodexHead';
import { useTranscriptHits } from './meetings/list/useTranscriptHits';
import { live } from './data/wiki/wiki';
import { dayLabel } from './data/dates';
import '../styles/features/wiki.css';
import '../styles/features/meetings.css';

const profileName = (p: string) => (p === 'work' ? 'Work' : 'Personal');

// Profile only under Show All, then the task state, then the rest; Overdue in the error colour, matched words bold.
export function hitMeta(h: Hit, all: boolean): ReactNode {
  const parts = [all && profileName(h.profile), h.state, h.when, h.snippet].filter((p): p is string => !!p);
  const marks = !!h.snippetHits?.length;
  if (h.state !== 'Overdue' && !marks) return parts.join(' \u00b7 ');
  const part = (p: string) => (p === h.state && p === 'Overdue' ? <span className="sr-late">{p}</span> : marks && p === h.snippet ? <Hl text={p} hits={h.snippetHits!} /> : p);
  return parts.map((p, i) => <Fragment key={i}>{i > 0 && ' \u00b7 '}{part(p)}</Fragment>);
}

export function Hits({ label, group, open, onAll, said, all = true, scoped }: { label: string; group: Group; open: (h: Hit) => void; onAll: () => void; said?: boolean; all?: boolean; scoped?: boolean }) {
  if (!group.total) return null;
  const left = group.total - group.hits.length;
  return (
    <section>
      <Section label={label} count={group.total} />
      <div className="ui-group sr-hits">
        {group.hits.map((h) => (
          <Row key={h.profile + h.id} data-hit className={cx(said && 'sr-said', h.done && 'past')} title={h.titleHits?.length ? <Hl text={h.title} hits={h.titleHits} /> : h.title} meta={hitMeta(h, all)} onClick={() => open(h)} />
        ))}
      </div>
      {left > 0 && <div className="sr-more">{scoped ? <ShowToggle count={left} onClick={onAll} /> : <ShowAll count={group.total} onClick={onAll} />}</div>}
    </section>
  );
}

const TOKEN = /^(is:|due:|@|#)\S/i;
const queryTitle = (q: string) => q.split(/(\s+)/).map((w, i) => (TOKEN.test(w) ? <span key={i} className="sr-tok">{w}</span> : w));

// A blank field: the last queries (a tap fills the field) and the last opened hits with their live state, each with Clear.
export function SearchStart({ recent, opened, all, onQuery, onOpen, onClear }: { recent: SearchRecent; opened: Opened[]; all: boolean; onQuery: (q: string) => void; onOpen: (h: Opened) => void; onClear: (which: keyof SearchRecent) => void }) {
  const clear = (which: keyof SearchRecent) => <Button size="sm" variant="plain" onClick={() => onClear(which)}>Clear</Button>;
  return (
    <>
      {recent.queries.length > 0 && (
        <section>
          <Section label="Recent searches" action={clear('queries')} />
          <div className="ui-group sr-hits">
            {recent.queries.map((q) => <Row key={q} data-hit leading={<Icon name="history" />} title={queryTitle(q)} aria-label={q} lines={1} onClick={() => onQuery(q)} />)}
          </div>
        </section>
      )}
      {opened.length > 0 && (
        <section>
          <Section label="Recently opened" action={clear('opened')} />
          <div className="ui-group sr-hits">
            {opened.map((h) => <Row key={`${h.kind}:${h.profile}:${h.id}`} data-hit className={cx(h.done && 'past')} title={h.title} meta={hitMeta(h, all)} onClick={() => onOpen(h)} />)}
          </div>
        </section>
      )}
    </>
  );
}

export const SCOPE_PAGE = 50;
export type ScopeGroup = { key: Exclude<SearchScope, 'all'>; label: string; group: Group; open: (h: Hit) => void; said?: boolean };

// The scope chips (All always, the rest only with hits), then every group 5 at a time under All, or the scoped group alone.
export function SearchResults({ groups, scope, all, onScope, onMore }: { groups: ScopeGroup[]; scope: SearchScope; all: boolean; onScope: (s: SearchScope) => void; onMore: () => void }) {
  const total = (k: SearchScope) => (k === 'all' ? groups.reduce((n, g) => n + g.group.total, 0) : (groups.find((g) => g.key === k)?.group.total ?? 0));
  return (
    <>
      <div className="sr-scopes" role="tablist" aria-label="Search scope">
        {SEARCH_SCOPES.filter((s) => s.key === 'all' || total(s.key) > 0).map((s) => (
          <Chip key={s.key} role="tab" aria-selected={scope === s.key} on={scope === s.key} onClick={() => onScope(s.key)}>
            {s.label}<span className="sr-n">{total(s.key)}</span>
          </Chip>
        ))}
      </div>
      {groups.filter((g) => scope === 'all' || g.key === scope).map((g) => (
        <Hits key={g.key} label={g.label} group={g.group} open={g.open} said={g.said} all={all} scoped={scope !== 'all'} onAll={scope === 'all' ? () => onScope(g.key) : onMore} />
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

const RECENT = 'codex:search:recent';
const loadRecent = () => {
  try { return parseRecent(localStorage.getItem(RECENT)); } catch { return parseRecent(null); }
};

export function Search({ onMenu }: { onMenu: () => void }) {
  const snap = useAssistantData();
  const { meetings } = useCodex();
  const { filter } = useView();
  const scroller = useRef<HTMLDivElement>(null);
  useScrolledHeader(scroller, true);
  const [query, setQuery] = useState(takeSearchQuery);
  const [scope, setScope] = useState<SearchScope>('all');
  const [shown, setShown] = useState(SCOPE_PAGE);
  const blank = !query.trim();
  useEffect(() => setShown(SCOPE_PAGE), [query, scope]);
  useEffect(() => {
    if (blank) setScope('all');
  }, [blank]);
  const caps = useMemo((): Partial<Record<string, number>> => (scope === 'all' ? {} : { [scope]: shown }), [scope, shown]);
  const r = useMemo(() => {
    const keep = <T extends { profile: string }>(rows: T[]) => rows.filter((x) => filter === 'all' || x.profile === filter);
    const now = Date.now();
    return searchAll({ items: keep(snap.items), meetings: keep(meetings), facts: keep(snap.facts), pages: keep(snap.pages), jobs: keep(snap.jobs) }, query, caps, now, (at) => when(at, now), (at) => meetingWhen(at, now));
  }, [snap.items, meetings, snap.facts, snap.pages, snap.jobs, filter, query, caps]);
  const plain = useMemo(() => parseQuery(query).words.join(' '), [query]);
  const said = useTranscriptHits(plain);
  const transcripts = useMemo((): Group => {
    const byKey = new Map(live(meetings).filter((m) => filter === 'all' || m.profile === filter).map((m) => [`${m.profile}:${m.id}`, m]));
    const hits = [...said].flatMap(([k, text]): Hit[] => {
      const m = byKey.get(k);
      return m ? [marked({ id: m.id, profile: m.profile, title: m.title || 'Meeting', snippet: text, when: m.starts_at ? dayLabel(m.starts_at) : undefined }, plain)] : [];
    });
    return { hits: hits.slice(0, caps.transcripts ?? GROUP_CAP), total: hits.length };
  }, [said, meetings, filter, caps, plain]);
  const all = filter === 'all';
  const key = (h: Hit) => `${h.profile}:${h.id}`;
  const [recent, setRecent] = useState(loadRecent);
  const change = (f: (p: SearchRecent) => SearchRecent) => setRecent((p) => {
    const next = f(p);
    save(RECENT, next);
    return next;
  });
  const found = r.total + transcripts.total;
  useEffect(() => {
    if (blank || !found) return;
    const t = setTimeout(() => change((p) => ({ ...p, queries: rememberQuery(p.queries, query) })), 2000);
    return () => clearTimeout(t);
  }, [query, blank, found]);
  const remember = (kind: OpenedKind, h: Hit, id = h.id) => change((p) => ({ queries: rememberQuery(p.queries, query), opened: rememberOpen(p.opened, `${kind}:${h.profile}:${id}`) }));
  const opened = useMemo(() => {
    const keep = <T extends { profile: string }>(rows: T[]) => rows.filter((x) => filter === 'all' || x.profile === filter);
    return blank ? openedHits(recent.opened, { items: keep(snap.items), meetings: keep(meetings), pages: keep(snap.pages), jobs: keep(snap.jobs) }, Date.now(), (at) => when(at)) : [];
  }, [blank, recent.opened, snap.items, meetings, snap.pages, snap.jobs, filter]);
  const groups: ScopeGroup[] = [
    { key: 'tasks', label: 'Tasks and notes', group: r.tasks, open: (h) => (h.page ? (remember('meeting', h, h.page), openMeeting({ profile: h.profile, id: h.page })) : (remember('task', h), openTask(h))) },
    { key: 'meetings', label: 'Meetings', group: r.meetings, open: (h) => (remember('meeting', h), openMeeting(h)) },
    { key: 'transcripts', label: 'Transcripts', group: transcripts, said: true, open: (h) => (remember('meeting', h), openMeetingAt(h, plain)) },
    { key: 'wiki', label: 'Wiki', group: r.wiki, open: (h) => (h.page && remember('wiki', h, h.page), setView({ list: 'wiki', open: h.page ?? null, anchor: null })) },
    { key: 'jobs', label: 'Jobs', group: r.jobs, open: (h) => (remember('job', h), setView({ list: 'jobs', open: key(h) })) },
  ];
  const field = useRef<HTMLInputElement>(null);
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const onField = e.target === field.current;
    if (e.key === 'Escape') {
      if (onField && query) setQuery('');
      else if (!onField) field.current?.focus();
      else return;
      e.preventDefault();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>(HIT)];
    const active = onField ? -1 : rows.indexOf(e.target as HTMLElement);
    if (!onField && active < 0) return;
    e.preventDefault();
    const next = nextHit(rows.length, active, e.key === 'ArrowDown' ? 1 : -1);
    (next < 0 ? field.current : rows[next])?.focus();
  };
  const reopen = (h: Opened) => {
    remember(h.kind, h);
    if (h.kind === 'task') openTask(h);
    else if (h.kind === 'meeting') openMeeting(h);
    else if (h.kind === 'wiki') setView({ list: 'wiki', open: h.id, anchor: null });
    else setView({ list: 'jobs', open: key(h) });
  };
  return (
    <div className="wk narrow">
      <CodexHead title="Search" onMenu={onMenu} />
      <div className="wk-scroll" ref={scroller}>
        <div className="mt-page" onKeyDown={onKey}>
          <input ref={field} autoFocus type="search" enterKeyHint="search" value={query} placeholder="Search tasks, meetings, transcripts, wiki and jobs" aria-label="Search" onChange={(e) => setQuery(e.target.value)} />
          {blank && <TaskChips query="" onChange={setQuery} />}
          {blank && <SearchStart recent={recent} opened={opened} all={all} onQuery={setQuery} onOpen={reopen} onClear={(which) => change((p) => ({ ...p, [which]: [] }))} />}
          {!blank && <SearchResults groups={groups} scope={scope} all={all} onScope={setScope} onMore={() => setShown((n) => n + SCOPE_PAGE)} />}
          {!blank && !r.total && !transcripts.total && <EmptyState size="sm" icon="search" title="No matches" />}
        </div>
      </div>
    </div>
  );
}
