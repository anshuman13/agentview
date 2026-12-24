// A web view for zoom.test.ts, set up as desktop/app/src/design/pins.rs does it: `osascript -l JavaScript zoom.jxa.js
// <zoom.js> <pins.js> <page.html>` zooms the page, drags it and clicks it, and prints where it stood after each.
ObjC.import('WebKit');
ObjC.import('AppKit');

const SIZE = { width: 400, height: 300 };
const FIT = 0.5;

function run([zoom, pins, page]) {
  const read = (file) => $.NSString.stringWithContentsOfFileEncodingError(file, $.NSUTF8StringEncoding, $());
  const got = { zoom: [], spot: [], ready: [], at: [] };
  ObjC.registerSubclass({
    name: 'HeardZoom',
    methods: {
      'userContentController:didReceiveScriptMessage:': {
        types: ['void', ['id', 'id']],
        implementation: (_, message) => {
          const text = message.body.js;
          if (text === 'close') got.close = true;
          else got[message.name.js].push(JSON.parse(text || '{}'));
        },
      },
    },
  });
  const wait = (what, done) => {
    const end = Date.now() + 10000;
    while (!done()) {
      if (Date.now() > end) throw new Error(`Waited 10 s for ${what}`);
      $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.02));
    }
  };

  $.NSApplication.sharedApplication;
  const config = $.WKWebViewConfiguration.alloc.init;
  const controller = config.userContentController;
  const own = $.WKContentWorld.worldWithName('pins');
  const heard = $.HeardZoom.alloc.init;
  for (const name of ['zoom', 'spot', 'ready', 'at'])
    controller.addScriptMessageHandlerContentWorldName(heard, own, name);
  for (const script of [zoom, pins])
    controller.addUserScript(
      $.WKUserScript.alloc.initWithSourceInjectionTimeForMainFrameOnlyInContentWorld(read(script), 0, true, own),
    );
  const frame = $.NSMakeRect(0, 0, SIZE.width, SIZE.height);
  const web = $.WKWebView.alloc.initWithFrameConfiguration(frame, config);
  const window = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer(frame, 0, 2, false);
  window.contentView = web;
  web.pageZoom = FIT;
  web.allowsMagnification = true;
  web.loadHTMLStringBaseURL(read(page), $());
  wait('the page', () => got.ready.length === 1);

  const run = (code) => web.evaluateJavaScriptInFrameInContentWorldCompletionHandler(code, $(), own, $());
  const tell = () => {
    const n = got.at.length;
    run('webkit.messageHandlers.at.postMessage(JSON.stringify([scrollX, scrollY, innerWidth, innerHeight].map(Math.round)))');
    wait('where the page is', () => got.at.length > n);
  };
  // As pins.rs answers a message.
  const zoomAs = (code) => {
    const n = got.zoom.length;
    run(code);
    wait('the zoom', () => got.zoom.length > n);
    web.magnification = Math.max(1, web.magnification * got.zoom[n]);
    run('zoomed()');
    tell();
  };
  const mouse = (type, x, y) =>
    $.NSEvent.mouseEventWithTypeLocationModifierFlagsTimestampWindowNumberContextEventNumberClickCountPressure(
      type,
      $.NSMakePoint(x, SIZE.height - y),
      0,
      $.NSProcessInfo.processInfo.systemUptime,
      window.windowNumber,
      $(),
      0,
      1,
      1,
    );
  run(`fitted(${FIT})`);
  zoomAs('zoomBy(2)');
  web.mouseDown(mouse(1, 200, 150));
  web.mouseDragged(mouse(6, 180, 140));
  web.mouseDragged(mouse(6, 150, 120));
  web.mouseUp(mouse(2, 150, 120));
  web.mouseDown(mouse(1, 100, 100));
  web.mouseUp(mouse(2, 100, 100));
  wait('the click', () => got.spot.length > 0);
  tell();
  // The wheel with command, over the right edge of the view.
  zoomAs(
    `dispatchEvent(new WheelEvent('wheel', { metaKey: true, deltaY: -200 * Math.log(1.6),
      clientX: visualViewport.offsetLeft + innerWidth, clientY: visualViewport.offsetTop }))`,
  );
  zoomAs('zoomBy(0.1)');
  run(`dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  wait('Escape', () => got.close);
  return JSON.stringify({ at: got.at, spots: got.spot });
}
