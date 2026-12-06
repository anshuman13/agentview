import { Button, FormRow, Switch } from '../../ui';
import { Story } from '../parts';

export default function FormRowDemo() {
  return (
    <>
      <Story label="switch">
        <div className="ds-list">
          <FormRow label="Feature analytics">
            <Switch size="sm" aria-label="Feature analytics" defaultChecked />
          </FormRow>
        </div>
      </Story>
      <Story label="value">
        <div className="ds-list">
          <FormRow label="App version" value="1.4.2" />
        </div>
      </Story>
      <Story label="hint">
        <div className="ds-list">
          <FormRow label="Design" hint="Primitives and states">
            <Button small>Open</Button>
          </FormRow>
        </div>
      </Story>
    </>
  );
}
