import { useEffect, useRef, useState, type RefObject } from 'react';

const OVERSCAN = 20;

export const rowHeight = (box: HTMLElement | null) =>
  (box && parseFloat(getComputedStyle(box).getPropertyValue('--h-tree'))) || 22;

// The slice of fixed-height rows in or near a scrolled box's view, with the space above and below it.
export function sliceRows(count: number, top: number, height: number, row: number, overscan = OVERSCAN) {
  const from = Math.max(0, Math.floor(top / row) - overscan);
  const to = Math.min(count, Math.ceil((top + height) / row) + overscan);
  return { from, to, before: from * row, after: (count - to) * row };
}

// Renders only the rows of a long list that are near the view of `box`.
export function useRowSlice(box: RefObject<HTMLElement | null>, count: number) {
  const [view, setView] = useState({ top: 0, height: 1000, row: 22 });
  const [el, setEl] = useState<HTMLElement | null>(null);
  // The box can be swapped (the tree comes back after a search), so it is checked after every render.
  const seen = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (box.current !== seen.current) setEl((seen.current = box.current));
  });
  useEffect(() => {
    if (!el) return;
    const read = () =>
      setView((v) =>
        v.top === el.scrollTop && v.height === el.clientHeight
          ? v
          : { top: el.scrollTop, height: el.clientHeight, row: rowHeight(el) },
      );
    read();
    el.addEventListener('scroll', read, { passive: true });
    const size = new ResizeObserver(read);
    size.observe(el);
    return () => {
      el.removeEventListener('scroll', read);
      size.disconnect();
    };
  }, [el]);
  return sliceRows(count, view.top, view.height, view.row);
}

// The space taken by the rows left out above or below the slice.
export function RowGap({ height }: { height: number }) {
  return height > 0 ? <div aria-hidden style={{ height }} /> : null;
}
