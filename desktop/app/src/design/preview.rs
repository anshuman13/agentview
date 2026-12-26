// An HTML page an agent drew, in a web view that runs none of its scripts and loads nothing from outside (`sketch_doc`).
// It is laid out at the size of its device and scaled to fit. The Sketches page and the Design step of a build show it.
// The web view is native and paints over GPUI content in its bounds, so `hide` it whenever its page is not on show.
use std::sync::{Arc, Mutex};

use async_channel::Sender;
use gpui_kit::prelude::*;
use gpui_kit::*;
use gpui_webview::WebView;
use serde_json::Value;

use super::pins::{self, Heard, Look, Pin, Spot, Turned};
use crate::page_picture;
use crate::sketches::rules::sketch_doc;
use crate::theme::tokens;
use crate::theme::{Theme, hex};

// The sizes a page is laid out at.
const DESKTOP: (f32, f32) = (1280., 800.);
const PHONE: (f32, f32) = (390., 844.);
// A pin's size on screen, however far the page is scaled.
const PIN: f64 = 22.;
// What the document reports once loaded, for the test bridge: a native view is not in `shot`.
const PROBE: &str = "JSON.stringify({theme: document.documentElement.dataset.theme, w: innerWidth, h: innerHeight, text: (document.body && document.body.innerText || '').slice(0, 60)})";

pub struct Doc<'a> {
    pub html: &'a str,
    // "light" or "dark".
    pub theme: &'a str,
    // The state a design shows, "filled", "empty", "loading" or "failed"; none leaves it to the page.
    pub state: Option<&'a str>,
}

pub struct Preview {
    // "desktop" or "phone".
    pub device: &'static str,
    web: Option<Entity<WebView>>,
    stage: Size<Pixels>,
    probe: Arc<Mutex<Option<String>>>,
    // What its pages tell, none for a preview that only shows.
    spots: Option<Sender<Heard>>,
    pins: Vec<Pin>,
    // What the page shows of the pins, none until it has loaded.
    drawn: Option<(Vec<Pin>, Look)>,
    // Whether its pages can be zoomed and moved.
    zooms: bool,
}

// Escape was pressed in a page that can be zoomed.
pub struct Closing;

impl EventEmitter<Spot> for Preview {}
impl EventEmitter<Closing> for Preview {}
impl EventEmitter<Turned> for Preview {}

impl Default for Preview {
    fn default() -> Self {
        Self {
            device: "desktop",
            web: None,
            stage: Size::default(),
            probe: Arc::default(),
            spots: None,
            pins: Vec::new(),
            drawn: None,
            zooms: false,
        }
    }
}

impl Preview {
    // One where a click does nothing but emit its `Spot`, and that can show pins.
    pub fn with_spots(cx: &mut Context<Self>) -> Self {
        Self::hearing(false, cx)
    }

    // The same, whose pages are zoomed with a pinch, ⌘ and the wheel or `zoom_by`, and moved with a drag.
    pub fn with_zoom(cx: &mut Context<Self>) -> Self {
        Self::hearing(true, cx)
    }

    fn hearing(zooms: bool, cx: &mut Context<Self>) -> Self {
        let (tx, rx) = async_channel::unbounded();
        cx.spawn(async move |this, cx| {
            while let Ok(heard) = rx.recv().await {
                let told = this.update(cx, |p: &mut Self, cx| match heard {
                    Heard::Spot(spot) => cx.emit(spot),
                    Heard::Close => cx.emit(Closing),
                    Heard::Turn(to) => cx.emit(to),
                    Heard::Ready => {
                        p.drawn = Some(Default::default());
                        p.tell_fit(cx);
                        p.draw_pins(cx);
                    }
                    Heard::Zoom(by) => {
                        if let Some(web) = &p.web {
                            pins::magnify(web.read(cx).raw(), by);
                        }
                    }
                });
                if told.is_err() {
                    break;
                }
            }
        })
        .detach();
        Self {
            spots: Some(tx),
            zooms,
            ..Self::default()
        }
    }

    // Shows the document, also in place of itself in another state or theme. The web view is made on first use.
    pub fn load(&mut self, doc: &Doc, window: &mut Window, cx: &mut Context<Self>) -> wry::Result<()> {
        *self.probe.lock().unwrap() = None;
        self.drawn = None;
        let web = match &self.web {
            Some(web) => web.clone(),
            None => {
                let web = WebView::build(wry::WebViewBuilder::new(), window, cx)?;
                if let Some(tx) = &self.spots {
                    pins::watch(web.raw(), tx.clone(), self.zooms);
                }
                let web = cx.new(|_| web);
                self.web = Some(web.clone());
                web
            }
        };
        let theme = if doc.theme == "dark" {
            wry::Theme::Dark
        } else {
            wry::Theme::Light
        };
        if self.zooms {
            // Back to its fitted size: a page is never smaller than that.
            pins::magnify(web.read(cx).raw(), 0.);
        }
        let html = sketch_doc(doc.html, doc.theme, doc.state);
        web.update(cx, |w, _| {
            let _ = w.set_theme(theme);
            let _ = w.raw().load_html(&html);
            w.show();
        });
        cx.notify();
        Ok(())
    }

