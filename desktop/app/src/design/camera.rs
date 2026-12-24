// A picture of a page an agent drew, for the places where a web view cannot stand: several in a list, or in something
// that scrolls. One web view outside the window lays the page out at the size of its device, behind the same guards as
// `Preview`, and WebKit takes a snapshot of it.
use async_channel::{Receiver, Sender, bounded, unbounded};
use gpui_kit::Window;
use wry::dpi::{LogicalPosition, LogicalSize};

use super::preview::device_size;
use crate::sketches::rules::sketch_doc;

// Far enough left of the window that no part of it shows.
const AWAY: f64 = -20_000.;
// How wide a picture is made, in points: sharp at the largest size a page shows it.
const WIDTH: f64 = 680.;
const FAILED: &str = "The drawing cannot be shown on this Mac";

#[derive(Debug, Clone, PartialEq)]
pub struct Drawing {
    pub html: String,
    // "desktop" or "phone".
    pub device: &'static str,
    pub dark: bool,
    // "filled", "empty", "loading" or "failed".
    pub state: String,
}

type Shot = Result<Vec<u8>, String>;

pub struct Camera {
    web: wry::WebView,
    loaded: Receiver<()>,
}

impl Camera {
    pub fn new(window: &Window) -> wry::Result<Self> {
        let (tx, loaded) = unbounded();
        let web = wry::WebViewBuilder::new()
            .with_bounds(away("desktop"))
            .with_focused(false)
            .with_on_page_load_handler(move |event, _| {
                if matches!(event, wry::PageLoadEvent::Finished) {
                    let _ = tx.try_send(());
                }
            })
            .build_as_child(window)?;
        Ok(Self { web, loaded })
    }

    // The page as a PNG. One at a time: the next one takes the place of the page.
    pub async fn take(&self, page: &Drawing) -> Shot {
        while self.loaded.try_recv().is_ok() {}
        let theme = if page.dark { "dark" } else { "light" };
        let html = sketch_doc(&page.html, theme, Some(&page.state));
        self.web.set_bounds(away(page.device)).map_err(|e| failed(&e))?;
        self.web.load_html(&html).map_err(|e| failed(&e))?;
        self.loaded.recv().await.map_err(|e| failed(&e))?;
        let (tx, shot) = bounded(1);
        snapshot(&self.web, WIDTH.min(f64::from(device_size(page.device).0)), tx);
        shot.recv().await.map_err(|e| failed(&e))?
    }
}

fn failed(e: &dyn std::fmt::Display) -> String {
    log::warn!("drawing: {e}");
    FAILED.to_owned()
}

fn away(device: &str) -> wry::Rect {
    let (w, h) = device_size(device);
    wry::Rect {
        position: LogicalPosition::new(AWAY, 0.).into(),
        size: LogicalSize::new(f64::from(w), f64::from(h)).into(),
    }
}

#[cfg(not(target_os = "macos"))]
fn snapshot(_: &wry::WebView, _: f64, tx: Sender<Shot>) {
    let _ = tx.try_send(Err(FAILED.to_owned()));
}

#[cfg(target_os = "macos")]
fn snapshot(web: &wry::WebView, width: f64, tx: Sender<Shot>) {
    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError, NSNumber};
    use objc2_web_kit::WKSnapshotConfiguration;
    use wry::WebViewExtMacOS as _;

    fn png(image: &NSImage) -> Option<Vec<u8>> {
        let bitmap = NSBitmapImageRep::imageRepWithData(&*image.TIFFRepresentation()?)?;
        // SAFETY: no properties are given, so none has a wrong type.
        let data =
            unsafe { bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) };
        data.map(|d| d.to_vec())
    }

    let Some(mtm) = MainThreadMarker::new() else { return };
    let done = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
        // SAFETY: WebKit gives an image or an error, which live as long as this call.
        let (image, error) = unsafe { (image.as_ref(), error.as_ref()) };
        if let Some(e) = error {
            log::warn!("drawing: {}", e.localizedDescription());
        }
        let _ = tx.try_send(image.and_then(png).ok_or_else(|| FAILED.to_owned()));
    });
    // SAFETY: on the main thread, and WebKit copies the block.
    unsafe {
        let how = WKSnapshotConfiguration::new(mtm);
        how.setSnapshotWidth(Some(&NSNumber::numberWithDouble(width)));
        web.webview()
            .takeSnapshotWithConfiguration_completionHandler(Some(&how), &done);
    }
}
