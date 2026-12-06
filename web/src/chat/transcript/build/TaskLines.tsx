import { memo } from 'react';
import { useStore } from '../../../app/store';
import { Icon } from '../../../ui/Icon';
import { Pressable, Tooltip } from '../../../ui';
import type { FoldRow } from '../rows/workFold';
import { shownWork, toggleWork } from '../../chatActions';
import { foldOpen, runningStep } from '../rows/steps';
import { useChatTranscriptView } from '../transcriptView';
import { editMarks } from '../../../../../shared/workspace/edits';
import { plural } from '../../../ui/util';

// Whether a live fold already shows the working dots, on a task row or beside the running step.
export function foldSpins(row: Extract<FoldRow, { kind: 'fold' }>, cwd: string) {
  return (
    (row.steps.length > 0 && (row.steps.some((s) => !s.done) || !!row.now)) ||
    (row.work.tools > 0 && runningStep(row.hidden, cwd) !== '')
  );
}

// A turn's tasks as small lines, and on the right a button that opens the turn's tool calls in their own tab.
// A finished turn shows only the tasks it marked done: the steps it never reached are no longer next.
export const Tasks = memo(function Tasks({
  row: { id, hidden, steps: all, now, thought, work, claims, proposed, remembered },
  live,
}: {
  row: Extract<FoldRow, { kind: 'fold' }>;
  live: boolean;
}) {
  const tools = work.tools;
  const marks = editMarks(work);
  const edits = [marks.add, marks.del].filter(Boolean).join(' ');
  const extra = [
    edits && `lines ${edits}`,
    claims.length > 0 && `used ${plural(claims.length, 'claim')}`,
    proposed.length > 0 && `proposed ${plural(proposed.length, 'claim')}`,
    remembered.length > 0 && `remembered ${plural(remembered.length, 'memory', 'memories')}`,
  ].filter(Boolean);
  const cwd = useStore((s) => s.session.cwd);
  const open = shownWork.use((s) => Object.values(s).includes(id));
  const steps = live ? all : all.filter((s) => s.done);
  const done = steps.filter((s) => s.done).length;
  const current = live ? steps.find((s) => !s.done) : undefined;
  const spin = (
    <span className="tr-dots" aria-hidden="true">
      <i />
      <i />
    </span>
  );
  const doing = live ? runningStep(hidden, cwd) : '';
  const rowSpin = live && steps.length > 0 && (!!current || !!now);
  const view = useChatTranscriptView();
  const thinking = live || foldOpen(view, 'thinking') ? thought : '';
  if (!tools && !steps.length && !thinking) return null;
  return (
    <div id={`turn-work:${id}`} className="tr-steps">
      <div className="tr-steps-head">
        {steps.length > 0 && (
          <span>{done < steps.length ? `Tasks · ${done} of ${steps.length}` : plural(steps.length, 'task')}</span>
        )}
        {tools > 0 && (
          <Tooltip
            text={`${open ? "Close this turn's tool calls" : "Open this turn's tool calls in a tab"}${extra.map((e) => `, ${e}`).join('')}`}
          >
            <Pressable className={`tr-tools${open ? ' on' : ''}`} aria-pressed={open} onClick={() => toggleWork(id)}>
              {doing ? (
                <>
                  {!rowSpin && spin}
                  <span className="tr-doing">{doing}</span>
                </>
              ) : (
                `Used ${plural(tools, 'tool')}`
              )}
              <Icon name="chevron-right" small />
            </Pressable>
          </Tooltip>
        )}
      </div>
      {thinking && <div className="tr-thought">{thinking}</div>}
      {steps.length > 0 && (
        <ul className="tr-tasks">
          {steps.map((s) => (
            <li key={s.id} className={s.done ? 'done' : s === current ? 'now' : undefined}>
              {s.done ? <Icon name="check" small /> : s === current ? spin : <Icon name="circle-large-outline" small />}
              <span>{s === current && now ? now : s.title}</span>
            </li>
          ))}
          {live && !current && now && (
            <li className="now">
              {spin}
              <span>{now}</span>
            </li>
          )}
        </ul>
      )}
    </div>
  );
});
