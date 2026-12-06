import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';

type Box = { left: number; top: number; bottom: number };
type View = { width: number; height: number };

const EDGE = 8;
const GAP = 6;

// Where a floating box of `width` sits next to the trigger `rect`: below it, or above when the trigger is in the
// lower half; kept inside the viewport with room to scroll.
export function anchorPosition(rect: Box, view: View, width = 400): CSSProperties {
  const left = Math.max(EDGE, Math.min(rect.left, view.width - width - EDGE));
  if (rect.top > view.height / 2)
    return { left, bottom: view.height - rect.top + GAP, maxHeight: rect.top - GAP - EDGE };
  return { left, top: rect.bottom + GAP, maxHeight: view.height - rect.bottom - GAP - EDGE };
}

export const supportsAnchor = () => typeof CSS !== 'undefined' && !!CSS.supports?.('anchor-name: --a');

// The fallback position for a box anchored to `trigger` when CSS anchor positioning is missing; undefined when the
// browser places it (or there is nothing to anchor to).
export function useAnchor(trigger: RefObject<HTMLElement | null> | DOMRect | undefined, width?: number, open = true) {
  const [style, setStyle] = useState<CSSProperties | undefined>();
  useLayoutEffect(() => {
    if (!open || !trigger) return setStyle(undefined);
    const rect =
      trigger instanceof DOMRect || !('current' in trigger) ? trigger : trigger.current?.getBoundingClientRect();
    if (!rect) return setStyle(undefined);
    const place = () => setStyle(anchorPosition(rect, { width: window.innerWidth, height: window.innerHeight }, width));
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [trigger, width, open]);
  return style;
}

type Rect = { left: number; top: number; right: number; bottom: number };
const MENU_EDGE = 2;

// Where a menu of `menu` size opens from its trigger: below with left edges aligned; above only when it does not fit
// below; right edges aligned when it does not fit to the right; clamped inside the viewport. origin is the corner
// nearest the trigger, for the open animation.
export function placeMenu(anchor: Rect, menu: { width: number; height: number }, view: View) {
  const below = anchor.bottom + menu.height <= view.height - MENU_EDGE || anchor.top - menu.height < MENU_EDGE;
  const right = anchor.left + menu.width <= view.width - MENU_EDGE;
  const left = right ? anchor.left : Math.max(MENU_EDGE, anchor.right - menu.width);
  const top = below
    ? Math.min(anchor.bottom, Math.max(MENU_EDGE, view.height - menu.height - MENU_EDGE))
    : anchor.top - menu.height;
  return {
    left: Math.round(left),
    top: Math.round(top),
    origin: `${below ? 'top' : 'bottom'} ${right ? 'left' : 'right'}`,
  };
}
