import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAssistantData, useCodex } from './data';
import { GROUP_CAP, marked, searchAll, type Group, type Hit } from './data/ask/search';
import { Chip, ShowAll, ShowToggle } from '../ui/Button';
import { parseQuery, SEARCH_SCOPES, type SearchScope } from '../../../shared/taskSearch';
import { EmptyState } from '../ui/Panel';
import { Row } from '../ui/Row';
import { cx, Hl } from '../ui/util';
import { when } from './tasks/time';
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
          <Row key={h.profile + h.id} className={cx(said && 'sr-said', h.done && 'past')} title={h.titleHits?.length ? <Hl text={h.title} hits={h.titleHits} /> : h.title} meta={hitMeta(h, all)} onClick={() => open(h)} />
        ))}
      </div>
      {left > 0 && (scoped ? <ShowToggle count={left} onClick={onAll} /> : <ShowAll count={group.total} onClick={onAll} />)}
    </section>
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
    return searchAll({ items: keep(snap.items), meetings: keep(meetings), facts: keep(snap.facts), pages: keep(snap.pages), jobs: keep(snap.jobs) }, query, caps, Date.now(), (at) => when(at));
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
  const groups: ScopeGroup[] = [
    { key: 'tasks', label: 'Tasks and notes', group: r.tasks, open: (h) => (h.page ? openMeeting({ profile: h.profile, id: h.page }) : openTask(h)) },
    { key: 'meetings', label: 'Meetings', group: r.meetings, open: openMeeting },
    { key: 'transcripts', label: 'Transcripts', group: transcripts, said: true, open: (h) => openMeetingAt(h, plain) },
    { key: 'wiki', label: 'Wiki', group: r.wiki, open: (h) => setView({ list: 'wiki', open: h.page ?? null, anchor: null }) },
    { key: 'jobs', label: 'Jobs', group: r.jobs, open: (h) => setView({ list: 'jobs', open: key(h) }) },
  ];
  return (
    <div className="wk narrow">
      <CodexHead title="Search" onMenu={onMenu} />
      <div className="wk-scroll" ref={scroller}>
        <div className="mt-page">
          <input autoFocus type="search" enterKeyHint="search" value={query} placeholder="Search tasks, meetings, transcripts, wiki and jobs" aria-label="Search" onChange={(e) => setQuery(e.target.value)} />
          {!blank && <SearchResults groups={groups} scope={scope} all={all} onScope={setScope} onMore={() => setShown((n) => n + SCOPE_PAGE)} />}
          {!blank && !r.total && !transcripts.total && <EmptyState size="sm" icon="search" title="No matches" />}
        </div>
      </div>
    </div>
  );
}
