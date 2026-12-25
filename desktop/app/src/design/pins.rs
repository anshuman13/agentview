// A click on a design, as the spot it hits. pins.js finds it inside the preview, in a content world of its own, so a
// page cannot call it, change it or send a spot itself. A design runs no script anyway: `sketch_doc` puts a policy
// before it. scripts/pins.test.ts runs both in a real web view. It draws the pins of the notes too: GPUI cannot draw
// over a web view. zoom.js moves and zooms the page of a preview that can do so; scripts/zoom.test.ts runs it.
use serde::{Deserialize, Serialize};

#[cfg(target_os = "macos")]
pub use mac::{magnify, run, show, watch};

// x and y are percent of the whole page from its top left. under: the text of the element there, empty for none.
// view: what is chosen in the page there, empty for the page as it opened.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Spot {
    pub x: f64,
    pub y: f64,
    pub under: String,
    pub view: String,
}

// A note's number on its spot, which shows only in the note's view.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Pin {
    pub n: usize,
    pub x: f64,
    pub y: f64,
    pub view: String,
}

// How pins look: the size in pixels of the page, and CSS colours.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Look {
    pub size: f64,
    pub back: String,
    pub text: String,
}

// Where the arrows go from a design: to the one after it or before it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Turned {
    Next,
    Back,
}

// What a page tells: it has loaded and shows no pins yet, it was clicked, it asks to be this many times larger,
// it was turned past its last step or before its first, or Escape was pressed in it.
pub enum Heard {
    Ready,
    Spot(Spot),
    Zoom(f64),
    Turn(Turned),
    Close,
}

// The call that shows the pins. JSON is JavaScript, also inside its strings.
fn call(pins: &[Pin], look: &Look) -> String {
    format!(
        "showPins({}, {})",
        serde_json::to_string(pins).unwrap_or_default(),
        serde_json::to_string(look).unwrap_or_default()
    )
}

// The spot pins.js sends.
fn spot(message: &str) -> Option<Spot> {
    serde_json::from_str(message).ok()
}

#[cfg(not(target_os = "macos"))]
pub fn watch(_: &wry::WebView, _: async_channel::Sender<Heard>, _: bool) {}

#[cfg(not(target_os = "macos"))]
pub fn run(_: &wry::WebView, _: &str) {}

#[cfg(not(target_os = "macos"))]
pub fn magnify(_: &wry::WebView, _: f64) {}

#[cfg(not(target_os = "macos"))]
pub fn show(_: &wry::WebView, _: &[Pin], _: &Look) {}

#[cfg(target_os = "macos")]
mod mac {
    use async_channel::Sender;
    use objc2::rc::Retained;
    use objc2::runtime::{NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send};
    use objc2_foundation::{NSString, ns_string};
    use objc2_web_kit::{
        WKContentWorld, WKScriptMessage, WKScriptMessageHandler, WKUserContentController, WKUserScript,
        WKUserScriptInjectionTime,
    };
    use wry::WebViewExtMacOS as _;

    use super::{Heard, Look, Pin, Turned, call, spot};

    const SCRIPT: &str = include_str!("pins.js");
    const ZOOM: &str = include_str!("zoom.js");
    // How many times larger than the view a page can be.
    const MOST: f64 = 6.;

    define_class!(
        // SAFETY: NSObject asks nothing of its subclasses, and `Listener` does not implement `Drop`.
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[ivars = Sender<Heard>]
        struct Listener;

        unsafe impl NSObjectProtocol for Listener {}

        unsafe impl WKScriptMessageHandler for Listener {
            #[unsafe(method(userContentController:didReceiveScriptMessage:))]
            fn did_receive(&self, _controller: &WKUserContentController, message: &WKScriptMessage) {
                let (name, body) = unsafe { (message.name(), message.body()) };
                let text = body.downcast_ref::<NSString>().map(|t| t.to_string()).unwrap_or_default();
                let heard = match name.to_string().as_str() {
                    "ready" => Some(Heard::Ready),
                    "zoom" if text == "close" => Some(Heard::Close),
                    "zoom" if text == "next" => Some(Heard::Turn(Turned::Next)),
                    "zoom" if text == "back" => Some(Heard::Turn(Turned::Back)),
                    "zoom" => text.parse().ok().map(Heard::Zoom),
                    _ => spot(&text).map(Heard::Spot),
                };
                if let Some(heard) = heard {
                    let _ = self.ivars().try_send(heard);
                }
            }
        }
    );