    pub fn hide(&mut self, cx: &mut Context<Self>) {
        *self.probe.lock().unwrap() = None;
        if let Some(web) = &self.web {
            web.update(cx, |w, _| w.hide());
        }
        cx.notify();
    }

    // Back from `hide`, with the document it had and where that was scrolled to.
    pub fn show(&mut self, cx: &mut Context<Self>) {
        if let Some(web) = &self.web {
            web.update(cx, |w, _| w.show());
        }
        cx.notify();
    }

    pub fn set_pins(&mut self, pins: Vec<Pin>, cx: &mut Context<Self>) {
        self.pins = pins;
        self.draw_pins(cx);
    }

    // Makes the page this many times larger, about the middle of the view.
    pub fn zoom_by(&self, by: f64, cx: &App) {
        if let Some(web) = &self.web {
            pins::run(web.read(cx).raw(), &format!("zoomBy({by})"));
        }
    }

    // One step further or back in the page, or `Turned` where it has none left.
    pub fn turn(&self, to: Turned, cx: &App) {
        if let Some(web) = &self.web {
            let by = if to == Turned::Next { 1 } else { -1 };
            pins::run(web.read(cx).raw(), &format!("turn({by})"));
        }
    }

    // How far the page is scaled to fit, which a drag has to know.
    fn tell_fit(&self, cx: &App) {
        if let Some(web) = self.web.as_ref().filter(|_| self.zooms && self.drawn.is_some()) {
            pins::run(web.read(cx).raw(), &format!("fitted({})", self.zoom()));
        }
    }

    // On a page that has loaded, when it shows other pins or shows them otherwise.
    fn draw_pins(&mut self, cx: &App) {
        let (Some(web), Some(drawn)) = (&self.web, &mut self.drawn) else {
            return;
        };
        let c = Theme::of(cx).c;
        let look = Look {
            size: PIN / f64::from(zoom(self.device, self.stage)),
            back: hex(c.accent),
            text: hex(c.surf_bg),
        };
        if drawn.0 != self.pins || (drawn.1 != look && !self.pins.is_empty()) {
            pins::show(web.read(cx).raw(), &self.pins, &look);
            *drawn = (self.pins.clone(), look);
        }
    }

    // The document as the page reports it, from the previous call: the next call has this one's answer.
    pub fn probe(&self, cx: &App) -> Option<Value> {
        let web = self.web.as_ref().filter(|w| w.read(cx).visible())?;
        let probe = self.probe.clone();
        let _ = web.read(cx).raw().evaluate_script_with_callback(PROBE, move |r| {
            *probe.lock().unwrap() = Some(r);
        });
        let got = self.probe.lock().unwrap().clone()?;
        // The answer is the script's value as JSON: a string holding the JSON the script made.
        serde_json::from_str::<String>(&got)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
    }

    pub fn zoom(&self) -> f32 {
        zoom(self.device, self.stage)
    }

    // The frame's size in the stage: the device's width (desktop fills the height), scaled down to fit.
    fn frame_size(&self) -> (Pixels, Pixels) {
        let w = frame_width(self.device, self.stage);
        if self.device == "phone" {
            (w, px(device_size(self.device).1 * self.zoom()))
        } else {
            (w, self.stage.height.max(px(1.)))
        }
    }
}

pub fn device_size(device: &str) -> (f32, f32) {
    if device == "phone" { PHONE } else { DESKTOP }
}

// How wide a page or a picture of this device is in a stage of that size.
pub fn frame_width(device: &str, stage: Size<Pixels>) -> Pixels {
    px(device_size(device).0 * zoom(device, stage))
}

// How far the page is scaled so the device fits the stage, at most 1; the page itself zooms by this.
fn zoom(device: &str, stage: Size<Pixels>) -> f32 {
    let (w, h) = device_size(device);
    let (sw, sh) = (f32::from(stage.width), f32::from(stage.height));
    if sw <= 0. {
        return 1.;
    }
    let fit = (sw / w).min(1.);
    if device == "phone" && sh > 0. {
        fit.min(sh / h)
    } else {
        fit
    }
}

impl Render for Preview {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let (w, h) = self.frame_size();
        let zoom = f64::from(self.zoom());
        if let Some(web) = &self.web
            && (web.read(cx).zoom() - zoom).abs() > 1e-3
        {
            let _ = web.read(cx).set_zoom(zoom);
            self.tell_fit(cx);
        }
        self.draw_pins(cx);
        if self.web.as_ref().is_some_and(|w| w.read(cx).visible()) {
            page_picture::web_view();
        }
        let view = cx.entity();
        div()
            .relative()
            .size_full()
            .child(
                canvas(
                    move |b, _, cx| {
                        if view.read(cx).stage == b.size {
                            return;
                        }
                        view.update(cx, |s, _| s.stage = b.size);
                        // After this draw: GPUI drops a call to draw again that comes during one.
                        let view = view.clone();
                        cx.defer(move |cx| view.update(cx, |_, cx| cx.notify()));
                    },
                    |_, _, _, _| {},
                )
                .absolute()
                .size_full(),
            )
            .child(
                div().flex().justify_center().size_full().child(
                    div()
                        .w(w)
                        .h(h)
                        .rounded(tokens::R_CONTROL)
                        .border_1()
                        .border_color(c.border)
                        .overflow_hidden()
                        .children(self.web.clone()),
                ),
            )
    }
}
