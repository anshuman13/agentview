import { IconButton } from './Button';
import { Icon } from './Icon';
import { Tooltip } from './overlays/Tooltip';
import { cx } from './util';

export function Token({
  label,
  icon,
  title,
  onRemove,
  removeLabel,
  keepFocus,
  code,
  className,
}: {
  label: string;
  icon?: string;
  title?: string;
  onRemove?: () => void;
  removeLabel?: string;
  keepFocus?: boolean;
  code?: boolean;
  className?: string;
}) {
  const full = title ?? label;
  return (
    <span className={cx('tok', className)}>
      {icon && <Icon name={icon} />}
      <Tooltip text={full} whenTruncated={full === label}>
        <span className={cx('tok-label', code && 'code')}>{label}</span>
      </Tooltip>
      {onRemove && (
        <IconButton
          icon="close"
          label={removeLabel ?? `Remove ${label}`}
          onClick={onRemove}
          tabIndex={keepFocus ? -1 : undefined}
          onMouseDown={keepFocus ? (e) => e.preventDefault() : undefined}
        />
      )}
    </span>
  );
}
