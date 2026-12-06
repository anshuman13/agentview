import type { ReactNode } from 'react';
import { IconButton } from './Button';
import { Icon } from './Icon';
import { Tooltip } from './overlays/Tooltip';
import { cx } from './util';

const ICON = { info: 'info', warn: 'warning', err: 'error' } as const;

// One line at the top of a pane body: a 16px icon, the text cut at the end, at most one action and an optional close.
export function Banner({
  look = 'info',
  icon,
  children,
  action,
  onClose,
  closeLabel = 'Close',
  className,
}: {
  look?: 'info' | 'warn' | 'err';
  icon?: string;
  children: ReactNode;
  action?: ReactNode;
  onClose?: () => void;
  closeLabel?: string;
  className?: string;
}) {
  const text = <span className="bn-text">{children}</span>;
  return (
    <div className={cx('bn', `bn-${look}`, className)} role={look === 'err' ? 'alert' : 'status'}>
      <Icon name={icon ?? ICON[look]} />
      {typeof children === 'string' ? (
        <Tooltip text={children} whenTruncated>
          {text}
        </Tooltip>
      ) : (
        text
      )}
      {action}
      {onClose && <IconButton icon="close" label={closeLabel} onClick={onClose} />}
    </div>
  );
}
