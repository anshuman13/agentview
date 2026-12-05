import { useState } from 'react';
import { Button, Row, Section, Sheet } from '../../ui';
import { Story } from '../parts';

function SheetStory() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open sheet</Button>
      {open && (
        <Sheet label="Sample sheet" onClose={() => setOpen(false)}>
          <Section label="Sample" />
          <div className="as-group">
            <Row plain title="First row" meta="Sample" />
            <Row plain title="Second row" meta="Sample" />
            <Row plain title="Third row" meta="Sample" />
          </div>
        </Sheet>
      )}
    </>
  );
}

export default function SheetDemo() {
  return <Story label="trigger, closes on Escape, Back or backdrop"><SheetStory /></Story>;
}
