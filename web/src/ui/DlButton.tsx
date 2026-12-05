import { useRef, useState, type ComponentPropsWithRef, type ReactNode } from 'react';
import { Icon } from './Icon';
import { Menu } from './Menu';
import { Tooltip } from './Tooltip';
import { cx } from './util';

type Native = Omit<ComponentPropsWithRef<'button'>, 'children'>;

// The design language's text button: primary (filled accent, one per view), secondary (filled neutral) or ghost
// (text only); 26px, or 22px small. loading spins the icon and disables the button.
export function DlButton({ variant = 'secondary', small, icon, loading, className, type = 'button', disabled, children, ...rest }: Native & {
  variant?: 'primary' | 'secondary' | 'ghost';
  small?: boolean;
  icon?: string;
  loading?: boolean;
  children?: ReactNode;
}) {
  return (
    <button type={type} className={cx('bt', `bt-${variant}`, small && 'bt-sm', className)} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {(icon || loading) && <Icon name={loading ? 'loading' : icon!} spin={loading} small />}
      {children != null && <span className="bt-label">{children}</span>}
    </button>
  );
}

// A 16px codicon button: 20px in rows, 22px in toolbars. The label is its accessible name and always its tooltip.
export function DlIconButton({ icon, label, toolbar, on, spin, className, type = 'button', ...rest }: Native & {
  icon: string;
  label: string;
  toolbar?: boolean;
  on?: boolean;
  spin?: boolean;
}) {
  return (
    <Tooltip text={label} describe={false}>
      <button type={type} aria-label={label} aria-pressed={on} className={cx('ib', toolbar && 'ib-toolbar', on && 'on', className)} {...rest}>
        <Icon name={icon} spin={spin} />
      </button>
    </Tooltip>
  );
}

// A primary DlButton with a chevron that opens a Menu of more actions; menu holds MenuItems and gets close().
export function SplitButton({ label, icon, disabled, loading, title, onClick, menuLabel = 'More actions', menu, className }: {
  label: ReactNode;
  icon?: string;
  disabled?: boolean;
  loading?: boolean;
  title?: string;
  onClick: () => void;
  menuLabel?: string;
  menu: (close: () => void) => ReactNode;
  className?: string;
}) {
  const more = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <div ref={box} className={cx('bt-split', className)}>
      <Tooltip text={title}><DlButton variant="primary" icon={icon} disabled={disabled} loading={loading} onClick={onClick}>{label}</DlButton></Tooltip>
      <button ref={more} type="button" className="bt bt-primary bt-split-more" aria-label={menuLabel} aria-haspopup="menu" aria-expanded={open} disabled={loading} onClick={() => setOpen(!open)}>
        <Icon name="chevron-down" small />
      </button>
      {open && <Menu trigger={more} anchor={box} look="dl" onClose={close}>{menu(close)}</Menu>}
    </div>
  );
}
