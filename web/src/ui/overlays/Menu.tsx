import {
  Children,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Icon } from '../Icon';
import { IconButton } from '../Button';
import { cx } from '../util';
export { letterItem, typeAhead } from '../a11y';
import {
  isTypeKey,
  lastInputWasKeyboard,
  letterItem,
  placeMenu,
  typeAhead,
  useDismiss,
  useRovingFocus,
  useTypeahead,
} from '../a11y';

const FOCUSABLE = 'button:not(:disabled), a[href], select:not(:disabled)';

// A menu in the top layer, placed from the trigger (below and left aligned, flipped
// when it does not fit; from `anchor` when given), fading in from the trigger's corner, and focusing its first item only when opened by keyboard.
export function Menu({
  trigger,
  anchor,
  onClose,
  className,
  children,
}: {
  trigger: RefObject<HTMLElement | null>;
  anchor?: RefObject<HTMLElement | null>;
  onClose: () => void;
  className?: string;
  children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const typed = useTypeahead();
  const [keyboard] = useState(() => lastInputWasKeyboard());
  useDismiss({ box, trigger, onClose });
  useLayoutEffect(() => {
    const el = box.current;
    const at = anchor?.current ?? trigger.current;
    if (!el || !at) return;
    el.showPopover?.();
    const rect = at.getBoundingClientRect();
    if (anchor) el.style.minWidth = `${rect.width}px`;
    const p = placeMenu(rect, el.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight });
    el.style.left = `${p.left}px`;
    el.style.top = `${p.top}px`;
    el.style.setProperty('--menu-origin', p.origin);
  }, []);
  useEffect(() => {
    (keyboard ? box.current?.querySelector<HTMLElement>(FOCUSABLE) : box.current)?.focus({ preventScroll: true });
  }, []);
  const rove = useRovingFocus(box, FOCUSABLE);
  const type = (e: KeyboardEvent) => {
    const items = [...(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    if (!items.length) return;
    e.preventDefault();
    const hit = letterItem(
      items.map((i) => i.dataset.key),
      e.key,
    );
    if (hit >= 0) return items[hit].click();
    const next = typeAhead(
      items.map((i) => i.textContent ?? ''),
      items.indexOf(document.activeElement as HTMLElement),
      typed.push(e.key, e.timeStamp),
    );
    if (next >= 0) items[next].focus();
  };
  const move = (e: KeyboardEvent) => {
    // Fields inside a menu keep their own keys.
    if (['SELECT', 'INPUT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName)) return;
    if (
      isTypeKey({
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        isComposing: e.nativeEvent.isComposing,
      })
    )
      return type(e);
    rove(e);
  };
  // An item that closes the menu leaves focus on its opener, so a sheet or dialog it opens returns focus there.
  const pick = (e: ReactMouseEvent) => {
    const item = (e.target as Element).closest<HTMLElement>('[role=menuitem]');
    if (!item) return;
    trigger.current?.focus();
    setTimeout(() => {
      if (item.isConnected) item.focus();
    });
  };
  if (Children.toArray(children).length === 0) return null;
  return (
    <div
      ref={box}
      role="menu"
      tabIndex={-1}
      popover="manual"
      className={cx('ui-menu', keyboard && 'kbd', className)}
      onKeyDown={move}
      onClickCapture={pick}
    >
      {children}
    </div>
  );
}

type Item = {
  icon?: string;
  spin?: boolean;
  danger?: boolean;
  href?: string;
  shortcut?: string;
  children?: ReactNode;
};

export function MenuItem({
  icon,
  spin,
  danger,
  href,
  shortcut,
  className,
  children,
  ...rest
}: Item & Omit<ComponentPropsWithoutRef<'button'>, 'children'>) {
  const content = (
    <>
      {icon && <Icon name={icon} small spin={spin} />}
      {children}
      {shortcut && <kbd className="ui-menu-key">{shortcut}</kbd>}
    </>
  );
  const cls = cx('ui-menu-item', danger && 'danger', className);
  if (href)
    return (
      <a role="menuitem" className={cls} href={href} target="_blank" rel="noreferrer" onClick={rest.onClick as never}>
        {content}
      </a>
    );
  return (
    <button type="button" role="menuitem" className={cls} data-key={shortcut} {...rest}>
      {content}
    </button>
  );
}

export const MenuSeparator = () => <div role="separator" className="ui-menu-sep" />;

// The small "More" icon button that toggles a Menu of children under it. button lets the caller keep the ref to refocus it.
export function MoreMenu({
  open,
  setOpen,
  icon = 'kebab-horizontal',
  className,
  button,
  children,
}: {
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
      <IconButton
        ref={ref}
        icon={icon}
        label="More"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <Menu trigger={ref} onClose={() => setOpen(false)}>
          {children}
        </Menu>
      )}
    </span>
  );
}
