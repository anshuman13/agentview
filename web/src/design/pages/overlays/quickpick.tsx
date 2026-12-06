import { useRef, useState } from 'react';
import { Button, QuickPick } from '../../../ui';
import { Story } from '../../parts';

const items = [
  { value: 'opus', label: 'Opus', detail: 'Most capable' },
  { value: 'sonnet', label: 'Sonnet', detail: 'Balanced' },
  { value: 'haiku', label: 'Haiku', detail: 'Fastest' },
  { value: 'old', label: 'Retired model', disabled: true },
];

export default function QuickPickDemo() {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('sonnet');
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <Story label="list, current, disabled item">
      <Button ref={trigger} onClick={() => setOpen(true)}>
        Model: {value}
      </Button>
      {open && (
        <QuickPick
          title="Model"
          items={items}
          current={value}
          anchor={trigger.current?.getBoundingClientRect()}
          onPick={(v) => {
            setValue(v);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </Story>
  );
}
