import { Heading } from '../../ui';
import { Story } from '../parts';

export default function HeadingDemo() {
  return (
    <>
      <Story label="level 1, large-title">
        <Heading level={1}>Today</Heading>
      </Story>
      <Story label="level 2, title">
        <Heading>Planning meeting</Heading>
      </Story>
      <Story label="level 3, headline">
        <Heading level={3}>Agenda</Heading>
      </Story>
      <Story label="level 4, section">
        <Heading level={4}>Tomorrow</Heading>
      </Story>
      <Story label="level 3 with title look">
        {/* biome-ignore lint/a11y/useValidAriaRole: role is the Heading look prop, not an ARIA role */}
        <Heading level={3} role="title">
          Settings
        </Heading>
      </Story>
      <Story label="truncate">
        <div className="ds-narrow">
          <Heading truncate>A very long meeting title that does not fit</Heading>
        </div>
      </Story>
    </>
  );
}
