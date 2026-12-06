import { cloneElement, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { cx } from '../util';

export const TOOLTIP_DELAY = 500;
// A tooltip asked for within this long after another hid shows at once, without the fade.
export const TOOLTIP_SKIP = 300;
const GAP = 4;
const EDGE = 2;

type Rect = { left: number; top: number; right: number; bottom: number };
type Size = { width: number; height: number };

// Whether an event should show the tooltip: a mouse hover (never touch or pen), or keyboard focus.
export const showsTooltip = (e: { type: string; pointerType?: string }, focusVisible = false) =>
  e.type === 'focus' ? focusVisible : e.pointerType === 'mouse';

// Where the tip goes beside its trigger: centred on the preferred side, flipped when that side has no room, and kept
// EDGE px inside the viewport.
export function placeTip(anchor: Rect, tip: Size, view: Size, side: 'top' | 'bottom' = 'top') {
  const above = anchor.top - GAP - tip.height;
  const below = anchor.bottom + GAP;
  const fitsAbove = above >= EDGE;
  const fitsBelow = below + tip.height <= view.height - EDGE;
  const placed =
    side === 'top' ? (fitsAbove || !fitsBelow ? 'top' : 'bottom') : fitsBelow || !fitsAbove ? 'bottom' : 'top';
  const centre = (anchor.left + anchor.right) / 2 - tip.width / 2;
  const left = Math.max(EDGE, Math.min(centre, view.width - tip.width - EDGE));
  return { left: Math.round(left), top: Math.round(placed === 'top' ? above : below), side: placed };
}

const truncated = (el: HTMLElement | null) =>
  !!el && (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight);

let lastHidden = -Infinity;

// A short label beside its trigger after 500ms of mouse hover or at once on keyboard focus, never on touch; Esc hides
// it. Once one has shown, neighbours show at once for TOOLTIP_SKIP ms. The text reaches assistive tech through
// aria-describedby on the child (`describe={false}` when the child's own label already says it, as IconButton's
// aria-label does). On `popover="manual"` so it sits in the top layer, placed from the trigger's box when it opens;
// the tip is the child's next sibling and hidden until shown, so no wrapper changes the layout. `whenTruncated` shows
// it only while the child's text is cut off.
export function Tooltip({
  text,
  placement = 'top',
  describe = true,
  whenTruncated,
  children,
}: {
  text: string | undefined;
  placement?: 'top' | 'bottom';
  describe?: boolean;
  whenTruncated?: boolean;
  children: ReactElement<Record<string, unknown>>;
}) {
  const id = useId();
  const tip = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [open, setOpen] = useState<false | 'fade' | 'instant'>(false);
  const trigger = () => tip.current?.previousElementSibling as HTMLElement | null;

  useLayoutEffect(() => {
    const el = tip.current;
    if (!el?.showPopover) return;
    const on = el.matches(':popover-open');
    if (!open) {
      if (on) {
        el.hidePopover();
        lastHidden = performance.now();
      }
      return;
    }
    const anchor = trigger();
    if (!anchor) return;
    if (!on) el.showPopover();
    const box = el.getBoundingClientRect();
    const at = placeTip(
      anchor.getBoundingClientRect(),
      box,
      { width: window.innerWidth, height: window.innerHeight },
      placement,
    );
    el.style.left = `${at.left}px`;
    el.style.top = `${at.top}px`;
    el.dataset.side = at.side;
  }, [open, placement]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [open]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const show = (now: boolean) => {
    clearTimeout(timer.current);
    if (whenTruncated && !truncated(trigger())) return;
    if (now || performance.now() - lastHidden < TOOLTIP_SKIP) setOpen('instant');
    else timer.current = setTimeout(() => setOpen('fade'), TOOLTIP_DELAY);
  };
  const hide = () => {
    clearTimeout(timer.current);
    setOpen(false);
  };
  type Handler = ((e: never) => void) | undefined;
  const p = children.props as Record<string, Handler>;
  const both = (key: string, mine: (e: never) => void) => (e: never) => {
    p[key]?.(e);
    mine(e);
  };
  if (!text) return children;
  return (
    <>
      {cloneElement(children, {
        ...(describe && { 'aria-describedby': id }),
        onPointerEnter: both(
          'onPointerEnter',
          (e: PointerEvent) => showsTooltip({ type: 'pointer', pointerType: e.pointerType }) && show(false),
        ),
        onPointerLeave: both('onPointerLeave', hide),
        onPointerDown: both('onPointerDown', hide),
        onFocus: both(
          'onFocus',
          (e: FocusEvent) =>
            showsTooltip({ type: 'focus' }, (e.target as HTMLElement).matches?.(':focus-visible')) && show(true),
        ),
        onBlur: both('onBlur', hide),
      })}
      <span
        ref={tip}
        id={id}
        role="tooltip"
        popover="manual"
        className={cx('ui-tooltip', `ui-tooltip-${placement}`, open === 'instant' && 'instant')}
      >
        {describe || open ? text : null}
      </span>
    </>
  );
}
