import { useEffect, useRef, useState, type ComponentPropsWithRef, type MouseEventHandler, type ReactNode } from 'react';
import { Icon } from './Icon';
import { Menu } from './Menu';
import { Tooltip } from './Tooltip';
import { toast } from './Toast';
import { copyText, cx } from './util';

type Native = Omit<ComponentPropsWithRef<'button'>, 'children'>;

// The design language's text button: primary (filled accent, one per view), secondary (filled neutral) or ghost
// (text only), or danger (neutral fill, error text); 26px, or 22px small. loading spins the icon and disables the
// button. href renders a link with the same look.
export function DlButton({ variant = 'secondary', small, icon, loading, className, type = 'button', disabled, href, target, children, ...rest }: Native & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  small?: boolean;
  icon?: string;
  loading?: boolean;
  href?: string;
  target?: string;
  children?: ReactNode;
}) {
  if (href) {
    return (
      <a className={cx('bt', `bt-${variant}`, small && 'bt-sm', className)} href={href} target={target} rel={target ? 'noreferrer' : undefined} aria-label={rest['aria-label']} onClick={rest.onClick as unknown as MouseEventHandler<HTMLAnchorElement>}>
        {icon && <Icon name={icon} small />}
        {children != null && <span className="bt-label">{children}</span>}
      </a>
    );
  }
  return (
    <button type={type} className={cx('bt', `bt-${variant}`, small && 'bt-sm', className)} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {(icon || loading) && <Icon name={loading ? 'loading' : icon!} spin={loading} small />}
      {children != null && <span className="bt-label">{children}</span>}
    </button>
  );
}

// A 16px codicon button: 20px in rows, 22px in toolbars. The label is its accessible name and always its tooltip.
export function DlIconButton({ icon, label, toolbar, on, spin, href, className, type = 'button', ...rest }: Native & {
  icon: string;
  label: string;
  toolbar?: boolean;
  on?: boolean;
  spin?: boolean;
  href?: string;
}) {
  if (href) return <Tooltip text={label} describe={false}><a className={cx('ib', toolbar && 'ib-toolbar', className)} href={href} target="_blank" rel="noreferrer" aria-label={label}><Icon name={icon} spin={spin} /></a></Tooltip>;
  return (
    <Tooltip text={label} describe={false}>
      <button type={type} aria-label={label} aria-pressed={on} className={cx('ib', toolbar && 'ib-toolbar', on && 'on', className)} {...rest}>
        <Icon name={icon} spin={spin} />
      </button>
    </Tooltip>
  );
}

export const COPIED_MS = 1200;

// A DlIconButton that copies `text` and then shows a check labelled "Copied" for COPIED_MS, announced to screen
// readers; no toast unless the copy fails.
export function CopyButton({ text, label = 'Copy', ...rest }: Omit<Native, 'onClick'> & { text: string | (() => string); label?: string; toolbar?: boolean }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () => copyText(typeof text === 'function' ? text() : text).then(() => {
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
  }, () => toast('Copy failed'));
  return (
    <>
      <DlIconButton {...rest} icon={copied ? 'check' : 'copy'} label={copied ? 'Copied' : label} onClick={() => void copy()} />
      <span className="sr-only" role="status">{copied ? 'Copied' : ''}</span>
    </>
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
