import type { ReactNode } from 'react';
import { Icon } from '../ui/Icon';
import { ListRow, Tooltip } from '../ui';
import type { AgentStatus } from '../../../shared/protocol';

export const STATUS_ICON: Record<AgentStatus, string> = {
  running: 'loading',
  done: 'check',
  failed: 'error',
  stopped: 'debug-stop',
};

export function AgentRow({
  status,
  description,
  meta,
  trailing,
  current,
  onClick,
}: {
  status: AgentStatus;
  description: string;
  meta: string;
  trailing: ReactNode;
  current?: boolean;
  onClick?: () => void;
}) {
  return (
    <ListRow
      size="nav"
      className="ag-item"
      aria-current={current ? 'true' : undefined}
      icon={
        <span className={`ag-mark ${status}`}>
          <Icon name={STATUS_ICON[status]} small spin={status === 'running'} />
        </span>
      }
      label={
        <Tooltip text={description} whenTruncated>
          <span>{description}</span>
        </Tooltip>
      }
      description={
        <Tooltip text={meta} whenTruncated>
          <span>{meta}</span>
        </Tooltip>
      }
      trailing={trailing}
      onClick={onClick}
      tabIndex={0}
    />
  );
}
