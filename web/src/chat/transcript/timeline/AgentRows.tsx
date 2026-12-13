import { firstLine, type Item } from '../rows/steps';
import { itemState } from './timelineItems';
import { Line } from './TimelineLine';

// The agents a turn started together, at the place they started.
export function AgentRows({ agents }: { agents: Extract<Item, { kind: 'agent' }>[]; cwd: string }) {
  return (
    <>
      {agents.map((it) => (
        <Line
          key={it.id}
          className="tr-tl-agent"
          state={itemState(it, false)}
          text={firstLine(typeof it.use.input.description === 'string' ? it.use.input.description : 'Sub-agent')}
        />
      ))}
    </>
  );
}
