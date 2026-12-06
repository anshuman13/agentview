import { Inline, Progress, Stack, Text } from '../../ui';
import { Story } from '../parts';

export default function ProgressDemo() {
  return (
    <>
      <Story label="determinate">
        <Stack gap="4">
          <Progress label="Upload" value={3} max={4} />
          <Text role="caption" tone="muted">
            3 of 4
          </Text>
        </Stack>
      </Story>
      <Story label="sm">
        <Progress label="Upload" value={40} size="sm" />
      </Story>
      <Story label="ok">
        <Progress label="Done today" value={5} max={5} tone="ok" />
      </Story>
      <Story label="neutral">
        <Progress label="Disk" value={62} tone="neutral" />
      </Story>
      <Story label="indeterminate">
        <Inline gap="8">
          <Progress label="Syncing" />
        </Inline>
      </Story>
    </>
  );
}
