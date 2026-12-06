import { Select, SettingsRow, Switch } from '../../../ui';
import { Story } from '../../parts';

const noop = () => undefined;

export default function SettingsRowDemo() {
  return (
    <>
      <Story label="group with chevron">
        <div className="ds-list">
          <SettingsRow label="Appearance" value="Dark" onClick={noop} />
          <SettingsRow label="Models" onClick={noop} />
          <SettingsRow label="About" hint="Version, Mac name, design" onClick={noop} />
        </div>
      </Story>
      <Story label="switch">
        <div className="ds-list">
          <SettingsRow label="Show feature use" hint="Counts stay on this Mac">
            <Switch size="sm" aria-label="Show feature use" defaultChecked />
          </SettingsRow>
        </div>
      </Story>
      <Story label="select">
        <div className="ds-list">
          <SettingsRow label="Theme">
            <Select
              bare
              size="sm"
              aria-label="Theme"
              defaultValue="system"
              options={[
                { value: 'system', label: 'System' },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]}
            />
          </SettingsRow>
        </div>
      </Story>
      <Story label="value">
        <div className="ds-list">
          <SettingsRow label="Version" value="1.4.2" />
        </div>
      </Story>
    </>
  );
}
