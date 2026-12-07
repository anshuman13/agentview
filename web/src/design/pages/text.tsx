import { Text } from '../../ui';
import { Story } from '../parts';

export default function TextDemo() {
  return (
    <>
      {(['body', 'meta', 'caption', 'label', 'reading'] as const).map((role) => (
        <Story key={role} label={role}>
          <Text role={role}>Planning meeting at 10:00</Text>
        </Story>
      ))}
      {(['muted', 'danger', 'ok'] as const).map((tone) => (
        <Story key={tone} label={tone}>
          <Text tone={tone}>{tone === 'danger' ? 'Failed to send' : tone === 'ok' ? 'Sent' : 'Room 4'}</Text>
        </Story>
      ))}
      <Story label="truncate">
        <div className="ds-narrow">
          <Text truncate>Share the outline of the two planning sessions with the team before Friday</Text>
        </div>
      </Story>
      <Story label="span in a row">
        <Text as="span">Autopilot</Text>
        {/* biome-ignore lint/a11y/useValidAriaRole: role is the Text type style prop, not an ARIA role */}
        <Text as="span" role="meta">
          Away
        </Text>
      </Story>
    </>
  );
}
