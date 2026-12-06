import { Select } from '../../../ui';
import { Story } from '../../parts';

const REPEAT = [
  { value: 'none', label: 'Never' },
  { value: 'day', label: 'Every day' },
  { value: 'week', label: 'Every week' },
  { value: 'month', label: 'Every month' },
];

export default function SelectDemo() {
  return (
    <>
      {(['sm', 'md', 'lg'] as const).map((size) => (
        <Story key={size} label={size}>
          <div className="ds-field-w">
            <Select size={size} label="Repeat" options={REPEAT} defaultValue="week" />
          </div>
        </Story>
      ))}
      <Story label="with hint">
        <div className="ds-field-w">
          <Select
            label="Calendar"
            hint="New meetings go here"
            options={[
              { value: 'w', label: 'Work' },
              { value: 'p', label: 'Personal' },
            ]}
          />
        </div>
      </Story>
      <Story label="invalid">
        <div className="ds-field-w">
          <Select label="Repeat" error="Pick how often" options={[{ value: '', label: 'Choose' }, ...REPEAT]} />
        </div>
      </Story>
      <Story label="disabled">
        <div className="ds-field-w">
          <Select label="Repeat" options={REPEAT} disabled />
        </div>
      </Story>
    </>
  );
}
