import { memo, useMemo, useState } from 'react';
import { useStore } from '../../../app/store';
import { Icon } from '../../../ui/Icon';
import { Pressable, Tooltip } from '../../../ui';
import { billing } from '../../../../../shared/workspace/providers';
import { editPairs } from '../../../../../shared/workspace/edits';
import { timelineRows } from '../../../../../shared/chat/timeline';
import { shownWork, toggleWork } from '../../chatActions';
import { boxSaved, saveBox } from '../rows/boxOpen';
import { Detail, Diff, EditMarks } from '../rows/StepDetail';
import { duration, firstLine, relPath, runningStep, stepLabel, type Item } from '../rows/steps';
import { workTitle, type Work } from '../rows/workFold';
import { AgentRows } from './AgentRows';
import { Line, label } from './TimelineLine';
import { itemState, timelineItems, type ToolItem } from './timelineItems';

// A step or an edited file as one line; the command, input and output only show open.
export function StepLine({
  it,
  live,
  cwd,
  startOpen,
}: {
  it: Exclude<ToolItem, { kind: 'agent' }>;
  live: boolean;
  cwd: string;
  startOpen?: boolean;
}) {
  const state = itemState(it, live);
  if (it.kind === 'file') {
    const verb = it.uses.some((u) => u.name === 'Write') ? 'Wrote' : 'Edited';
    return (
      <Line
        state={state}
        startOpen={startOpen}
        text={label(verb, relPath(it.path, cwd))}
        end={it.error ? <span className="tr-tl-err">{it.error}</span> : <EditMarks count={it.count} />}
      >
        <div className="tr-diffs">
          {it.uses
            .flatMap((u) => editPairs(u.name, u.input) ?? [])
            .map(([a, b], n) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a file's edits only grow at the end
              <Diff key={n} a={a} b={b} path={it.path} />
            ))}
        </div>
      </Line>
    );
  }
  const { use, result } = it;
  const { verb, object, mono, note } = stepLabel(use.name, use.input, cwd, result);
  const dur = result ? duration(result.at - use.at) : '';
  const err = state === 'failed' ? firstLine(result?.text ?? '') : '';
  return (
    <Line
      state={state}
      startOpen={startOpen}
      text={label(verb, object, mono)}
      end={
        err ? (
          <span className="tr-tl-err">{err}</span>
        ) : note ? (
          <span className="tr-note">{note}</span>
        ) : (
          dur && <span className="tr-dur">{dur}</span>
        )
      }
    >
      <Detail use={use} result={result} />
    </Line>
  );
}

// A turn's tool steps as a timeline under its tasks: one summary line that folds them, open while the turn runs and
// closed once it ends unless this device opened or closed it, and an icon that opens them in the Tool calls tab.
export const Timeline = memo(function Timeline({
  id,
  hidden,
  work,
  live,
  extra = [],
}: {
  id: string;
  hidden: Item[];
  work: Work;
  live: boolean;
  extra?: string[];
}) {
  const cwd = useStore((s) => s.session.cwd) ?? '';
  const provider = useStore((s) => s.session.provider);
  const key = `timeline:${id}`;
  const [saved, setSaved] = useState(() => boxSaved(key));
  const open = saved ?? live;
  const { rows, byId } = useMemo(() => {
    const { input, byId } = timelineItems(hidden, live);
    return { rows: timelineRows(input), byId };
  }, [hidden, live]);
  const inTab = shownWork.use((s) => Object.values(s).includes(id));
  if (work.tools === 0) return null;
  const doing = live ? runningStep(hidden, cwd) : '';
  const title = workTitle(work, live, billing(provider));
  const toggle = () => {
    saveBox(key, !open);
    setSaved(!open);
  };
  return (
    <div className="tr-tl-host">
      <div className="tr-tl-head">
        <Pressable className="tr-tl-sum" aria-expanded={open} onClick={toggle}>
          <Icon name={open ? 'chevron-down' : 'chevron-right'} small />
          {doing ? (
            <>
              <span className="tr-dots" aria-hidden="true">
                <i />
                <i />
              </span>
              <span className="tr-doing">{doing}</span>
            </>
          ) : (
            <span className="tr-tl-title">
              {title.failed && <span className="tr-tl-failed">{title.failed}</span>}
              {title.failed && title.text && ' · '}
              {title.text}
            </span>
          )}
        </Pressable>
        <Tooltip
          text={`${inTab ? "Close this turn's tool calls" : "Open this turn's tool calls in a tab"}${extra.map((e) => `, ${e}`).join('')}`}
        >
          <Pressable
            className={`tr-tools${inTab ? ' on' : ''}`}
            aria-label="Tool calls"
            aria-pressed={inTab}
            onClick={() => toggleWork(id)}
          >
            <Icon name="link-external" small />
          </Pressable>
        </Tooltip>
      </div>
      {open && rows.length > 0 && (
        <ol className="tr-tl">
          {rows.map((r) => {
            const items = r.ids.flatMap((i) => byId.get(i) ?? []);
            if (r.kind === 'agents')
              return <AgentRows key={r.ids[0]} agents={items.filter((it) => it.kind === 'agent')} cwd={cwd} />;
            if (r.kind === 'explored')
              return (
                <Line key={r.ids[0]} state={r.state} text={r.label}>
                  <ol className="tr-tl tr-tl-sub">
                    {items.map((it) => it.kind !== 'agent' && <StepLine key={it.id} it={it} live={live} cwd={cwd} />)}
                  </ol>
                </Line>
              );
            const it = items[0];
            return it && it.kind !== 'agent' ? <StepLine key={it.id} it={it} live={live} cwd={cwd} /> : null;
          })}
        </ol>
      )}
    </div>
  );
});
