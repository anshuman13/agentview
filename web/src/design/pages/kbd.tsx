import { Button, Inline, Kbd } from '../../ui';
import { Story } from '../parts';

export default function KbdDemo() {
  const noop = () => undefined;
  return (
    <>
      <Story label="in text">
        <p>
          Close <Kbd>Esc</Kbd> · Change type <Kbd>← →</Kbd> · Open <Kbd>↵</Kbd>
        </p>
      </Story>
      <Story label="in a button">
        <Inline gap="4">
          <Button small variant="primary" onClick={noop}>
            Allow <Kbd>Y</Kbd>
          </Button>
          <Button small onClick={noop}>
            Deny <Kbd>N</Kbd>
          </Button>
        </Inline>
      </Story>
      <Story label="in a list">
        <div className="ds-list ds-narrow">
          <Inline gap="12">
            <span>Go to File</span>
            <Kbd>⌘P</Kbd>
          </Inline>
        </div>
      </Story>
    </>
  );
}
