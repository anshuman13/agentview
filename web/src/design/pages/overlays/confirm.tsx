import { useState } from 'react';
import { Button, Confirm, type ConfirmRequest } from '../../../ui';
import { Story } from '../../parts';

const done = async () => {
  // The story only shows the dialog; confirming has nothing to run.
};
const cases: Record<string, ConfirmRequest> = {
  destructive: { title: 'Delete this list?', detail: 'Its 4 tasks move to Inbox', action: 'Delete', run: done },
  neutral: {
    title: 'Archive this chat?',
    detail: 'It moves to the Bin',
    action: 'Archive',
    icon: 'archive',
    neutral: true,
    run: done,
  },
  'with input': {
    title: 'Rename list',
    detail: 'A short name',
    action: 'Rename',
    icon: 'edit',
    input: { value: 'Groceries', placeholder: 'Name' },
    run: done,
  },
};

export default function ConfirmDemo() {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      {Object.keys(cases).map((k) => (
        <Story key={k} label={k}>
          <Button onClick={() => setOpen(k)}>Open {k}</Button>
        </Story>
      ))}
      {open && <Confirm {...cases[open]} onClose={() => setOpen(null)} />}
    </>
  );
}
