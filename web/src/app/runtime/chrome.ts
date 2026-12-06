const SCROLL_IDLE_MS = 500;

// Marks the window inactive (selection dims) and each scroller while it scrolls (its thumb shows until 500ms after).
export function watchChrome(doc: Document = document) {
  const root = doc.documentElement;
  const active = () => root.toggleAttribute('data-inactive', !doc.hasFocus());
  active();
  doc.defaultView?.addEventListener('focus', active);
  doc.defaultView?.addEventListener('blur', active);
  const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();
  doc.addEventListener(
    'scroll',
    (e) => {
      const el = e.target instanceof Element ? e.target : root;
      el.classList.add('scrolling');
      clearTimeout(timers.get(el));
      timers.set(
        el,
        setTimeout(() => el.classList.remove('scrolling'), SCROLL_IDLE_MS),
      );
    },
    { capture: true, passive: true },
  );
}
