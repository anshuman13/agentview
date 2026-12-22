// Finds the spot a click on a design hits. pins.rs runs it in a content world of its own: it shares the page's elements
// but none of its script objects, and only that world has the `spot` handler. x and y are percent of the whole page from
// its top left, so a spot stays where it is when the page scrolls or zooms.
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
  addEventListener(
    'click',
    (e) => {
      // A click pins a note and does nothing else: no link opens and no field is sent.
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.isTrusted) return;
      const { scrollWidth, scrollHeight } = document.documentElement;
      const spot = { x: percent(e.pageX, scrollWidth), y: percent(e.pageY, scrollHeight), under: under(e.target) };
      webkit.messageHandlers.spot.postMessage(JSON.stringify(spot));
    },
    true,
  );
})();
