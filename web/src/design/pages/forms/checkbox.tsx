import { Checkbox, Stack } from '../../../ui';
import { Story } from '../../parts';

export default function CheckboxDemo() {
  return (
    <>
      {(['sm', 'md'] as const).map((size) => (
        <Story key={size} label={size}>
          <Stack gap="6">
            <Checkbox size={size} label="Include done tasks" />
            <Checkbox size={size} label="Include notes" defaultChecked />
          </Stack>
        </Story>
      ))}
      <Story label="with hint">
        <Checkbox label="Send a copy to me" hint="To your work address" defaultChecked />
      </Story>
      <Story label="invalid">
        <Checkbox label="I have read the terms" error="Needed to continue" />
      </Story>
      <Story label="disabled">
        <Stack gap="6">
          <Checkbox label="Off and locked" disabled />
          <Checkbox label="On and locked" defaultChecked disabled />
        </Stack>
      </Story>
    </>
  );
}
