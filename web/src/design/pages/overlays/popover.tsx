import { Button, Checkbox, Popover, Stack, Text } from '../../../ui';
import { Story } from '../../parts';

const body = (
  <Stack gap="6">
    {/* biome-ignore lint/a11y/useValidAriaRole: role is the Text type style prop, not an ARIA role */}
    <Text role="label">Show</Text>
    <Checkbox label="Done tasks" defaultChecked />
    <Checkbox label="Snoozed tasks" />
  </Stack>
);

export default function PopoverDemo() {
  return (
    <>
      {(['bottom-start', 'bottom-end', 'top-start'] as const).map((placement) => (
        <Story key={placement} label={placement}>
          <Popover
            label="Filters"
            placement={placement}
            width={240}
            trigger={(t) => (
              <Button {...t} icon="filter">
                Filters
              </Button>
            )}
          >
            {body}
          </Popover>
        </Story>
      ))}
      <Story label="open (static)">
        <Popover label="Filters" inline width={240}>
          {body}
        </Popover>
      </Story>
    </>
  );
}
