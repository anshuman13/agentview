import { Fragment } from 'react';
import { send, useStore } from '../app/store';
import { Button, EmptyState, Pressable, SectionHeader, Tooltip } from '../ui';
import { Icon } from '../ui/Icon';
import { AgentRow, STATUS_ICON } from './AgentRow';
import { Markdown } from '../chat/Chat';
import { Row } from '../chat/transcript/Transcript';
import { copyText } from '../hub/view';
import { agentCounts, agentsOf, elapsed, openAgent, reportText, tokens, type Agent } from './agents';
import { plural, useTick } from '../ui/util';
import { useCan } from '../chat/useCan';
import type { AgentStatus } from '../../../shared/protocol';

const useAgents = () => useStore((s) => agentsOf(s.events, s.live.find((c) => c.id === s.session.id)?.agentList));

const STATUS_LABEL: Record<AgentStatus, string> = {
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
};

const took = (a: Agent, now: number) => elapsed((a.endedAt ?? now) - a.startedAt);

export function AgentsPane({
  selected,
  onSelect,
  stack,
}: {
  selected: string | null;
  onSelect: (id: string | null) => void;
  stack?: boolean;
}) {
  const agents = useAgents();
  const running = useStore((s) => s.live.find((c) => c.id === s.session.id)?.agentList);
  const unseen = (running ?? []).filter((r) => !agents.some((a) => a.id === r.id));
  const cwd = useStore((s) => s.session.cwd);
  const now = useTick(1000, unseen.length > 0 || agents.some((a) => a.status === 'running'));
  const list = [...agents].reverse();
  // A workflow's agents group by their phase, the stages of the run, in the order the stages started.
  const runs = new Set(agents.map((a) => a.group).filter(Boolean)).size;
  const stageOf = (a: Agent) => {
    if (!a.group) return undefined;
    const phase = a.type !== 'general-purpose' ? a.type : '';
    return phase ? (runs > 1 ? `${a.group} · ${phase}` : phase) : a.group;
  };
  const groups = [...new Set(agents.map(stageOf))]
    .map((g) => [g, list.filter((a) => stageOf(a) === g)] as const)
    .sort(([a], [b]) => Number(a !== undefined) - Number(b !== undefined));
  const current = agents.find((a) => a.id === selected) ?? list[0];

  if (!agents.length && !unseen.length) {
    return <EmptyState look="line" title="No sub-agents in this chat yet" />;
  }

  const agentRow = (a: Agent) => {
    const last = (a.status === 'running' && a.info?.progress) || a.lastStep;
    const sub = [
      a.group ? STATUS_LABEL[a.status] : a.status,
      a.steps.length > 0 && plural(a.steps.length, 'step'),
      last,
    ]
      .filter(Boolean)
      .join(' · ');
    return (
      <AgentRow
        key={a.id}
        status={a.status}
        description={a.description}
        meta={sub}
        trailing={a.group && a.info?.usage ? `${took(a, now)} · ${tokens(a.info.usage.tokens)}` : took(a, now)}
        current={stack ? a.id === selected : a.id === current?.id}
        onClick={() => onSelect(a.id)}
      />
    );
  };

  return (
    <div className={`ag ${stack ? 'stack' : ''} ${selected && current?.id === selected ? 'picked' : ''}`}>
      <div className="ag-side">
        {groups.map(([name, rows]) => (
          <Fragment key={name ?? ''}>
            {(name || !stack) && <SectionHeader label={name ?? 'Agents'} count={rows.length} />}
            <div className="as-group">{rows.map((a) => agentRow(a))}</div>
          </Fragment>
        ))}
        {unseen.length > 0 && (
          <>
            <SectionHeader label="Running" count={unseen.length} />
            <div className="as-group">
              {unseen.map((a) => (
                <AgentRow
                  key={a.id}
                  status="running"
                  description={a.description}
                  meta="Running"
                  trailing={elapsed(now - a.startedAt)}
                />
              ))}
            </div>
          </>
        )}
      </div>
      {current && <AgentDetail key={current.id} a={current} cwd={cwd} now={now} stack={stack} />}
    </div>
  );
}

function AgentDetail({ a, cwd, now, stack }: { a: Agent; cwd: string; now: number; stack?: boolean }) {
  const running = a.status === 'running';
  const canStop = useCan('stopTask');
  const usage = a.info?.usage;
  const meta = [
    a.type,
    a.model,
    took(a, now),
    usage && tokens(usage.tokens),
    usage && plural(usage.toolUses, 'tool use'),
    a.info?.background && 'background',
  ].filter(Boolean);
  return (
    <div className="ag-detail">
      <SectionHeader
        label={
          <>
            <span className={`ag-mark ${a.status}`}>
              <Icon name={STATUS_ICON[a.status]} small spin={running} />
            </span>{' '}
            <Tooltip text={a.description}>
              <span>{a.description}</span>
            </Tooltip>
          </>
        }
        meta={
          running &&
          !a.group &&
          canStop && (
            <Button
              small
              icon="debug-stop"
              title="Stop this agent"
              onClick={() => send({ type: 'stop_task', toolUseId: a.id })}
            >
              Stop
            </Button>
          )
        }
      />
      <div className="ag-meta">{meta.join(' · ')}</div>
      {running && a.info?.progress && <div className="ag-progress">{a.info.progress}</div>}
      {running && (
        <Tooltip text={new Date(a.lastAt).toLocaleString()}>
          <div className="muted small">
            Last activity {elapsed(now - a.lastAt)} ago{a.lastStep && ` · ${a.lastStep}`}
          </div>
        </Tooltip>
      )}
      <section className="ag-report">
        {running ? (
          <div className="muted small">The report shows here when the agent finishes.</div>
        ) : (
          <>
            <Markdown text={reportText(a)} />
            <Button small icon="copy" onClick={() => copyText(reportText(a), 'Report copied')}>
              Copy report
            </Button>
          </>
        )}
      </section>
      {a.prompt && (
        <details className="ag-prompt">
          <summary>Prompt</summary>
          <Markdown text={a.prompt} />
        </details>
      )}
      <section className="ag-steps">
        <div className="ag-label">Steps ({a.steps.length})</div>
        {a.steps.length === 0 && <EmptyState look="line" title="No steps yet" />}
        <div className="ag-steps-list">
          {a.steps.map((s) => (
            <Row key={s.id} it={s} cwd={cwd} settled={!running} />
          ))}
        </div>
      </section>
    </div>
  );
}
