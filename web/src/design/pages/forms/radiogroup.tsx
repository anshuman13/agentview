import { RadioGroup } from '../../../ui';
import { Story } from '../../parts';

const RANGE = [
  { value: 'day', label: 'Today' },
  { value: 'week', label: 'This week', hint: 'Monday to Sunday' },
  { value: 'all', label: 'All' },
];

export default function RadioGroupDemo() {
  return (
    <>
      {(['sm', 'md'] as const).map((size) => (
        <Story key={size} label={size}>
          <RadioGroup size={size} name={`range-${size}`} label="Show" options={RANGE} defaultValue="week" />
        </Story>
      ))}
      <Story label="inline">
        <RadioGroup
          inline
          name="theme"
          label="Theme"
          options={[
            { value: 'auto', label: 'Auto' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
          defaultValue="auto"
        />
      </Story>
      <Story label="invalid">
        <RadioGroup
          name="when"
          label="When"
          error="Pick a time"
          options={[
            { value: 'now', label: 'Now' },
            { value: 'later', label: 'Later' },
          ]}
        />
      </Story>
      <Story label="disabled">
        <RadioGroup
          name="locked"
          label="Account"
          disabled
          options={[
            { value: 'w', label: 'Work' },
            { value: 'p', label: 'Personal' },
          ]}
          defaultValue="p"
        />
      </Story>
    </>
  );
}
