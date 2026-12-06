import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../../ui/Icon';
import { Menu, MenuItem, Pressable, Select, TextField, Tooltip } from '../../../ui';
import { dayLabel, pad, ymd } from '../../data/dates';
import { clock, meetingTitle } from '../../../../../shared/util';
import type { Meeting } from '../../data/wiki/wiki';

import { EVENING, MORNING } from '../../data/tasks/dateSheet';

// Times are picked as a part of the day, not a minute.
export { EVENING, MORNING };
export { hasTime } from '../../../../../shared/workspace/overview';
const slot = (now: Date, days: number, hour: number) =>
  new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour).getTime();

// Mirrors the hub's quiet hours (assistant/src/jobs/remind.ts): no reminders from 17:00 to 08:00.
export const muted = (at: number) => {
  const h = new Date(at).getHours();
  return h >= 17 || h < 8;
};

export function slots(now = new Date()): { label: string; at: number }[] {
  const h = now.getHours();
  return [
    ...(h < MORNING ? [{ label: 'This morning', at: slot(now, 0, MORNING) }] : []),
    ...(h < EVENING ? [{ label: 'This evening', at: slot(now, 0, EVENING) }] : []),
    { label: 'Tomorrow morning', at: slot(now, 1, MORNING) },
    { label: 'Tomorrow evening', at: slot(now, 1, EVENING) },
    { label: 'Next week', at: slot(now, (8 - now.getDay()) % 7 || 7, MORNING) },
  ];
}

export { clock };

// clockOnly always shows the clock time, never "morning" or "evening".
export function when(at: number, now = Date.now(), withTime = false, clockOnly = false) {
  const d = new Date(at);
  const today = new Date(now);
  const days = Math.round(
    (new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() -
      new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) /
      86400000,
  );
  const part = clockOnly
    ? null
    : d.getMinutes() === 0 && d.getHours() === MORNING
      ? 'morning'
      : d.getMinutes() === 0 && d.getHours() === EVENING
        ? 'evening'
        : null;
  const time = part ?? clock(at);
  if (days === 0) return part ? `this ${part}` : time;
  if (days === 1) return `tomorrow ${time}`;
  if (days === -1) return `yesterday ${time}`;
  if (days > 1 && days < 7) return `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
  const date = dayLabel(at);
  return withTime ? `${date} ${time}` : date;
}

// A meeting's day and time for search hits: a bare clock today, else "Tomorrow 09:15", "Mon 09:15", "1 Dec 09:15".
export const meetingWhen = (at: number, now = Date.now()) => {
  const s = when(at, now, true, true);
  return s.charAt(0).toUpperCase() + s.slice(1);
};

// The Tasks empty state names the first meeting still to start; a running one is not next.
export function allClearText(meetings: Pick<Meeting, 'starts_at' | 'title'>[], now = Date.now()) {
  const next = meetings
    .filter((m) => m.starts_at != null && m.starts_at > now)
    .sort((a, b) => a.starts_at! - b.starts_at!)[0];
  return next ? `All clear. Next: ${when(next.starts_at!, now, false, true)} ${meetingTitle(next)}` : 'All clear';
}

// A menu of morning and evening slots, plus a day picker that lands on that day's morning.
export function PickTime({
  className,
  value,
  onPick,
  label = 'Pick time',
  title,
}: {
  className: string;
  value?: number | null;
  onPick: (at: number) => void;
  label?: React.ReactNode;
  title?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  // React's onChange fires on every input event; the native change event fires once the picker is confirmed.
  // Confirming a pre-filled date fires no change, so the input is pre-filled only when the time is already that day's
  // morning, the result of picking it. Otherwise it starts empty and any confirmed day counts.
  useEffect(() => {
    const el = input.current!;
    const change = () => {
      const [y, m, d] = el.value.split('-').map(Number);
      if (y && m && d) pick.current(new Date(y, m - 1, d, MORNING).getTime());
    };
    el.addEventListener('change', change);
    return () => el.removeEventListener('change', change);
  }, []);
  const choose = (v: string) => {
    if (v !== 'day') return v && onPick(Number(v));
    const el = input.current;
    if (!el) return;
    const d = new Date(value ?? NaN);
    el.value = value === new Date(d.getFullYear(), d.getMonth(), d.getDate(), MORNING).getTime() ? ymd(value) : '';
    try {
      el.showPicker();
    } catch {
      el.focus();
      el.click();
    }
  };
  return (
    <span className="as-pick" onClick={(e) => e.stopPropagation()}>
      <Pressable className={className} tabIndex={-1}>
        <Icon name="calendar" small /> {label}
      </Pressable>
      <Tooltip text={title ?? 'Pick time'} describe={false}>
        <Select bare value="" aria-label={title ?? 'Pick time'} onChange={(e) => choose(e.target.value)}>
          <option value="" disabled>
            {title ?? 'Pick time'}
          </option>
          {slots().map((s) => (
            <option key={s.label} value={s.at}>
              {s.label}
            </option>
          ))}
          <option value="day">Pick a day…</option>
        </Select>
      </Tooltip>
      <TextField bare ref={input} type="date" tabIndex={-1} aria-hidden />
    </span>
  );
}

const localDateTime = (t: number) => {
  const d = new Date(t);
  return `${ymd(t)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

// Text that opens the device's date and time picker, or with skipAt a menu of skip and the picker; clearing the picker clears the time.
export function PickDue({
  className,
  value,
  onPick,
  remind,
  onRemind,
  skipAt,
  onSkip,
  children,
}: {
  className?: string;
  value: number | null;
  onPick: (at: number | null) => void;
  remind?: number | null;
  onRemind?: (r: number | null) => void;
  skipAt?: number | null;
  onSkip?: () => void;
  children: React.ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  useEffect(() => {
    const el = input.current!;
    const change = () => {
      const t = el.value ? new Date(el.value).getTime() : null;
      if (t == null || Number.isFinite(t)) pick.current(t);
    };
    el.addEventListener('change', change);
    return () => el.removeEventListener('change', change);
  }, []);
  const [menu, setMenu] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  const open = () => {
    const el = input.current!;
    el.value = value == null ? '' : localDateTime(value);
    try {
      el.showPicker();
    } catch {
      el.focus();
      el.click();
    }
  };
  return (
    <span className={`as-pick ${className ?? ''}`}>
      <Pressable
        ref={chip}
        type="button"
        aria-haspopup={skipAt != null ? 'menu' : undefined}
        aria-expanded={skipAt != null ? menu : undefined}
        onClick={skipAt != null ? () => setMenu(!menu) : open}
      >
        {children}
      </Pressable>
      {menu && skipAt != null && (
        <Menu trigger={chip} onClose={() => setMenu(false)}>
          <MenuItem
            onClick={() => {
              setMenu(false);
              onSkip?.();
            }}
          >
            Skip this one · {when(skipAt, Date.now(), true)}
          </MenuItem>
          <MenuItem
            onClick={() => {
              setMenu(false);
              open();
            }}
          >
            Pick date and time…
          </MenuItem>
        </Menu>
      )}
      <TextField bare ref={input} type="datetime-local" tabIndex={-1} aria-hidden />
    </span>
  );
}
