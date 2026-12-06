import { Meter, Stack } from '../../../ui';
import { Story } from '../../parts';

export default function MeterDemo() {
  return (
    <>
      <Story label="ok">
        <div className="ds-field-w">
          <Meter label="5-hour" value={34} meta="Resets 22:10" />
        </div>
      </Story>
      <Story label="near the limit">
        <div className="ds-field-w">
          <Meter label="Weekly" value={92} meta="Resets Thu 09:00" />
        </div>
      </Story>
      <Story label="at the limit">
        <div className="ds-field-w">
          <Meter label="Weekly" value={100} meta="Resets Thu 09:00" />
        </div>
      </Story>
      <Story label="amount and pace mark">
        <div className="ds-field-w">
          <Meter label="Monthly budget" value={6200} limit={8000} amount="6 200 of 8 000 kr" mark={5300} />
        </div>
      </Story>
      <Story label="one account">
        <div className="ds-field-w">
          <Stack gap="12">
            <Meter label="5-hour" value={12} meta="Resets 18:40" />
            <Meter label="Weekly" value={71} meta="Resets Thu 09:00" />
          </Stack>
        </div>
      </Story>
    </>
  );
}
