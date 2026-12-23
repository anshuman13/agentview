// A click on a design, as the spot it hits. pins.js finds it inside the preview, in a content world of its own, so a
// page cannot call it, change it or send a spot itself. A design runs no script anyway: `sketch_doc` puts a policy
// before it. scripts/pins.test.ts runs both in a real web view. It draws the pins of the notes too: GPUI cannot draw
// over a web view.
use serde::{Deserialize, Serialize};

#[cfg(target_os = "macos")]
pub use mac::{show, watch};

// x and y are percent of the whole page from its top left. under: the text of the element there, empty for none.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Spot {
    pub x: f64,
    pub y: f64,
    pub under: String,
}

// A note's number on its spot.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Pin {
    pub n: usize,
    pub x: f64,
    pub y: f64,
}

// How pins look: the size in pixels of the page, and CSS colours.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Look {
    pub size: f64,
    pub back: String,
    pub text: String,
}

// What a page tells: it has loaded and shows no pins yet, or it was clicked.
pub enum Heard {
    Ready,
    Spot(Spot),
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
pub fn watch(_: &wry::WebView, _: async_channel::Sender<Heard>) {}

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

    use super::{Heard, Look, Pin, call, spot};

    const SCRIPT: &str = include_str!("pins.js");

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
                let heard = if name.to_string() == "ready" {
                    Some(Heard::Ready)
                } else {
                    let text = body.downcast_ref::<NSString>().map(|t| t.to_string());
                    text.and_then(|t| spot(&t)).map(Heard::Spot)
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
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        unsafe {
            let world = WKContentWorld::worldWithName(ns_string!("pins"), mtm);
            web.webview()
                .evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                    &NSString::from_str(&call(pins, look)),
                    None,
                    &world,
                    None,
                );
        }
    }

    // Tells of every page `web` loads from now on, and of every click on it. Once for each web view, which keeps the
    // handler as long as it lives.
    pub fn watch(web: &wry::WebView, tx: Sender<Heard>) {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let listener = Listener::new(tx, mtm);
        let manager = web.manager();
        unsafe {
            let world = WKContentWorld::worldWithName(ns_string!("pins"), mtm);
            let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly_inContentWorld(
                WKUserScript::alloc(mtm),
                &NSString::from_str(SCRIPT),
                WKUserScriptInjectionTime::AtDocumentStart,
                true,
                &world,
            );
            for name in [ns_string!("spot"), ns_string!("ready")] {
                manager.addScriptMessageHandler_contentWorld_name(ProtocolObject::from_ref(&*listener), &world, name);
            }
            manager.addUserScript(&script);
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
        };
        assert_eq!(spot(r#"{"x":25,"y":8.3,"under":"Save \"all\""}"#), Some(want));
        assert_eq!(spot(r#"{"x":null,"y":8.3,"under":""}"#), None);
        assert_eq!(spot("hello"), None);
    }

    #[test]
    fn the_call_is_what_the_script_reads() {
        let pins = [Pin { n: 1, x: 25., y: 8.5 }];
        let look = Look {
            size: 44.,
            back: "#fff".into(),
            text: "#000".into(),
        };
        assert_eq!(
            call(&pins, &look),
            r##"showPins([{"n":1,"x":25.0,"y":8.5}], {"size":44.0,"back":"#fff","text":"#000"})"##
        );
    }
}
