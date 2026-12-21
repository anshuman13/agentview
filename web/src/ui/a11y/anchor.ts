import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';

type Box = { left: number; top: number; bottom: number };
type View = { width: number; height: number };

const EDGE = 8;
const GAP = 6;

export function anchorPosition(rect: Box, view: View, width = 400): CSSProperties {
  const left = Math.max(EDGE, Math.min(rect.left, view.width - width - EDGE));
  if (rect.top > view.height / 2)
    return { left, bottom: view.height - rect.top + GAP, maxHeight: rect.top - GAP - EDGE };
  return { left, top: rect.bottom + GAP, maxHeight: view.height - rect.bottom - GAP - EDGE };
}

export const supportsAnchor = () => typeof CSS !== 'undefined' && !!CSS.supports?.('anchor-name: --a');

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
