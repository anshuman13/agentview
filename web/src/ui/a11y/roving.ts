import { useCallback, type KeyboardEvent, type RefObject } from 'react';

export type Orientation = 'vertical' | 'horizontal' | 'both';

const NEXT: Record<Orientation, string[]> = {
  vertical: ['ArrowDown'],
  horizontal: ['ArrowRight'],
  both: ['ArrowDown', 'ArrowRight'],
};
const PREV: Record<Orientation, string[]> = {
  vertical: ['ArrowUp'],
  horizontal: ['ArrowLeft'],
  both: ['ArrowUp', 'ArrowLeft'],
};

// The index a key moves to among `count` items from `at` (-1 for none), or -1 when the key does not move.
// Arrows wrap unless `wrap` is false, where they stop at the ends; Home and End jump to the ends.
export function rovingNext(
  key: string,
  at: number,
  count: number,
  { orientation = 'vertical', wrap = true }: { orientation?: Orientation; wrap?: boolean } = {},
): number {
  if (count <= 0) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  const step = NEXT[orientation].includes(key) ? 1 : PREV[orientation].includes(key) ? -1 : 0;
  if (!step) return -1;
  if (!wrap) return Math.max(0, Math.min(at + step, count - 1));
  if (at < 0) return step > 0 ? 0 : count - 1;
  return (at + step + count) % count;
}

// Arrow, Home and End keys move focus among the items in `box` matching `selector`.
export function useRovingFocus(
  box: RefObject<HTMLElement | null>,
  selector: string,
  opts: { orientation?: Orientation; wrap?: boolean } = {},
) {
  const { orientation, wrap } = opts;
  return useCallback(
    (e: KeyboardEvent) => {
      const items = [...(box.current?.querySelectorAll<HTMLElement>(selector) ?? [])];
      const next = rovingNext(e.key, items.indexOf(document.activeElement as HTMLElement), items.length, {
        orientation,
        wrap,
      });
      if (next < 0) return false;
      e.preventDefault();
      items[next].focus();
      return true;
    },
    [box, selector, orientation, wrap],
  );
}

// The index to focus after the focused row at `at` left a list that now has `count` rows:
// the next row (now at the same index), else the previous, else -1 for the list itself.
export function focusAfterRemoval(at: number, count: number): number {
  return count > 0 ? Math.min(at, count - 1) : -1;
}
