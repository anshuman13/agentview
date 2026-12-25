// `osascript -l JavaScript picture.jxa.js <page.html> <width> <height> <out.png>` draws a page in a web view that never
// shows, as desktop/app/src/design/camera.rs does it, and saves the picture. The page's scripts do not run.
ObjC.import('WebKit');
ObjC.import('AppKit');

function run([page, width, height, out]) {
  let loaded = false;
  ObjC.registerSubclass({
    name: 'PageLoaded',
    methods: {
      'webView:didFinishNavigation:': {
        types: ['void', ['id', 'id']],
        implementation: () => {
          loaded = true;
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
  config.defaultWebpagePreferences.allowsContentJavaScript = false;
  const frame = $.NSMakeRect(0, 0, Number(width), Number(height));
  const web = $.WKWebView.alloc.initWithFrameConfiguration(frame, config);
  const window = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer(frame, 0, 2, false);
  window.contentView = web;
  const delegate = $.PageLoaded.alloc.init;
  web.navigationDelegate = delegate;
  web.loadHTMLStringBaseURL($.NSString.stringWithContentsOfFileEncodingError(page, $.NSUTF8StringEncoding, $()), $());
  wait('the page', () => loaded);

  let image;
  web.takeSnapshotWithConfigurationCompletionHandler($(), (shot) => {
    image = shot;
  });
  wait('the picture', () => image);
  const bitmap = $.NSBitmapImageRep.imageRepWithData(image.TIFFRepresentation);
  const png = bitmap.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $.NSDictionary.dictionary);
  if (!png.writeToFileAtomically(out, true)) throw new Error(`could not write ${out}`);
}
