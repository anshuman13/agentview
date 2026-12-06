import { useMemo } from 'react';
import { live, type Meeting } from '../../data/wiki/wiki';
import { dayEnd, dayLabel, dayStart } from '../../data/dates';
import { EmptyState, sectionCount, SectionHeader } from '../../../ui';
import { MeetingRow } from './MeetingRow';
import { uniqueEvents } from '../../../../../shared/tasks/sameEvent';

// The coming week grouped by day, so the next working morning sits at the top.
export function ComingDays({ meetings, now }: { meetings: Meeting[]; now: number }) {
  const days = useMemo(() => {
    const today = dayStart(now),
      end = today + 7 * 86400_000;
    const out = new Map<number, Meeting[]>();
    for (const m of uniqueEvents(
      live(meetings)
        .filter((x) => x.starts_at != null && (x.ends_at ?? x.starts_at) > now && x.starts_at < end)
        .sort((a, b) => a.starts_at! - b.starts_at!),
    )) {
      const d = Math.max(today, dayStart(m.starts_at!));
      out.set(d, [...(out.get(d) ?? []), m]);
    }
    return [...out];
  }, [meetings, now]);
  const label = (d: number) => (d === dayStart(now) ? 'Today' : d === dayEnd(now) ? 'Tomorrow' : dayLabel(d, true));
  return (
    <>
      {days.map(([d, rows]) => (
        <section key={d}>
          <SectionHeader label={label(d)} count={sectionCount(rows.length)} />
          <div className="as-group">
            {rows.map((m) => (
              <MeetingRow key={m.profile + m.id} m={m} now={now} noDay />
            ))}
          </div>
        </section>
      ))}
      {!days.length && (
        <EmptyState look="line" size="sm" icon="calendar" area="meetings" title="Nothing on the calendar this week" />
      )}
    </>
  );
}
