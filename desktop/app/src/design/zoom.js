// Moves and zooms a design that is shown larger. pins.rs runs it in the world of pins.js, before it. The web view scales
// the page as a picture, so its layout stays. This asks for a zoom and then keeps the spot under the pointer in place,
// also in a design that does not scroll by itself.
(() => {
  // How far the pointer goes before a click is a drag, in points.
  const SLOP = 4;
  // The page's own zoom, which fits it to the view: preview.rs sets it.
  let fit = 1;
  let held = null;
  let from = null;
  let dragged = false;
  // x and y are parts of the view, from its top left.
  const ask = (by, x, y) => {
    held = { x, y, left: scrollX + x * innerWidth, top: scrollY + y * innerHeight };
    webkit.messageHandlers.zoom.postMessage(String(by));
  };
  globalThis.zoomBy = (by) => ask(by, 0.5, 0.5);
  globalThis.zoomed = () => {
    if (held) scrollTo(held.left - held.x * innerWidth, held.top - held.y * innerHeight);
  };
  globalThis.fitted = (zoom) => {
    fit = zoom;
  };
  // One step further or back in a design: its first set of choices. Past its ends the app goes to another design.
  globalThis.turn = (by) => {
    const first = document.querySelector('input[type=radio]');
    const same = (el) => el.name === first.name && el.form === first.form && !el.disabled;
    const steps = first ? [...document.querySelectorAll('input[type=radio]')].filter(same) : [];
    const next = steps[steps.findIndex((el) => el.checked) + by];
    if (next) next.click();
    else webkit.messageHandlers.zoom.postMessage(by > 0 ? 'next' : 'back');
  };
  // The page has the keys after a click, so the app does not hear its own.
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') webkit.messageHandlers.zoom.postMessage('close');
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!by || e.target.matches?.('textarea, select, input:not([type=radio], [type=checkbox])')) return;
    e.preventDefault();
    turn(by);
  });
  addEventListener(
    'wheel',
    (e) => {
      if (!e.metaKey) return;
      e.preventDefault();
      const { offsetLeft, offsetTop } = visualViewport;
      ask(Math.exp(-e.deltaY / 200), (e.clientX - offsetLeft) / innerWidth, (e.clientY - offsetTop) / innerHeight);
    },
    { capture: true, passive: false },
  );
  addEventListener(
    'mousedown',
    (e) => {
      if (e.button) return;
      // A drag moves the page and selects no text.
      e.preventDefault();
      from = { x: e.screenX, y: e.screenY };
      dragged = false;
    },
    true,
  );
  addEventListener(
    'mousemove',
    (e) => {
      if (!from) return;
      const [x, y] = [from.x - e.screenX, from.y - e.screenY];
      if (!dragged && Math.hypot(x, y) < SLOP) return;
      dragged = true;
      from = { x: e.screenX, y: e.screenY };
      const scale = visualViewport.scale * fit;
      scrollBy(x / scale, y / scale);
    },
    true,
  );
  addEventListener(
    'mouseup',
    () => {
      from = null;
    },
    true,
  );
  // The click that ends a drag pins no note.
  addEventListener(
    'click',
    (e) => {
      if (!dragged) return;
      dragged = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );
})();
