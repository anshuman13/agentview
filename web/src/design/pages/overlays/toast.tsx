import { Button, Inline, Toast, toast } from '../../../ui';
import { Story } from '../../parts';

export default function ToastDemo() {
  return (
    <>
      <Story label="live">
        <Inline gap="8" wrap>
          <Button onClick={() => toast('Task done', { undo: () => toast('Task reopened') })}>Done with Undo</Button>
          <Button onClick={() => toast('Copied', { tone: 'ok' })}>Copied</Button>
          <Button onClick={() => toast('Not saved: offline', { tone: 'err' })}>Error</Button>
        </Inline>
      </Story>
      <Story label="with Undo">
        <Toast inline text="Task done" action="Undo" />
      </Story>
      <Story label="ok">
        <Toast inline text="Copied" tone="ok" />
      </Story>
      <Story label="err">
        <Toast inline text="Not saved: offline" tone="err" />
      </Story>
    </>
  );
}
