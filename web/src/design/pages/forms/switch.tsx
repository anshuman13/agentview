import { Stack, Switch } from '../../../ui';
import { Story } from '../../parts';

export default function SwitchDemo() {
  return (
    <>
      {(['sm', 'md'] as const).map((size) => (
        <Story key={size} label={size}>
          <Stack gap="6" className="ds-field-w">
            <Switch size={size} label="Autopilot" defaultChecked />
            <Switch size={size} label="Quiet hours" />
          </Stack>
        </Story>
      ))}
      <Story label="with hint">
        <div className="ds-field-w">
          <Switch label="Morning brief" hint="At 07:30 on weekdays" defaultChecked />
        </div>
      </Story>
      <Story label="disabled">
        <Stack gap="6" className="ds-field-w">
          <Switch label="Sync" disabled />
          <Switch label="Backups" defaultChecked disabled />
        </Stack>
      </Story>
    </>
  );
}
