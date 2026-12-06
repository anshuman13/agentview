import { useEffect, useRef, type RefObject } from 'react';

type Focusable = { focus: () => void } | null | undefined;

// Esc closes and puts focus back on the trigger; other keys pass. Returns whether it closed.
export function dismissKey(e: { key: string; stopPropagation: () => void }, close: () => void, trigger?: Focusable) {
  if (e.key !== 'Escape') return false;
  e.stopPropagation();
  close();
  trigger?.focus();
  return true;
}

// Whether a press at `target` lands outside the box and its trigger.
export const pressedOutside = (target: Node, box: Node | null | undefined, trigger: Node | null | undefined) =>
  !box?.contains(target) && !trigger?.contains(target);

// Esc and a press outside `box` and `trigger` call onClose. A press on an element with `backdrop` class also swallows
// the click that follows when it lands on the trigger, so tapping the trigger through a backdrop does not reopen.
export function useDismiss({
  box,
  trigger,
  onClose,
  backdrop,
}: {
  box: RefObject<HTMLElement | null>;
  trigger?: RefObject<HTMLElement | null>;
  onClose: () => void;
  backdrop?: string;
}) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!pressedOutside(t, box.current, trigger?.current)) return;
      close.current();
      if (!backdrop || !(t as Element).classList?.contains(backdrop)) return;
      const swallow = (ev: MouseEvent) => {
        clearTimeout(timer);
        document.removeEventListener('click', swallow, true);
        if (!trigger?.current?.contains(ev.target as Node)) return;
        ev.stopPropagation();
        ev.preventDefault();
      };
      const timer = setTimeout(() => document.removeEventListener('click', swallow, true), 400);
      document.addEventListener('click', swallow, true);
    };
    const esc = (e: KeyboardEvent) => dismissKey(e, () => close.current(), trigger?.current);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [box, trigger, backdrop]);
}
