// Finds the spot a click on a design hits. pins.rs runs it in a content world of its own: it shares the page's elements
// but none of its script objects, and only that world has the `spot` handler. x and y are percent of the whole page from
// its top left, so a spot stays where it is when the page scrolls or zooms. It also draws the numbered pins of the notes
// on those spots, since nothing of the app can be drawn over a web view; the page cannot reach into their closed root.
(() => {
  const MAX_TEXT = 200;
  const percent = (at, size) => Math.round(Math.min(100, Math.max(0, (at / size) * 100)) * 10) / 10;
  const textOf = (el) => {
    const shown = (el.innerText ?? el.textContent ?? '').trim();
    const said = shown || el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('placeholder');
    return (said ?? '').replace(/\s+/g, ' ').trim();
  };
  // An icon has no text of its own, so the nearest element around it that has some counts. The whole page says nothing.
  const under = (el) => {
    for (let at = el; at && at !== document.body && at !== document.documentElement; at = at.parentElement) {
      const text = textOf(at);
      if (text) return [...text].slice(0, MAX_TEXT).join('');
    }
    return '';
  };
  // What is chosen in the page: its ticked boxes and open parts, by id or place. Empty for the page as it opened.
  const chosen = () =>
    [...document.querySelectorAll('input[type=radio], input[type=checkbox], details')]
      .flatMap((el, i) => (el.checked || el.open ? [el.id || `#${i + 1}`] : []))
      .join(', ')
      .slice(0, MAX_TEXT);
  let first = '';
  const view = () => {
    const now = chosen();
    return now === first ? '' : now;
  };
  // Whether a click there changes what the page shows, which works without a script. A label of the choice that is
  // already made changes nothing.
  const changes = (el) => {
    const at = el.closest?.('a, button, input, summary, label');
    const input = at?.localName === 'label' ? at.control : at;
    if (!input || input.disabled) return false;
    if (input.localName === 'summary') return true;
    if (input.type !== 'radio' && input.type !== 'checkbox') return false;
    // A radio button is ticked before its own click is heard, so only its label can tell.
    return at === input || input.type === 'checkbox' || !input.checked;
  };
  addEventListener(
    'click',
    (e) => {
      if (changes(e.target)) return;
      // Any other click pins a note and does nothing else: no link opens and no field is sent.
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.isTrusted) return;
      const { scrollWidth, scrollHeight } = document.documentElement;
      const spot = { x: percent(e.pageX, scrollWidth), y: percent(e.pageY, scrollHeight), under: under(e.target), view: view() };
      webkit.messageHandlers.spot.postMessage(JSON.stringify(spot));
    },
    true,
  );

  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'closed' });
  let pins = [];
  let look = {};
  const draw = () => {
    host.remove();
    root.replaceChildren();
    const now = view();
    const here = pins.filter((pin) => (pin.view ?? '') === now);
    if (!here.length) return;
    // Measured without the host, and the host cuts off a pin at the edge, so pins never make the page larger.
    const { scrollWidth, scrollHeight } = document.documentElement;
    const place = { position: 'absolute', top: '0', left: '0', width: `${scrollWidth}px`, height: `${scrollHeight}px` };
    const over = { overflow: 'hidden', 'pointer-events': 'none', 'z-index': '2147483647' };
    host.removeAttribute('style');
    for (const [name, value] of Object.entries({ all: 'initial', display: 'block', ...place, ...over }))
      host.style.setProperty(name, value, 'important');
    for (const { n, x, y } of here) {
      const pin = document.createElement('div');
      pin.textContent = n;
      Object.assign(pin.style, {
        position: 'absolute',
        left: `${(x / 100) * scrollWidth}px`,
        top: `${(y / 100) * scrollHeight}px`,
        transform: 'translate(-50%, -50%)',
        width: `${look.size}px`,
        height: `${look.size}px`,
        borderRadius: '50%',
        background: look.back,
        color: look.text,
        font: `600 ${look.size * 0.55}px/${look.size}px Inter, system-ui, sans-serif`,
        textAlign: 'center',
      });
      root.append(pin);
    }
    document.documentElement.append(host);
  };
  // pins.rs calls it. look: { size, back, text }, the size in pixels of the page.
  globalThis.showPins = (list, how) => {
    pins = list;
    look = how;
    draw();
  };
  addEventListener('resize', draw);
  for (const kind of ['change', 'toggle']) addEventListener(kind, draw, true);
  addEventListener('load', () => {
    first = chosen();
    webkit.messageHandlers.ready.postMessage('');
  });
})();
