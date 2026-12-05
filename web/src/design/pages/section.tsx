import { useState } from 'react';
import { Button, Row, Section } from '../../ui';
import { Story } from '../parts';

export default function SectionDemo() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Story label="plain"><Section label="Today" /></Story>
      <Story label="count"><Section label="Today" count={4} /></Story>
      <Story label="action"><Section label="Today" action={<Button size="sm" variant="plain">Add</Button>} /></Story>
      <Story label="collapsible open"><Section label="Today" count={2} open onToggle={() => {}} /></Story>
      <Story label="collapsible closed"><Section label="Earlier" count={2} open={false} onToggle={() => {}} /></Story>
      <Story label="collapsible, toggles"><Section label="Today" open={open} onToggle={() => setOpen(!open)} /></Story>
      <Story label="focused"><div className="ds-focus"><Section label="Today" count={2} open onToggle={() => {}} /></div></Story>
      <Story label="sticky header in a scroll container">
        <div className="ds-scroll">
          <Section label="Sticky" count={6} />
          {[1, 2, 3, 4, 5, 6].map((n) => <Row key={n} title={`Row ${n}`} meta="Sample" />)}
        </div>
      </Story>
    </>
  );
}
