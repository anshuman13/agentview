const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// "You've hit your session limit · resets 1:50am (Europe/Oslo)" gives the time a loop may go on, plus a minute. A
// weekly or model limit names the day too: "resets Dec 9, 5pm" or "resets Dec 9 at 5pm".
// The trailing "(Europe/Oslo)" zone sets the clock; without a known zone the server's local time is used.
// Only a short one-line notice counts, so a normal reply that mentions a limit does not switch accounts.
export function limitReset(text: string, now = Date.now()): number | null {
  if (text.length > 160 || text.trim().includes('\n')) return null;
  const m =
    /^.{0,40}\blimit\b.*?\bresets?\b(?:\s+at)?\s+(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/is.exec(
      text,
    );
  if (!m || (!m[4] && !m[5]) || Number(m[3]) > 23) return null;
  const meridiem = m[5]?.toLowerCase();
  const hours = meridiem ? (Number(m[3]) % 12) + (meridiem === 'pm' ? 12 : 0) : Number(m[3]);
  const minutes = Number(m[4] ?? 0);
  const zone = /\(([A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+)\)\s*$/.exec(text)?.[1];
  const clock = (zone && zoneClock(zone, hours, minutes, now)) || localClock(hours, minutes, now);
  return resetFrom(clock, m[1], Number(m[2]), now);
}

// The first time after now the clock names, on the given day or today and else the next year or day.
function resetFrom(clock: Clock, monthName: string | undefined, day: number, now: number) {
  const { today } = clock;
  if (!monthName) {
    const first = clock.at(today.year, today.month, today.day);
    return (first > now ? first : clock.at(today.year, today.month, today.day + 1)) + 60_000;
  }
  const month = MONTHS.indexOf(monthName.toLowerCase());
  if (month < 0) return null;
  const first = clock.at(today.year, month, day);
  return (first > now ? first : clock.at(today.year + 1, month, day)) + 60_000;
}

type Clock = { today: { year: number; month: number; day: number }; at: (y: number, mo: number, d: number) => number };

function localClock(hours: number, minutes: number, now: number): Clock {
  const d = new Date(now);
  return {
    today: { year: d.getFullYear(), month: d.getMonth(), day: d.getDate() },
    at: (y, mo, day) => new Date(y, mo, day, hours, minutes).getTime(),
  };
}

function zoneClock(zone: string, hours: number, minutes: number, now: number): Clock | null {
  const today = zoneParts(zone, now);
  if (!today) return null;
  return { today, at: (y, mo, day) => zoned(zone, y, mo, day, hours, minutes) };
}

// The wall clock in an IANA zone at an instant, or null when the zone is unknown.
function zoneParts(zone: string, t: number) {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    });
  } catch {
    return null;
  }
  const get = (type: string) => Number(format.formatToParts(t).find((p) => p.type === type)?.value);
  return { year: get('year'), month: get('month') - 1, day: get('day'), hour: get('hour'), minute: get('minute') };
}

// The instant a wall clock time in a zone names: guess it as UTC, then correct by the zone's offset twice so a
// time near a daylight saving change lands on the right side.
function zoned(zone: string, year: number, month: number, day: number, hours: number, minutes: number) {
  const wall = Date.UTC(year, month, day, hours, minutes);
  const offset = (t: number) => {
    const p = zoneParts(zone, t);
    if (!p) return 0;
    return Date.UTC(p.year, p.month, p.day, p.hour, p.minute) - Math.floor(t / 60_000) * 60_000;
  };
  const first = wall - offset(wall);
  return wall - offset(first);
}
