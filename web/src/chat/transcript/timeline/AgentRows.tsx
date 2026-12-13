import { useMemo, useState } from 'react';
import { useStore } from '../../../app/store';
import { IconButton, Pressable } from '../../../ui';
import { useTick } from '../../../ui/util';
import { agentGroup, agentMeta } from '../../../../../shared/chat/timeline';
import type { AgentEvent } from '../../../../../shared/protocol';
import { Markdown } from '../../Chat';
import { stepLabel, type Item } from '../rows/steps';
import { agentRow, itemState } from './timelineItems';
import { Line } from './TimelineLine';

type AgentItem = Extract<Item, { kind: 'agent' }>;

// What a running agent did last, as its step line says it.
function lastStep(it: AgentItem) {
  const last = [...it.steps].reverse().find((s) => s.kind === 'step' || s.kind === 'agent');
  if (!last || (last.kind !== 'step' && last.kind !== 'agent')) return '';
  const { verb, object } = stepLabel(last.use.name, last.use.input);
  return [verb, object].filter(Boolean).join(' ');
}

// The Agents rail listens for this; the same event the status line's agents button sends.
const openInAgents = (id: string) => window.dispatchEvent(new CustomEvent('open-agent', { detail: id }));

// The agents a turn started together, at the place they started: an indented row each (up to 3, then "+N more
// agents"), live while they run, the report folded under each, and one combined line for two or more.
export function AgentRows({ agents }: { agents: AgentItem[] }) {
  const events = useStore((s) => s.events);
  const live = useStore((s) => s.live.find((c) => c.id === s.session.id)?.agentList);
  const now = useTick(
    1000,
    agents.some((a) => a.running),
  );
  const [all, setAll] = useState(false);
  const info = useMemo(() => {
    const ids = new Set(agents.map((a) => a.id));
    const out = new Map<string, AgentEvent>();
    for (const e of events) if (e.kind === 'agent' && ids.has(e.toolUseId)) out.set(e.toolUseId, e);
    return out;
  }, [events, agents]);
  const rows = agents.map((it) => ({
    it,
    ...agentRow(
      it,
      info.get(it.id),
      live?.find((l) => l.id === it.id),
      now,
    ),
  }));
  const group = agentGroup(rows.map((r) => r.facts));
  const shown = all ? rows : rows.slice(0, group.shown);
  return (
    <li className="tr-tl-row tr-tl-group">
      <ol className="tr-tl tr-tl-agents">
        {shown.map(({ it, description, facts }) => (
          <Line
            key={it.id}
            className="tr-tl-agent"
            state={itemState(it, false)}
            text={
              <>
                <span className="tr-tl-name">{description}</span>
                <span className="tr-tl-meta">{agentMeta(facts)}</span>
              </>
            }
            actions={<IconButton icon="link-external" label="Open in Agents" onClick={() => openInAgents(it.id)} />}
          >
            <div className="tr-tl-report">
              {it.running ? (
                <span className="tr-tl-progress">{it.progress || lastStep(it) || 'Starting…'}</span>
              ) : (
                <Markdown text={it.result?.text || '(no report)'} id={it.id} />
              )}
            </div>
          </Line>
        ))}
        {group.more && !all && (
          <li className="tr-tl-row tr-tl-more">
            <Pressable className="tr-tl-line" onClick={() => setAll(true)}>
              <span className="tr-tl-text">{group.more}</span>
            </Pressable>
          </li>
        )}
        {group.combined && <li className="tr-tl-row tr-tl-combined">{group.combined}</li>}
      </ol>
    </li>
  );
}
