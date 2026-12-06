import { Icon } from '../../../ui/Icon';
import { ListRow, Tooltip } from '../../../ui';
import { alarmCard, type ToolResult, type ToolUse } from './steps';

// An alarm the agent set on the phone: the time, its label and whether the phone took it.
export function AlarmCard({ use, result, running }: { use: ToolUse; result?: ToolResult; running: boolean }) {
  const { time, label, status, tone } = alarmCard(use, result, running);
  return (
    <div className="ui-group tr-act">
      <ListRow size="nav" icon={<Icon name="bell" />} label="Alarm" />
      <div className="tr-alarm-body">
        <div className="tr-alarm-time">{time}</div>
        {label && (
          <Tooltip text={label}>
            <div className="tr-alarm-label">{label}</div>
          </Tooltip>
        )}
        <div className={`tr-alarm-status ${tone}`}>
          {tone === 'pending' && <Icon name="loading" small spin />}
          {status}
        </div>
      </div>
    </div>
  );
}
