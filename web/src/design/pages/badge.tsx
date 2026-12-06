import { Badge, StateCount, StateIcon } from '../../ui';
import { Story } from '../parts';

export default function BadgeDemo() {
  return (
    <>
      {(['waiting', 'sent', 'skipped', 'failed', 'done', 'late', 'new'] as const).map((status) => (
        <Story key={status} label={status}>
          <Badge status={status} />
        </Story>
      ))}
      <Story label="needs you">
        <Badge status="waiting" label="Needs you" />
      </Story>
      <Story label="count">
        <Badge status="failed" count={2} />
      </Story>
      <Story label="digits, neutral">
        <span className="badge">3</span>
      </Story>
      <Story label="digits, quiet">
        <span className="badge quiet">3</span>
      </Story>
      <Story label="running with dot">
        <Badge status="running" />
      </Story>
      <Story label="live">
        <Badge status="running" label="Live" />
      </Story>
      {(['running', 'needs', 'done', 'failed', null] as const).map((s) => (
        <Story key={String(s)} label={`state icon: ${s ?? 'idle'}`}>
          <StateIcon state={s} />
        </Story>
      ))}
      <Story label="state count">
        <StateCount n={3} label="3 working or waiting" />
      </Story>
    </>
  );
}
