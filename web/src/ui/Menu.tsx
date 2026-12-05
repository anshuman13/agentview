import { Children, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ComponentPropsWithoutRef, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';
import { IconButton } from './Button';
import { cx } from './util';
import { leaveCopy } from './sheetLeave';
export { letterItem, typeAhead } from './a11y';
import { isTypeKey, letterItem, typeAhead, useDismiss, useRovingFocus, useTypeahead } from './a11y';

const FOCUSABLE = 'button:not(:disabled), a[href], select:not(:disabled)';
export const PHONE ='(max-width: 480px)';

const subscribePhone = (cb: () => void) => {
  const mq = matchMedia(PHONE);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};
const usePhone = () => useSyncExternalStore(subscribePhone, () => matchMedia(PHONE).matches, () => false);

const menuClass = (phone: boolean, className?: string) => cx('ui-menu', phone && 'sheet', className);

export function Menu({ trigger, onClose, className, children }: {
  trigger: RefObject<HTMLElement | null>;
  onClose: () => void;
  className?: string;
  children?: ReactNode;
}) {
  const phone = usePhone();
  const box = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => () => { if (backdrop.current) leaveCopy([backdrop.current, box.current]); }, []);
  const typed = useTypeahead();
  useDismiss({ box, trigger, onClose, backdrop: 'ui-menu-backdrop' });
  useEffect(() => { box.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus(); }, []);
  const rove = useRovingFocus(box, FOCUSABLE);
  const type = (e: KeyboardEvent) => {
    const items = [...(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    if (!items.length) return;
    e.preventDefault();
    const hit = letterItem(items.map(i => i.dataset.key), e.key);
    if (hit >= 0) return items[hit].click();
    const next = typeAhead(items.map(i => i.textContent ?? ''), items.indexOf(document.activeElement as HTMLElement), typed.push(e.key, e.timeStamp));
    if (next >= 0) items[next].focus();
  };
  const move = (e: KeyboardEvent) => {
    // Fields inside a menu keep their own keys.
    if (['SELECT', 'INPUT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName)) return;
    if (isTypeKey({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, isComposing: e.nativeEvent.isComposing })) return type(e);
    rove(e);
  };
  // An item that closes the menu leaves focus on its opener, so a sheet or dialog it opens returns focus there.
  const pick = (e: ReactMouseEvent) => {
    const item = (e.target as Element).closest<HTMLElement>('[role=menuitem]');
    if (!item) return;
    trigger.current?.focus();
    setTimeout(() => { if (item.isConnected) item.focus(); });
  };
  if (Children.toArray(children).length === 0) return null;
  const menu = (
    <div ref={box} role="menu" className={menuClass(phone, className)} onKeyDown={move} onClickCapture={pick}>
      {children}
    </div>
  );
  if (!phone) return menu;
  return createPortal(<><div ref={backdrop} className="ui-menu-backdrop" />{menu}</>, document.body);
}

type Item = {
  icon?: string;
  spin?: boolean;
  danger?: boolean;
  href?: string;
  shortcut?: string;
  children?: ReactNode;
};

export function MenuItem({ icon, spin, danger, href, shortcut, className, children, ...rest }: Item & Omit<ComponentPropsWithoutRef<'button'>, 'children'>) {
  const content = (
    <>
      {icon && <Icon name={icon} small spin={spin} />}
      {children}
      {shortcut && <kbd className="ui-menu-key">{shortcut}</kbd>}
    </>
  );
  const cls = cx('ui-menu-item', danger && 'danger', className);
  if (href) return <a role="menuitem" className={cls} href={href} target="_blank" rel="noreferrer" onClick={rest.onClick as never}>{content}</a>;
  return <button type="button" role="menuitem" className={cls} data-key={shortcut} {...rest}>{content}</button>;
}

export const MenuSeparator = () => <div role="separator" className="ui-menu-sep" />;

// The small "More" icon button that toggles a Menu of children under it. button lets the caller keep the ref to refocus it.
export function MoreMenu({ open, setOpen, icon = 'kebab-horizontal', className, button, children }: {
  open: boolean;
  setOpen: (open: boolean) => void;
  icon?: string;
  className?: string;
  button?: RefObject<HTMLButtonElement | null>;
  children?: ReactNode;
}) {
  const own = useRef<HTMLButtonElement>(null);
  const ref = button ?? own;
  return (
    <span className={className}>
      <IconButton ref={ref} size="sm" icon={icon} label="More" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} />
      {open && <Menu trigger={ref} onClose={() => setOpen(false)}>{children}</Menu>}
    </span>
  );
}
