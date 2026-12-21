import { useEffect, type RefObject } from 'react';

export function useScrolledHeader(scroller: RefObject<HTMLElement | null>, on: unknown, past = 24) {
  useEffect(() => {
    const el = scroller.current,
      head = el?.parentElement?.querySelector(':scope > .ph');
    if (!el || !head) return;
    const update = () => head.classList.toggle('scrolled', el.scrollTop > past);
    update();
    el.addEventListener('scroll', update, { passive: true });
    return () => {
      el.removeEventListener('scroll', update);
      head.classList.remove('scrolled');
    };
  }, [scroller, on, past]);
}
