import { memo, useMemo } from 'react';
import { useStore } from '../../../app/store';
import { Icon } from '../../../ui/Icon';
import { Pressable, Tooltip } from '../../../ui';
import { editPairs } from '../../../../../shared/workspace/edits';
import { timelineRows, type TimelineRow } from '../../../../../shared/chat/timeline';
import { shownWork, toggleWork } from '../../chatActions';
import { Detail, Diff, EditMarks } from '../rows/StepDetail';
import { firstLine, relPath, stepLabel, type Item, type ToolResult, type ToolUse } from '../rows/steps';
import { plural } from '../../../ui/util';
import { Markdown } from '../../Chat';
import { workTitle, type Work } from '../rows/workFold';
import { AgentRows } from './AgentRows';
import { Line, NoteLine, label } from './TimelineLine';
import { itemState, timelineItems, type Segment, type ToolItem } from './timelineItems';

// The tool's name as the timeline shows it, an MCP tool by its own name.
const toolName = (name: string) => (name.startsWith('mcp__') ? name.split('__').slice(2).join('__') : name);

// "55 lines" for a step's output, nothing while it has none.
const lineCount = (text?: string) => {
  const t = text?.trimEnd();
  return t ? plural(t.split('\n').length, 'line') : '';
};

// What a step's line says after the tool's name: a Bash step's description, an MCP tool's summary, else its object.
function stepText(use: ToolUse, cwd: string, result?: ToolResult) {
  const { verb, object, mono, note } = stepLabel(use.name, use.input, cwd, result);
  if (use.name === 'Bash') return { text: label(verb, object, mono), note };
  return { text: label('', use.name.startsWith('mcp__') ? use.summary || '' : object || verb, mono), note };
}

// A step or an edited file as one line: the tool's name, what it did and its output's length; the command, input and
// output only show open.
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
    return (
      <Line
        state={state}
        startOpen={startOpen}
        name={it.uses.some((u) => u.name === 'Write') ? 'Write' : 'Edit'}
        text={label('', relPath(it.path, cwd))}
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
  const { text, note } = stepText(use, cwd, result);
  const err = state === 'failed' ? firstLine(result?.text ?? '') : '';
  const lines = lineCount(result?.text);
  return (
    <Line
      state={state}
      startOpen={startOpen}
      name={toolName(use.name)}
      text={text}
      end={
        err ? (
          <span className="tr-tl-err">{err}</span>
        ) : note ? (
          <span className="tr-note">{note}</span>
        ) : (
          lines && <span className="tr-tl-lines">{lines}</span>
        )
      }
    >
      <Detail use={use} result={result} />
    </Line>
  );
}

// A turn's tool steps and Claude's text between them as a timeline, open in every state, and an icon that opens them in
// the Tool calls tab.
export const TurnSteps = memo(function TurnSteps({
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
  const { rows, byId } = useMemo(() => {
    const { segments, byId } = timelineItems(hidden, live);
    const rows = segments.flatMap<Extract<Segment, { kind: 'note' }> | TimelineRow>((s) =>
      s.kind === 'note' ? [s] : timelineRows(s.input),
    );
    return { rows, byId };
  }, [hidden, live]);
  const inTab = shownWork.use((s) => Object.values(s).includes(id));
  if (work.tools === 0) return null;
  const title = workTitle(work, live);
  const summary = [title.failed, title.text, ...extra].filter(Boolean).join(', ');
  return (
    <div className="tr-tl-host">
      <Tooltip text={`${inTab ? "Close this turn's tool calls" : "Open this turn's tool calls in a tab"}: ${summary}`}>
        <Pressable
          className={`tr-tools${inTab ? ' on' : ''}`}
          aria-label="Tool calls"
          aria-pressed={inTab}
          onClick={() => toggleWork(id)}
        >
          <Icon name="link-external" small />
        </Pressable>
      </Tooltip>
      <ol className="tr-tl">
        {rows.map((r) => {
          if (r.kind === 'note')
            return (
              <NoteLine key={r.it.id}>
                <Markdown text={r.it.text} id={r.it.streaming ? undefined : r.it.id} fade={r.it.streaming} />
              </NoteLine>
            );
          const items = r.ids.flatMap((i) => byId.get(i) ?? []);
          if (r.kind === 'agents')
            return <AgentRows key={r.ids[0]} agents={items.filter((it) => it.kind === 'agent')} />;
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
    </div>
  );
});
