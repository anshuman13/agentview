import { useMemo, useState, type ReactNode } from 'react';
import { useAssistantTable } from '../data';
import { Button, EmptyState, ListRow, SectionHeader } from '../../ui';
import { dayLabel } from '../data/dates';
import { hoursText, weekReview } from '../data/load';
import { unanswered, waitingByPerson } from '../tasks/data/review';
import type { Fact, Meeting } from '../data/wiki/wiki';
import { when } from '../tasks/week/time';
import { copyText, openMeeting, setView, useView } from '../view';
import { plural } from '../../ui/util';
import { Review } from './Review';
import { WeekGoals } from '../tasks/goals/Goals';
import { UNTITLED, meetingTitle, shownTitle } from '../../../../shared/util';

const MAX = 8;
const text = (t: string | null) => t?.trim() || UNTITLED;

function Section({ title, rows }: { title: string; rows: ReactNode[] }) {
  if (!rows.length) return null;
  return (
    <section className="mt-wk-sec">
      <SectionHeader label={title} count={rows.length} />
      <div className="as-group">{rows.slice(0, MAX)}</div>
      {rows.length > MAX && <div className="mt-load-share">+{rows.length - MAX} more</div>}
    </section>
  );
}

export function Week({ meetings, facts, now }: { meetings: Meeting[]; facts: Fact[]; now: number }) {
  const all = useAssistantTable('items');
  const briefs = useAssistantTable('briefs');
  const { filter } = useView();
  const items = useMemo(() => (filter === 'all' ? all : all.filter((i) => i.profile === filter)), [all, filter]);
  const r = useMemo(() => weekReview({ meetings, facts, items }, now), [meetings, facts, items, now]);
  const byKey = useMemo(() => new Map(meetings.map((m) => [`${m.profile}:${m.id}`, m])), [meetings]);
  const markdown = () => {
    const waiting = waitingByPerson(
      items,
      now,
      unanswered(briefs.filter((b) => filter === 'all' || b.profile === filter)),
    );
    const list = (title: string, rows: string[]) =>
      rows.length ? [`## ${title} (${rows.length})`, ...rows.map((x) => `- ${x}`), ''] : [];
    return [
      `# Week of ${dayLabel(r.start)}`,
      '',
      `${plural(r.meetings, 'meeting')}, ${hoursText(r.hours)} in meetings`,
      '',
      ...list(
        'Decisions',
        r.decisions.map((d) => `${d.text} (${meetingTitle(d.meeting)})`),
      ),
      ...list(
        'New claims',
        r.claims.map((f) => text(f.text)),
      ),
      ...list(
        'Tasks done',
        r.done.map((i) => shownTitle(i)),
      ),
      ...list(
        'Open meeting actions',
        r.open.map((i) => shownTitle(i)),
      ),
      ...list(
        'Waiting on',
        waiting.flatMap((g) => g.rows.map((x) => `${g.name}: ${x.title} (${plural(x.days, 'day')})`)),
      ),
    ]
      .join('\n')
      .trim();
  };
  const [review, setReview] = useState(false);
  const copy = () => copyText(markdown(), 'Week copied');
  const empty = !r.decisions.length && !r.claims.length && !r.done.length && !r.open.length;
  return (
    <div className="mt-load">
      <div className="mt-log-bar mt-week-bar">
        <span className="mt-load-share">
          Since {dayLabel(r.start)}: {plural(r.meetings, 'meeting')}, {hoursText(r.hours)}
        </span>
        <span className="mt-week-acts">
          <Button icon="checklist" title="Done, slipped, stuck and waiting tasks" onClick={() => setReview(!review)}>
            <span>{review ? 'Summary' : 'Review'}</span>
          </Button>
          <Button icon="copy" title="Copy the week as Markdown" onClick={copy}>
            <span>Copy as Markdown</span>
          </Button>
        </span>
      </div>
      {review ? (
        <Review now={now} />
      ) : (
        <>
          <WeekGoals now={now} />
          <Section
            title="Decisions"
            rows={r.decisions.map((d, i) => (
              <ListRow
                size="nav"
                key={i}
                label={d.text}
                description={`${meetingTitle(d.meeting)} · ${when(d.at)}`}
                onClick={() => openMeeting(d.meeting)}
                tabIndex={0}
              />
            ))}
          />
          <Section
            title="New claims"
            rows={r.claims.map((f) => (
              <ListRow
                size="nav"
                key={f.profile + f.id}
                label={text(f.text)}
                onClick={() => setView({ list: 'wiki', open: f.page_id ?? null, anchor: null })}
                tabIndex={0}
              />
            ))}
          />
          <Section
            title="Tasks done"
            rows={r.done.map((i) => <ListRow size="nav" key={i.profile + i.id} label={shownTitle(i)} />)}
          />
          <Section
            title="Open meeting actions"
            rows={r.open.map((i) => {
              const m = byKey.get(`${i.profile}:${i.meeting_id}`);
              return (
                <ListRow
                  size="nav"
                  key={i.profile + i.id}
                  label={shownTitle(i)}
                  description={m && meetingTitle(m)}
                  onClick={() => m && openMeeting(m)}
                  tabIndex={0}
                />
              );
            })}
          />
          {empty && <EmptyState look="line" size="sm" icon="calendar" area="meetings" title="Nothing this week yet" />}
        </>
      )}
    </div>
  );
}
