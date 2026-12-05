import { cloneElement, useEffect, useId, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { supportsAnchor, useAnchor } from './a11y';
import { anchorName } from './Popover';
import { cx } from './util';

export const TOOLTIP_DELAY = 500;

// Whether an event should show the tooltip: a mouse hover (never touch or pen), or keyboard focus.
export const showsTooltip = (e: { type: string; pointerType?: string }, focusVisible = false) =>
  e.type === 'focus' ? focusVisible : e.pointerType === 'mouse';

// A short label beside its trigger after 500ms of mouse hover or on keyboard focus, never on touch; Esc hides it.
// The text reaches assistive tech through aria-describedby on the child (`describe={false}` when the child's own
// label already says it, as IconButton's aria-label does). On `popover="manual"` so it sits in the top layer; the
// tip is the child's next sibling and hidden until shown, so it takes no space and no wrapper changes the layout.
export function Tooltip({ text, placement = 'top', describe = true, children }: {
  text: string | undefined;
  placement?: 'top' | 'bottom';
  describe?: boolean;
  children: ReactElement<Record<string, unknown>>;
}) {
  const id = useId();
  const tip = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const name = anchorName(id);
  const trigger = useRef<HTMLElement | null>(null);
  const fallback = useAnchor(supportsAnchor() ? undefined : trigger, 240, open);

  useEffect(() => {
    const el = tip.current;
    if (!el?.showPopover) return;
    const on = el.matches(':popover-open');
    if (open && !on) el.showPopover();
    else if (!open && on) el.hidePopover();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [open]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const show = (now: boolean) => {
    trigger.current = tip.current?.previousElementSibling as HTMLElement | null;
    clearTimeout(timer.current);
    if (now) setOpen(true);
    else timer.current = setTimeout(() => setOpen(true), TOOLTIP_DELAY);
  };
  const hide = () => { clearTimeout(timer.current); setOpen(false); };
  type Handler = ((e: never) => void) | undefined;
  const p = children.props as Record<string, Handler | CSSProperties | undefined>;
  const both = (key: string, mine: (e: never) => void) => (e: never) => { (p[key] as Handler)?.(e); mine(e); };
  if (!text) return children;
  return (
    <>
      {cloneElement(children, {
        ...(describe && { 'aria-describedby': id }),
        style: { ...(p.style as CSSProperties | undefined), anchorName: name } as CSSProperties,
        onPointerEnter: both('onPointerEnter', (e: PointerEvent) => showsTooltip({ type: 'pointer', pointerType: e.pointerType }) && show(false)),
        onPointerLeave: both('onPointerLeave', hide),
        onPointerDown: both('onPointerDown', hide),
        onFocus: both('onFocus', (e: FocusEvent) => showsTooltip({ type: 'focus' }, (e.target as HTMLElement).matches?.(':focus-visible')) && show(true)),
        onBlur: both('onBlur', hide),
      })}
      <span ref={tip} id={id} role="tooltip" popover="manual" className={cx('ui-tooltip', `ui-tooltip-${placement}`)} style={{ positionAnchor: name, ...fallback } as CSSProperties}>{text}</span>
    </>
  );
}
