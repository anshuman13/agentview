// A click on a design, as the spot it hits. pins.js finds it inside the preview, in a content world of its own, so a
// page cannot call it, change it or send a spot itself. A design runs no script anyway: `sketch_doc` puts a policy
// before it. scripts/pins.test.ts runs both in a real web view.
use serde::Deserialize;

#[cfg(target_os = "macos")]
pub use mac::watch;

// x and y are percent of the whole page from its top left. under: the text of the element there, empty for none.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Spot {
    pub x: f64,
    pub y: f64,
    pub under: String,
}

// What pins.js sends.
fn spot(message: &str) -> Option<Spot> {
    serde_json::from_str(message).ok()
}

#[cfg(not(target_os = "macos"))]
pub fn watch(_: &wry::WebView, _: async_channel::Sender<Spot>) {}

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

    use super::{Spot, spot};

    const SCRIPT: &str = include_str!("pins.js");

    define_class!(
        // SAFETY: NSObject asks nothing of its subclasses, and `Heard` does not implement `Drop`.
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[ivars = Sender<Spot>]
        struct Heard;

        unsafe impl NSObjectProtocol for Heard {}

        unsafe impl WKScriptMessageHandler for Heard {
            #[unsafe(method(userContentController:didReceiveScriptMessage:))]
            fn did_receive(&self, _controller: &WKUserContentController, message: &WKScriptMessage) {
                let body = unsafe { message.body() };
                let text = body.downcast_ref::<NSString>().map(|t| t.to_string());
                if let Some(spot) = text.and_then(|t| spot(&t)) {
                    let _ = self.ivars().try_send(spot);
                }
            }
        }
    );

    impl Heard {
        fn new(tx: Sender<Spot>, mtm: MainThreadMarker) -> Retained<Self> {
            let this = Self::alloc(mtm).set_ivars(tx);
            unsafe { msg_send![super(this), init] }
        }
    }

    // Sends the spot of every click on the pages `web` loads from now on. Once for each web view, which keeps the
    // handler as long as it lives.
    pub fn watch(web: &wry::WebView, tx: Sender<Spot>) {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let heard = Heard::new(tx, mtm);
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
            manager.addScriptMessageHandler_contentWorld_name(
                ProtocolObject::from_ref(&*heard),
                &world,
                ns_string!("spot"),
            );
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
}
