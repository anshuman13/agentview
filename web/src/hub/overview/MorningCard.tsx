import { useState } from 'react';
import { live, type Brief } from '../wiki/data/wiki';
import { openTask, type Filter } from '../view';
import {
  liveMorning,
  morningLines,
  morningOpen,
  parseMorningRows,
  taskRows,
  MORNING_LABELS,
  TASK_SECTIONS,
} from '../../../../shared/tasks/morning';
import { clock } from '../../../../shared/util';
import { IconButton, Pressable, SectionHeader } from '../../ui';
import { useAssistantData } from '../data';
import { save, stored } from '../../ui/util';

const DISMISSED = 'codex:morning:dismissed';
const OPEN = 'codex:morning:open';

// Today's morning briefs below Today on Overview, in one folding section; each a live headline, the text stored at brief time as a muted line,
// then one "Topic: status" line each without ended meetings and done tasks; Close hides it for the day.
export function MorningCard({ briefs, filter, now }: { briefs: Brief[]; filter: Filter; now: number }) {
  const [hidden, setHidden] = useState(() => stored<string[]>(DISMISSED, []));
  const snap = useAssistantData();
  const day = new Date(now).setHours(0, 0, 0, 0);
  const [choice, setChoice] = useState(() => stored<{ day: number; open: boolean } | null>(OPEN, null));
  const open = morningOpen(new Date(now), choice?.day === day ? choice.open : null);
  const mornings = live(briefs).filter((b) => b.kind === 'morning' && b.from_at === day);
  const all = mornings.filter((b) => filter === 'all' || b.profile === filter);
  const today = all.filter((b) => !hidden.includes(b.profile + b.id));
  if (!today.length) return null;
  const close = (b: Brief) => {
    const next = [...hidden.filter((k) => mornings.some((x) => x.profile + x.id === k)), b.profile + b.id];
    save(DISMISSED, next);
    setHidden(next);
  };
  const toggle = () => {
    const next = { day, open: !open };
    save(OPEN, next);
    setChoice(next);
  };
  return (
    <>
      <SectionHeader label="Morning brief" count={today.length} open={open} onToggle={toggle} />
      {open &&
        today.map((b) => {
          const { headline, rows } = liveMorning(
            parseMorningRows(b.rows),
            snap.items.filter((i) => i.profile === b.profile),
            snap.meetings.filter((m) => m.profile === b.profile),
            now,
          );
          return (
            <section key={b.profile + b.id} className="ov-morning">
              <div className="ov-morning-head">
                <strong>
                  {filter === 'all' && `${b.profile === 'work' ? 'Work' : 'Personal'} · `}
                  {headline}
                </strong>
                <IconButton icon="close" label="Close brief" onClick={() => close(b)} />
              </div>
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
                              onClick={() => openTask({ profile: b.profile, id: c.item })}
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
    </>
  );
}
