import { useAssistant } from '../../data';
import type { ItemRow } from '../../data/sync';
import { Button, SectionHeader, toast } from '../../../ui';

import { clock } from '../week/time';
import { minutesText } from '../../data/tasks/plan';
import { parseLog, removeSession } from '../../data/tasks/timeLog';
import { useFold } from '../../sections';

export function TaskTimeLog({ row }: { row: ItemRow }) {
  const { store, snap } = useAssistant();
  const fold = useFold('time-log');
  const spent = Number(row.spent) || 0;
  const sessions = parseLog(row.time_log).sort((a, b) => b.at - a.at);
  const byHand = spent - sessions.reduce((n, s) => n + s.min, 0);
  const removeTime = (id: string, min: number) => {
    if (snap.phase !== 'ready') return toast('Unlock Codex to remove the time');
    const before = { spent: row.spent ?? null, time_log: row.time_log ?? null };
    void store.update(row, removeSession(row.time_log, row.spent, id));
    toast(`Removed ${minutesText(min)}`, { undo: () => void store.update(row, before) });
  };
  if (sessions.length === 0 && byHand <= 0) return null;
  return (
    <section>
      <SectionHeader label="Time log" count={sessions.length || undefined} {...fold} />
      {fold.open && (
        <div className="ov-fold">
          <div className="as-tt-log">
            {sessions.map((s) => (
              <div key={s.id}>
                <span>
                  {new Date(s.at).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}{' '}
                  {clock(s.at)}
                </span>
                <span>{minutesText(s.min)}</span>
                <Button
                  variant="ghost"
                  small
                  icon="close"
                  aria-label={`Remove ${minutesText(s.min)}`}
                  onClick={() => removeTime(s.id, s.min)}
                >
                  Remove
                </Button>
              </div>
            ))}
            {byHand > 0 && (
              <div className="as-tt-log-rest">
                <span>Earlier or added by hand: {minutesText(byHand)}</span>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
