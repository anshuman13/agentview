import { useState } from 'react';
import { live, type Brief } from '../wiki/data/wiki';
import { openTask, type Filter } from '../view';
import {
  liveMorning,
  morningLines,
  parseMorningRows,
  taskRows,
  MORNING_LABELS,
  TASK_SECTIONS,
} from '../../../../shared/tasks/morning';
import { clock } from '../../../../shared/util';
import { Dialog, Pressable } from '../../ui';
import { useAssistantData } from '../data';
import { save, stored } from '../../ui/util';

const OPENED = 'codex:morning:dismissed';

// Today's morning briefs not opened yet; opened() marks them read for good, so the Today row leaves.
export function useMornings(briefs: Brief[], filter: Filter, now: number) {
  const [seen, setSeen] = useState(() => stored<string[]>(OPENED, []));
  const day = new Date(now).setHours(0, 0, 0, 0);
  const mornings = live(briefs).filter((b) => b.kind === 'morning' && b.from_at === day);
  const unread = mornings.filter((b) => (filter === 'all' || b.profile === filter) && !seen.includes(b.profile + b.id));
  const opened = (read: Brief[]) => {
    const next = [
      ...seen.filter((k) => mornings.some((x) => x.profile + x.id === k)),
      ...read.map((b) => b.profile + b.id),
    ];
    save(OPENED, next);
    setSeen(next);
  };
  return { unread, opened };
}

// The morning briefs in a sheet: each a live headline, the text stored at brief time as a muted line, then one
// "Topic: status" line each without ended meetings and done tasks.
export function MorningSheet({
  briefs,
  filter,
  now,
  onClose,
}: {
  briefs: Brief[];
  filter: Filter;
  now: number;
  onClose: () => void;
}) {
  const snap = useAssistantData();
  return (
    <Dialog title="Morning brief" heading onClose={onClose}>
      {briefs.map((b) => {
        const { headline, rows } = liveMorning(
          parseMorningRows(b.rows),
          snap.items.filter((i) => i.profile === b.profile),
          snap.meetings.filter((m) => m.profile === b.profile),
          now,
        );
        return (
          <section key={b.profile + b.id} className="ov-morning">
            <strong>
              {filter === 'all' && `${b.profile === 'work' ? 'Work' : 'Personal'} · `}
              {headline}
            </strong>
            {b.text && (
              <p className="ov-morning-at">
                {b.to_at ? `At ${clock(b.to_at)}: ` : ''}
                {b.text}
              </p>
            )}
            <ul>
              {morningLines(rows).map((l) => (
                <li key={l.label}>
                  <b>{l.label}:</b> {l.text}
                </li>
              ))}
              {TASK_SECTIONS.map((s) => {
                const list = taskRows(rows, s);
                return (
                  list.length > 0 && (
                    <li key={s}>
                      <b>{MORNING_LABELS[s]}:</b>{' '}
                      {list.map((c, i) => (
                        <span key={c.item}>
                          {i > 0 && ', '}
                          <Pressable
                            link
                            className="ov-morning-link"
                            onClick={() => {
                              onClose();
                              openTask({ profile: b.profile, id: c.item });
                            }}
                          >
                            {c.title}
                          </Pressable>
                          {c.meta && ` (${c.meta})`}
                        </span>
                      ))}
                    </li>
                  )
                );
              })}
            </ul>
          </section>
        );
      })}
    </Dialog>
  );
}

// The headline the brief row shows as its meta: the first unread brief's, live.
export function useMorningHeadline(b: Brief | undefined, now: number) {
  const snap = useAssistantData();
  if (!b) return '';
  return liveMorning(
    parseMorningRows(b.rows),
    snap.items.filter((i) => i.profile === b.profile),
    snap.meetings.filter((m) => m.profile === b.profile),
    now,
  ).headline;
}
