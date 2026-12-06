import { Inline, Loading, Spinner, Text } from '../../ui';
import { Story } from '../parts';

export default function SpinnerDemo() {
  return (
    <>
      <Story label="md">
        <Spinner label="Loading" />
      </Story>
      <Story label="sm">
        <Inline gap="6">
          <Spinner size="sm" />
          <Text role="meta" tone="muted">
            Checking…
          </Text>
        </Inline>
      </Story>
      <Story label="Loading">
        <Loading text="Loading tasks…" />
      </Story>
    </>
  );
}
