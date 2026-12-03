import { useState } from 'react';
import { live, type Brief } from '../data/wiki/wiki';
import { openTask, type Filter } from '../view';
import { morningLines, parseMorningRows, taskRows, MORNING_LABELS, TASK_SECTIONS } from '../../../../shared/morning';
import { IconButton } from '../../ui/Button';
import { save, stored } from '../../ui/util';

const DISMISSED = 'codex:morning:dismissed';

// Today's morning brief at the top of Overview, as Duet writes it: the headline, then one "Topic: status" line each; Close hides it for the day.
export function MorningCard({ briefs, filter, now }: { briefs: Brief[]; filter: Filter; now: number }) {
  const [hidden, setHidden] = useState(() => stored<string[]>(DISMISSED, []));
  const day = new Date(now).setHours(0, 0, 0, 0);
  const mornings = live(briefs).filter((b) => b.kind === 'morning' && b.from_at === day);
  const all = mornings.filter((b) => filter === 'all' || b.profile === filter);
  const today = all.filter((b) => !hidden.includes(b.profile + b.id));
  if (!today.length) return null;
  const close = (b: Brief) => {
    const next = [...hidden.filter((k) => mornings.some((x) => x.profile + x.id === k)), b.profile + b.id];
    save(DISMISSED, next);
    setHidden(next);
  };
  return (
    <>
      {today.map((b) => {
        const rows = parseMorningRows(b.rows);
        return (
        <section key={b.profile + b.id} className="ov-morning">
          <div className="ov-morning-head">
            <strong>{filter === 'all' && `${b.profile === 'work' ? 'Work' : 'Personal'} · `}{b.text}</strong>
            <IconButton size="sm" icon="close" label="Close brief" onClick={() => close(b)} />
          </div>
          <ul>
            {morningLines(rows).map((l) => <li key={l.label}><b>{l.label}:</b> {l.text}</li>)}
            {TASK_SECTIONS.map((s) => {
              const list = taskRows(rows, s);
              return list.length > 0 && (
                <li key={s}><b>{MORNING_LABELS[s]}:</b>{' '}
                  {list.map((c, i) => (
                    <span key={c.item}>{i > 0 && ', '}<button type="button" className="ov-morning-link" onClick={() => openTask({ profile: b.profile, id: c.item })}>{c.title}</button>{c.meta && ` (${c.meta})`}</span>
                  ))}
                </li>
              );
            })}
          </ul>
        </section>
        );
      })}
    </>
  );
}
