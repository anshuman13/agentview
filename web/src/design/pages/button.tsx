import { Button, Inline, MenuItem, SplitButton } from '../../ui';
import { Story } from '../parts';

const noop = () => {
  // The story only shows the component; the event has nothing to do here.
};

export default function ButtonDemo() {
  return (
    <>
      {(['primary', 'secondary', 'ghost'] as const).map((v) => (
        <Story key={v} label={v}>
          <Inline gap="16">
            <Button variant={v}>Commit</Button>
            <Button variant={v} icon="check">
              Commit
            </Button>
          </Inline>
        </Story>
      ))}
      <Story label="small">
        <Inline gap="16">
          <Button variant="primary" small>
            Save
          </Button>
          <Button small>Cancel</Button>
        </Inline>
      </Story>
      <Story label="disabled">
        <Inline gap="16">
          <Button variant="primary" disabled>
            Commit
          </Button>
          <Button disabled>Cancel</Button>
        </Inline>
      </Story>
      <Story label="loading">
        <Button variant="primary" loading>
          Committing
        </Button>
      </Story>
      <Story label="split">
        <div className="ds-list">
          <SplitButton
            label="Commit"
            icon="check"
            onClick={noop}
            menu={(close) => (
              <>
                <MenuItem icon="sparkle" onClick={close}>
                  Write message with Claude
                </MenuItem>
                <MenuItem icon="search" onClick={close}>
                  Review changes with Claude
                </MenuItem>
              </>
            )}
          />
        </div>
      </Story>
      <Story label="focused">
        <div className="ds-focus ds-cases">
          <Button variant="primary">Primary</Button>
          <Button>Secondary</Button>
        </div>
      </Story>
    </>
  );
}
