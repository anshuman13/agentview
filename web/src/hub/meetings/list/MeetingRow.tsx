import { memo, type CSSProperties } from 'react';
import { nameHueVar } from '../../../../../shared/text/nameHue';
import type { Meeting } from '../../wiki/data/wiki';
import { hasRecording, meetingBadge, meetingMeta, meetingRowSearch } from '../data/meetings';
import { Badge, ListRow, MenuItem, Tooltip } from '../../../ui';
import { Hl, safeHref } from '../../../ui/util';
import { openMeeting, openMeetingAt, openMeetingNotes } from '../../view';
import { meetingTitle } from '../../../../../shared/util';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

export function Avatars({ people, max = 3 }: { people: string[]; max?: number }) {
  if (!people.length) return null;
  const more = people.length - max;
  return (
    <Tooltip text={people.join(', ')}>
      <span className="mt-avatars">
        {people.slice(0, more > 0 ? max : people.length).map((p) => (
          <span key={p} style={{ '--h': nameHueVar(p) } as CSSProperties}>
            {initials(p)}
          </span>
        ))}
        {more > 0 && <span className="more">+{more}</span>}
      </span>
    </Tooltip>
  );
}

export const MeetingRow = memo(function MeetingRow({
  m,
  now,
  said,
  query = '',
  noDay,
}: {
  m: Meeting;
  now: number;
  said?: string;
  query?: string;
  noDay?: boolean;
}) {
  const badge = meetingBadge(m, now);
  const calendar = m.id.startsWith('cal:') ? safeHref(m.calendar_url) : undefined;
  const { titleHits, saidHits, openAt } = meetingRowSearch(m, query, said);
  const open = () => (openAt ? openMeetingAt(m, openAt) : openMeeting(m));
  const kept = hasRecording(m) ? 'Recorded' : m.notes?.trim() ? 'Has notes' : '';
  return (
    <ListRow
      size="nav"
      role="button"
      tabIndex={0}
      className={(m.ends_at ?? m.starts_at!) <= now ? 'past' : undefined}
      label={
        <>
          {kept && (
            <Tooltip text={kept}>
              <span className="dot mt-dot" role="img" aria-label={kept} />
            </Tooltip>
          )}
          {titleHits.length ? <Hl text={m.title ?? ''} hits={titleHits} /> : meetingTitle(m)}
        </>
      }
      description={
        said ? (
          <Tooltip text="From the transcript">
            <span className="mt-said">{saidHits.length ? <Hl text={said} hits={saidHits} /> : said}</span>
          </Tooltip>
        ) : (
          meetingMeta(m, now, noDay)
        )
      }
      trailing={badge ? <Badge status="running" label={badge} /> : null}
      menu={
        <>
          {calendar && (
            <MenuItem icon="calendar" href={calendar}>
              Open calendar
            </MenuItem>
          )}
          <MenuItem icon="edit" onClick={() => openMeetingNotes(m)}>
            Notes
          </MenuItem>
        </>
      }
      onClick={open}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          open();
        }
      }}
    />
  );
});
