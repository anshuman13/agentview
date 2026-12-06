import { IconButton } from './Button';
import { Icon } from './Icon';
import { Tooltip } from './overlays/Tooltip';
import { cx } from './util';

// A 22px removable token: optional 16px icon, a label cut at the end with the full text in a Tooltip, and a 20px
// close button. `keepFocus` leaves focus where it is (tokens inside a text field).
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
