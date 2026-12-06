import { Button, IconButton, FilterChip, Heading, Inline } from '../../ui';
import { Story } from '../parts';

export default function InlineDemo() {
  return (
    <>
      <Story label="gap 4">
        <Inline gap="8">
          <Button small>Cancel</Button>
          <Button small variant="primary">
            Save
          </Button>
        </Inline>
      </Story>
      <Story label="gap 8">
        <Inline gap="16">
          <Button small>Cancel</Button>
          <Button small variant="primary">
            Save
          </Button>
        </Inline>
      </Story>
      <Story label="wrap">
        <Inline gap="8" wrap className="ds-narrow">
          {['Today', 'Week', 'Month', 'All', 'Done'].map((c, i) => (
            <FilterChip key={c} on={i === 0}>
              {c}
            </FilterChip>
          ))}
        </Inline>
      </Story>
      <Story label="between">
        <Inline justify="between" className="ds-fill">
          <Heading>Tasks</Heading>
          <Button small icon="add">
            New
          </Button>
        </Inline>
      </Story>
      <Story label="end">
        <Inline justify="end" className="ds-fill">
          <Button small>Cancel</Button>
          <Button small variant="primary">
            Save
          </Button>
        </Inline>
      </Story>
      <Story label="start with a leading icon">
        <Inline gap="4">
          <IconButton icon="arrow-left" label="Back" />
          <Heading>Snooze</Heading>
        </Inline>
      </Story>
    </>
  );
}
