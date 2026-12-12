import { useEffect, useRef, useState, type ComponentPropsWithRef, type MouseEventHandler, type ReactNode } from 'react';
import { Icon, iconHtml } from './Icon';
import { Menu } from './overlays/Menu';
import { Tooltip } from './overlays/Tooltip';
import { toast } from './overlays/Toast';
import { copyText, cx } from './util';

type Native = Omit<ComponentPropsWithRef<'button'>, 'children'>;

// The design language's text button: primary (filled accent, one per view), secondary (filled neutral) or ghost
// (text only), or danger (neutral fill, error text); 26px, or 22px small. loading spins the icon and disables the
// button. href renders a link with the same look.
export function Button({
  variant = 'secondary',
  small,
  icon,
  loading,
  className,
  type = 'button',
  disabled,
  href,
  target,
  children,
  ...rest
}: Native & {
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
      <a
        className={cx('bt', `bt-${variant}`, small && 'bt-sm', className)}
        href={href}
        target={target}
        rel={target ? 'noreferrer' : undefined}
        aria-label={rest['aria-label']}
        onClick={rest.onClick as unknown as MouseEventHandler<HTMLAnchorElement>}
      >
        {icon && <Icon name={icon} small />}
        {children != null && <span className="bt-label">{children}</span>}
      </a>
    );
  }
  return (
    <button
      type={type}
      className={cx('bt', `bt-${variant}`, small && 'bt-sm', className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {(icon || loading) && <Icon name={loading ? 'loading' : icon!} spin={loading} small />}
      {children != null && <span className="bt-label">{children}</span>}
    </button>
  );
}

// A 16px codicon button: 20px in rows, 22px in toolbars. The label is its accessible name and its tooltip; a title
// that says more replaces the tooltip text and describes the button.
export function IconButton({
  icon,
  label,
  toolbar,
  on,
  spin,
  href,
  className,
  type = 'button',
  title,
  ...rest
}: Native & {
  icon: string;
  label: string;
  toolbar?: boolean;
  on?: boolean;
  spin?: boolean;
  href?: string;
}) {
  const tip = title ?? label;
  if (href)
    return (
      <Tooltip text={tip} describe={tip !== label}>
        <a
          className={cx('ib', toolbar && 'ib-toolbar', className)}
          href={href}
          target="_blank"
          rel="noreferrer"
          aria-label={label}
        >
          <Icon name={icon} spin={spin} />
        </a>
      </Tooltip>
    );
  return (
    <Tooltip text={tip} describe={tip !== label}>
      <button
        type={type}
        aria-label={label}
        aria-pressed={on}
        className={cx('ib', toolbar && 'ib-toolbar', on && 'on', className)}
        {...rest}
      >
        <Icon name={icon} spin={spin} />
      </button>
    </Tooltip>
  );
}

export const COPIED_MS = 1200;

// A IconButton that copies `text` and then shows a check labelled "Copied" for COPIED_MS, announced to screen
// readers; no toast unless the copy fails.
export function CopyButton({
  text,
  label = 'Copy',
  ...rest
}: Omit<Native, 'onClick'> & { text: string | (() => string); label?: string; toolbar?: boolean }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () =>
    copyText(typeof text === 'function' ? text() : text).then(
      () => {
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), COPIED_MS);
      },
      () => toast('Copy failed'),
    );
  return (
    <>
      <IconButton
        {...rest}
        icon={copied ? 'check' : 'copy'}
        label={copied ? 'Copied' : label}
        onClick={() => void copy()}
      />
      <span className="sr-only" role="status">
        {copied ? 'Copied' : ''}
      </span>
    </>
  );
}

const flashing = new WeakMap<HTMLElement, { label: string; timer: ReturnType<typeof setTimeout> }>();

// CopyButton's check for a copy button built in rendered markdown: the icon turns to a check labelled Copied for
// COPIED_MS, then back.
export function flashCopied(btn: HTMLElement) {
  const was = flashing.get(btn);
  const label = was?.label ?? btn.getAttribute('aria-label') ?? 'Copy';
  clearTimeout(was?.timer);
  const show = (icon: string, text: string) => {
    btn.innerHTML = iconHtml(icon);
    btn.setAttribute('aria-label', text);
    btn.title = text;
  };
  show('check', 'Copied');
  flashing.set(btn, {
    label,
    timer: setTimeout(() => {
      show('copy', label);
      flashing.delete(btn);
    }, COPIED_MS),
  });
}

// A primary Button with a chevron that opens a Menu of more actions; menu holds MenuItems and gets close().
export function SplitButton({
  label,
  icon,
  disabled,
  loading,
  title,
  onClick,
  menuLabel = 'More actions',
  menu,
  className,
}: {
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
      <Tooltip text={title}>
        <Button variant="primary" icon={icon} disabled={disabled} loading={loading} onClick={onClick}>
          {label}
        </Button>
      </Tooltip>
      <button
        ref={more}
        type="button"
        className="bt bt-primary bt-split-more"
        aria-label={menuLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={loading}
        onClick={() => setOpen(!open)}
      >
        <Icon name="chevron-down" small />
      </button>
      {open && (
        <Menu trigger={more} anchor={box} onClose={close}>
          {menu(close)}
        </Menu>
      )}
    </div>
  );
}

// A button with no chrome of its own: text, a row title or a tile that is clickable. It resets the native look and
// keeps the focus ring; the feature lays it out. link gives it the link colour and an underline on hover.
export function Pressable({
  link,
  className,
  type = 'button',
  children,
  ...rest
}: ComponentPropsWithRef<'button'> & { link?: boolean }) {
  return (
    <button type={type} className={cx('ui-pressable', link && 'ui-pressable-link', className)} {...rest}>
      {children}
    </button>
  );
}

export function ShowToggle({ open, count, onClick }: { open?: boolean; count?: number; onClick: () => void }) {
  return (
    <Button variant="ghost" small className="show-toggle" onClick={onClick}>
      {open ? 'Show less' : count ? `Show more (${count})` : 'Show more'}
    </Button>
  );
}

export function ShowAll({
  count,
  open,
  className,
  onClick,
}: {
  count: number;
  open?: boolean;
  className?: string;
  onClick: () => void;
}) {
  return (
    <Button variant="ghost" small className={className} onClick={onClick}>
      {open ? 'Show less' : `Show all ${count}`}
    </Button>
  );
}

// Rows a long list shows before a "Show N more of M" row; thousands of rows make every layout pass slow.
export const ROW_CAP = 500;

export function ShowMore({ more, onClick }: { more: number; onClick: () => void }) {
  if (more <= 0) return null;
  return (
    <Button variant="ghost" small onClick={onClick}>
      Show {Math.min(more, ROW_CAP)} more of {more}
    </Button>
  );
}
