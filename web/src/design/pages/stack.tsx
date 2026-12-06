import { Button, ListRow, SectionHeader, Stack } from '../../ui';
import { Story } from '../parts';

const Boxes = () => (
  <>
    <div className="ds-gap-box" />
    <div className="ds-gap-box" />
    <div className="ds-gap-box" />
  </>
);

export default function StackDemo() {
  return (
    <>
      {(['2', '6', '12'] as const).map((gap) => (
        <Story key={gap} label={`gap ${gap}`}>
          <Stack gap={gap} className="ds-fill">
            <Boxes />
          </Stack>
        </Story>
      ))}
      <Story label="align start">
        <Stack gap="8" align="start" className="ds-fill">
          <Button small>Short</Button>
          <Button small>A longer button</Button>
        </Stack>
      </Story>
      <Story label="align center">
        <Stack gap="8" align="center" className="ds-fill">
          <Button small>Short</Button>
          <Button small>A longer button</Button>
        </Stack>
      </Story>
      <Story label="as section, groups">
        <Stack as="section" gap="24" className="ds-fill">
          <div>
            <SectionHeader label="Today" />
            <ListRow size="nav" label="Reply to Kari" description="14:20" />
          </div>
          <div>
            <SectionHeader label="Tomorrow" />
            <ListRow size="nav" label="Book the Bergen trip" description="Tue" />
          </div>
        </Stack>
      </Story>
    </>
  );
}
