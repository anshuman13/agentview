// A web view for pins.test.ts, set up as desktop/app/src/design/pins.rs does it: `osascript -l JavaScript pins.jxa.js
// <pins.js> <page.html> <x> <y> [<pins>]` loads the page, shows the pins as pins.rs does, clicks that point as a user
// would and prints what the page and the app's script saw, with the colours in and beside a pin at 100, 150.
ObjC.import('WebKit');
ObjC.import('AppKit');

const SIZE = { width: 400, height: 300 };

function colour(image, x, y) {
  const bitmap = $.NSBitmapImageRep.imageRepWithData(image.TIFFRepresentation);
  const scale = bitmap.pixelsWide / SIZE.width;
  const at = bitmap.colorAtXY(x * scale, y * scale).colorUsingColorSpace($.NSColorSpace.sRGBColorSpace);
  return [at.redComponent, at.greenComponent, at.blueComponent].map((part) => Math.round(part * 255));
}

function run([script, page, x, y, pins]) {
  const read = (file) => $.NSString.stringWithContentsOfFileEncodingError(file, $.NSUTF8StringEncoding, $());
  const got = { spot: [], page: [], ready: [] };
  ObjC.registerSubclass({
    name: 'Heard',
    methods: {
      'userContentController:didReceiveScriptMessage:': {
        types: ['void', ['id', 'id']],
        implementation: (_, message) => {
          got[message.name.js].push(JSON.parse(message.body.js || '{}'));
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
  const pageWorld = $.WKContentWorld.pageWorld;
  const own = $.WKContentWorld.worldWithName('pins');
  const heard = $.Heard.alloc.init;
  const add = (source, world, at) =>
    controller.addUserScript(
      $.WKUserScript.alloc.initWithSourceInjectionTimeForMainFrameOnlyInContentWorld(source, at, true, world),
    );
  for (const name of ['spot', 'ready']) controller.addScriptMessageHandlerContentWorldName(heard, own, name);
  add(read(script), own, 0);
  // What a script of the page could see, once it has loaded and again after the click.
  controller.addScriptMessageHandlerContentWorldName(heard, pageWorld, 'page');
  const look = `webkit.messageHandlers.page.postMessage(JSON.stringify({
    ran: window.ran ?? null, chosen: [...document.querySelectorAll(':checked')].map((el) => el.id).join(), width: document.documentElement.scrollWidth, spot: typeof webkit.messageHandlers.spot, href: location.href }))`;
  add(`addEventListener('load', () => ${look}); addEventListener('mouseup', () => setTimeout(() => ${look}, 100))`, pageWorld, 0);

  const frame = $.NSMakeRect(0, 0, SIZE.width, SIZE.height);
  const web = $.WKWebView.alloc.initWithFrameConfiguration(frame, config);
  const window = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer(frame, 0, 2, false);
  window.contentView = web;
  web.loadHTMLStringBaseURL(read(page), $());
  wait('the page', () => got.page.length === 1 && got.ready.length === 1);
  if (pins) {
    web.evaluateJavaScriptInFrameInContentWorldCompletionHandler(pins, $(), own, $());
    let image;
    const snap = () =>
      web.takeSnapshotWithConfigurationCompletionHandler($(), (shot) => (image = shot));
    snap();
    wait('a picture', () => image);
    got.colours = [93, 60].map((at) => colour(image, at, 150));
  }
  const event = (type) =>
    $.NSEvent.mouseEventWithTypeLocationModifierFlagsTimestampWindowNumberContextEventNumberClickCountPressure(
      type,
      $.NSMakePoint(Number(x), SIZE.height - Number(y)),
      0,
      $.NSProcessInfo.processInfo.systemUptime,
      window.windowNumber,
      $(),
      0,
      1,
      1,
    );
  web.mouseDown(event(1));
  web.mouseUp(event(2));
  wait('the click', () => got.page.length === 2);
  return JSON.stringify(got);
}