    impl Listener {
        fn new(tx: Sender<Heard>, mtm: MainThreadMarker) -> Retained<Self> {
            let this = Self::alloc(mtm).set_ivars(tx);
            unsafe { msg_send![super(this), init] }
        }
    }

    // Draws the pins on the page `web` shows, in place of those it had.
    pub fn show(web: &wry::WebView, pins: &[Pin], look: &Look) {
        run(web, &call(pins, look));
    }

    // Shows the page `by` times as large, and then the spot that zoom.js asked to keep in place.
    pub fn magnify(web: &wry::WebView, by: f64) {
        let view = web.webview();
        unsafe { view.setMagnification((view.magnification() * by).clamp(1., MOST)) };
        run(web, "zoomed()");
    }

    // Calls a function of the scripts on the page `web` shows.
    pub fn run(web: &wry::WebView, code: &str) {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        unsafe {
            let world = WKContentWorld::worldWithName(ns_string!("pins"), mtm);
            web.webview()
                .evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                    &NSString::from_str(code),
                    None,
                    &world,
                    None,
                );
        }
    }

    // Tells of every page `web` loads from now on, and of every click on it. Once for each web view, which keeps the
    // handler as long as it lives. With `zooms` its pages can be zoomed and moved.
    pub fn watch(web: &wry::WebView, tx: Sender<Heard>, zooms: bool) {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let listener = Listener::new(tx, mtm);
        let manager = web.manager();
        unsafe {
            let world = WKContentWorld::worldWithName(ns_string!("pins"), mtm);
            for name in [ns_string!("spot"), ns_string!("ready"), ns_string!("zoom")] {
                manager.addScriptMessageHandler_contentWorld_name(ProtocolObject::from_ref(&*listener), &world, name);
            }
            web.webview().setAllowsMagnification(zooms);
            // The first one hears a click first, and keeps the one that ends a drag from the pins.
            for source in zooms.then_some(ZOOM).into_iter().chain([SCRIPT]) {
                manager.addUserScript(
                    &WKUserScript::initWithSource_injectionTime_forMainFrameOnly_inContentWorld(
                        WKUserScript::alloc(mtm),
                        &NSString::from_str(source),
                        WKUserScriptInjectionTime::AtDocumentStart,
                        true,
                        &world,
                    ),
                );
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_spot_the_script_sends() {
        let want = Spot {
            x: 25.,
            y: 8.3,
            under: "Save \"all\"".into(),
            view: "s4".into(),
        };
        assert_eq!(
            spot(r#"{"x":25,"y":8.3,"under":"Save \"all\"","view":"s4"}"#),
            Some(want)
        );
        assert_eq!(spot(r#"{"x":null,"y":8.3,"under":"","view":""}"#), None);
        assert_eq!(spot("hello"), None);
    }

    #[test]
    fn the_call_is_what_the_script_reads() {
        let pins = [Pin {
            n: 1,
            x: 25.,
            y: 8.5,
            view: "s4".into(),
        }];
        let look = Look {
            size: 44.,
            back: "#fff".into(),
            text: "#000".into(),
        };
        assert_eq!(
            call(&pins, &look),
            r##"showPins([{"n":1,"x":25.0,"y":8.5,"view":"s4"}], {"size":44.0,"back":"#fff","text":"#000"})"##
        );
    }
}
