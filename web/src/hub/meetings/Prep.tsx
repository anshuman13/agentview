import { useMemo } from 'react';
import { meetingTitle, shownTitle } from '../../../../shared/util';
import { useAssistantData, useCodex } from '../data';
import { dayLabel } from '../data/dates';
import { agendaMarkdown } from '../data/meetings/meetingMarkdown';
import { betweenRows, personInbox, unanswered } from '../tasks/data/review';
import { firstName, pointsFor, theirActions } from '../data/meetings/points';
import type { Meeting } from '../data/wiki/wiki';
import { briefFor, displayName, openQuestions, peopleOf, priorWith, questionKey } from '../data/meetings/meetings';
import { IconButton, ListRow, SectionHeader } from '../../ui';
import { safeHref } from '../../ui/util';
import { GroupList } from '../overview/DigestCard';
import type { DigestGroup } from '../overview/digest';
import { copyText, openMeeting, openTask, setView } from '../view';
import { UNTITLED } from '../../../../shared/util';
import { useResolvedQuestions } from './resolvedQuestions';
import { PointList, useMarkRaised } from './Raise';

// What to know before a meeting: open actions, decisions and open questions of earlier meetings with its people, open
// tasks about them, points to raise, what the attendees took on and related claims. Renders nothing without any of these.
type Line = { title: string; meta?: string; open?: () => void };

const PLAIN = ['theirs', 'claims'];

const count = (n: number, one: string) => (n ? [`${n} ${one}${n === 1 ? '' : 's'}`] : []);

export function Prep({ m, section }: { m: Meeting; section?: boolean }) {
  const snap = useAssistantData();
  const { meetings } = useCodex();
  useMarkRaised();
  const prior = useMemo(() => priorWith(m, meetings, snap.items), [m, meetings, snap.items]);
  const brief = useMemo(() => briefFor(m, snap.items, snap.facts), [m, snap.items, snap.facts]);
  const points = useMemo(() => pointsFor(m, snap.items, meetings), [m, snap.items, meetings]);
  const theirs = useMemo(
    () =>
      theirActions(
        m,
        prior.map((p) => p.meeting),
      ),
    [m, prior],
  );
  const resolved = useResolvedQuestions();
  const questions = useMemo(
    () =>
      openQuestions(meetings).filter(
        (q) =>
          !resolved.includes(questionKey(q)) &&
          prior.some((p) => p.meeting.id === q.meeting.id && p.meeting.profile === q.profile),
      ),
    [meetings, prior, resolved],
  );
  const person = peopleOf(m).length === 1 ? peopleOf(m)[0] : null;
  const between = useMemo(
    () =>
      person
        ? betweenRows(
            personInbox(person, snap.items, snap.chats, unanswered(snap.briefs)),
            firstName(displayName(person)),
          )
        : [],
    [person, snap.items, snap.chats, snap.briefs],
  );
  if (
    !between.length &&
    !points.length &&
    !prior.length &&
    !questions.length &&
    !brief.tasks.length &&
    !brief.claims.length
  )
    return null;
  const meta = (meeting: Meeting) => `${meetingTitle(meeting)} · ${dayLabel(meeting.starts_at!)}`;
  const actions: Line[] = prior.flatMap(({ meeting, open }) =>
    open.map((r) => ({ title: shownTitle(r), meta: meta(meeting), open: () => openMeeting(meeting) })),
  );
  const decisions: Line[] = prior.flatMap(({ meeting, decisions: ds }) =>
    ds.map((d, i) => ({ title: d.split('\n')[0], meta: meta(meeting), open: () => openMeeting(meeting) })),
  );
  const asked: Line[] = questions.map((q) => ({
    title: q.text,
    meta: meta(q.meeting),
    open: () => openMeeting(q.meeting),
  }));
  const tasks: Line[] = brief.tasks.flatMap(({ person, items }) =>
    items.map((r) => ({ title: shownTitle(r), meta: person, open: () => openTask(r) })),
  );
  const groups: DigestGroup<Line>[] = [
    { outcome: 'actions', label: 'Open actions', open: true, rows: actions },
    { outcome: 'decisions', label: 'Decisions', open: false, rows: decisions },
    { outcome: 'questions', label: 'Open questions', open: true, rows: asked },
    { outcome: 'tasks', label: 'Tasks', open: true, rows: tasks },
    { outcome: 'theirs', label: 'They took on', open: true, rows: theirs.map((t) => ({ title: t })) },
    {
      outcome: 'claims',
      label: 'Related claims',
      open: true,
      rows: brief.claims.map((f) => ({ title: f.text ?? '' })),
    },
  ].filter((g) => g.rows.length);
  const copy = () => {
    const mine = [...prior.flatMap((p) => p.open), ...brief.tasks.flatMap((t) => t.items)].map((r) => shownTitle(r));
    copyText(
      agendaMarkdown(m, {
        points,
        actions: [...new Set([...theirs, ...mine])],
        questions: questions.map((q) => q.text),
      }),
      'Agenda copied',
    );
  };
  const badges = [
    ...(actions.length ? [`${actions.length} open`] : []),
    ...count(decisions.length, 'decision'),
    ...count(asked.length, 'question'),
    ...count(tasks.length, 'task'),
  ];
  return (
    <div className={section ? 'mt-sec' : undefined} onClick={(e) => e.stopPropagation()}>
      <SectionHeader
        label="Prep"
        meta={
          <>
            {badges.map((b) => (
              <span key={b} className="muted">
                {b}
              </span>
            ))}
            <IconButton icon="copy" label="Copy agenda" onClick={copy} />
          </>
        }
      />
      <div className="ov-group">
        {groups.map((g) => (
          <GroupList
            key={g.outcome}
            foldKey={`codex.prepFold.${m.profile}:${m.id}:${g.outcome}`}
            capOpen
            group={g}
            render={(r) =>
              PLAIN.includes(g.outcome) ? (
                <ListRow size="nav" label={r.title} />
              ) : (
                <ListRow size="nav" label={r.title} description={r.meta} onClick={r.open} tabIndex={0} />
              )
            }
          />
        ))}
      </div>
      {person && between.length > 0 && (
        <>
          <SectionHeader label={`Between you and ${firstName(displayName(person))}`} count={between.length} />
          <div className="ov-group">
            {between.map((b, i) => {
              const href = safeHref(b.url);
              return (
                <ListRow
                  size="nav"
                  key={i}
                  label={b.title || UNTITLED}
                  description={b.meta || undefined}
                  href={href}
                  onClick={b.task ? () => openTask(b.task!) : undefined}
                  tabIndex={0}
                />
              );
            })}
            <ListRow size="nav" label="Open person" onClick={() => setView({ person })} tabIndex={0} />
          </div>
        </>
      )}
      {points.length > 0 && (
        <>
          <SectionHeader label="To raise" count={points.length} />
          <PointList points={points} meeting={false} />
        </>
      )}
    </div>
  );
}
