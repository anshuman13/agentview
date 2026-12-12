import { useMemo, useState } from 'react';
import type { Meeting } from '../../wiki/data/wiki';
import type { ItemRow } from '../../data/sync';
import { foldByDay, foldFactsOf, inSeries, meetingDays, type Dated } from '../data/meetings';
import { EmptyState, ListRow, sectionCount, SectionHeader } from '../../../ui';
import { Icon } from '../../../ui/Icon';
import { WindowMore, useWindow } from '../../../ui/hooks/useWindow';
import { MeetingRow } from './MeetingRow';
import { foldLabel, type FoldEntry } from '../../../../../shared/tasks/meetingFold';
import { clock } from '../../../../../shared/util';
import { dayLabel } from '../../data/dates';

// A day's routine meetings as one row that opens in place.
function FoldRow({ rows, now, noDay }: { rows: Dated[]; now: number; noDay: boolean }) {
  const [open, setOpen] = useState(false);
  const at = rows[0].starts_at;
  return (
    <>
      <ListRow
        size="nav"
        role="button"
        tabIndex={0}
        aria-expanded={open}
        label={foldLabel(rows.length)}
        description={`${noDay ? '' : `${dayLabel(at, true)}, `}${clock(at)}`}
        tip={rows.map((m) => m.title ?? '').join('\n')}
        trailing={<Icon name={open ? 'chevron-up' : 'chevron-down'} small />}
        onClick={() => setOpen(!open)}
      />
      {open && rows.map((m) => <MeetingRow key={m.profile + m.id} m={m} now={now} noDay={noDay} />)}
    </>
  );
}

function Entries({ entries, now, noDay }: { entries: FoldEntry<Dated>[]; now: number; noDay: boolean }) {
  return (
    <div className="as-group">
      {entries.map((e) =>
        e.kind === 'fold' ? (
          <FoldRow key={`fold${e.rows[0].profile}${e.rows[0].id}`} rows={e.rows} now={now} noDay={noDay} />
        ) : (
          <MeetingRow key={e.m.profile + e.m.id} m={e.m} now={now} noDay={noDay} />
        ),
      )}
    </div>
  );
}

// The default list: Today, Next 7 days, and every day before today under one collapsed Earlier group.
export function MeetingDays({ meetings, items, now }: { meetings: Meeting[]; items: ItemRow[]; now: number }) {
  const [earlierOpen, setEarlierOpen] = useState(false);
  const [shown, more] = useWindow('earlier');
  const lists = useMemo(() => {
    const series = inSeries(meetings);
    const facts = (m: Meeting) => foldFactsOf(m, items, series, now);
    const days = meetingDays(meetings, now);
    return {
      today: foldByDay(days.today, facts),
      week: foldByDay(days.week, facts),
      earlier: earlierOpen ? foldByDay(days.earlier, facts) : [],
      earlierCount: days.earlier.length,
    };
  }, [meetings, items, now, earlierOpen]);
  return (
    <>
      <section>
        <SectionHeader label="Today" />
        {lists.today.length ? (
          <Entries entries={lists.today} now={now} noDay />
        ) : (
          <EmptyState look="line" size="sm" title="No meetings today" />
        )}
      </section>
      {lists.week.length > 0 && (
        <section>
          <SectionHeader label="Next 7 days" />
          <Entries entries={lists.week} now={now} noDay={false} />
        </section>
      )}
      {lists.earlierCount > 0 && (
        <section>
          <SectionHeader
            label="Earlier"
            count={earlierOpen ? undefined : sectionCount(lists.earlierCount)}
            open={earlierOpen}
            onToggle={() => setEarlierOpen(!earlierOpen)}
          />
          {earlierOpen && (
            <>
              <Entries entries={lists.earlier.slice(0, shown)} now={now} noDay={false} />
              <WindowMore shown={shown} total={lists.earlier.length} onMore={more} />
            </>
          )}
        </section>
      )}
    </>
  );
}
