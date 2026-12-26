// One sketch of a task over its whole page: the page itself in a web view that can be zoomed and moved, not a picture of
// it. A click pins a note there (`refine.rs`). The web view is native and paints over everything, so it goes away while
// a menu or another page is on show, and the notes and their field stand under it.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::pictures::Page;
use super::task::{Key, TaskPage};
use crate::design::pins::Spot;
use crate::design::preview::{Closing, Doc, Preview};
use crate::theme::kit::Tip as _;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

// How much a click on plus zooms.
const ZOOM: f64 = 1.25;

// What the web view holds.
#[derive(Clone, Debug, PartialEq)]
pub struct Held {
    page: Page,
    phone: bool,
    dark: bool,
}

impl TaskPage {
    pub(super) fn open_larger(&mut self, key: &Key, window: &mut Window, cx: &mut Context<Self>) {
        self.larger = Some(key.clone());
        // It opens fitted to the page again.
        self.held = None;
        self.focus_page(window, cx);
        cx.notify();
    }

    pub(super) fn close_larger(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.larger = None;
        self.hide(cx);
        self.focus_page(window, cx);
        cx.notify();
    }

    // For Back and Forward.
    pub fn larger(&self) -> Option<&Key> {
        self.larger.as_ref()
    }

    pub fn set_larger(&mut self, key: Option<Key>, window: &mut Window, cx: &mut Context<Self>) {
        match key {
            Some(key) if self.larger.as_ref() != Some(&key) => self.open_larger(&key, window, cx),
            None if self.larger.is_some() => self.close_larger(window, cx),
            _ => {}
        }
    }

    // From the Board: it shows, and nothing lies over it.
    pub fn set_shown(&mut self, clear: bool, cx: &mut Context<Self>) {
        self.clear = clear;
        if !clear {
            self.hide(cx);
        }
        cx.notify();
    }

    fn hide(&mut self, cx: &mut Context<Self>) {
        if std::mem::take(&mut self.shows)
            && let Some(preview) = &self.preview
        {
            preview.update(cx, |p, cx| p.hide(cx));
        }
    }

    // The page the web view should show now.
    fn page_now(&self, cx: &App) -> Option<Held> {
        let key = self.larger.as_ref().filter(|_| self.clear && !self.covered)?;
        let (page, phone, _) = self.page_of(key)?;
        matches!(self.pictures.read(cx).page(&page), Some(Ok(_))).then(|| Held {
            page,
            phone,
            dark: Theme::of(cx).dark,
        })
    }

    // Brings the web view in line with the page after this draw.
    pub(super) fn follow_larger(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        // A menu takes the keys while it is open.
        self.covered = window.context_stack().iter().any(|k| k.contains("PopupMenu"));
        let now = self.page_now(cx);
        let stale = match &now {
            Some(_) => !self.shows || now != self.held || self.pins_now() != self.refine.pins,
            None => self.shows,
        };
        if stale {
            cx.defer_in(window, |p, window, cx| p.sync(window, cx));
        }
    }

    fn sync(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(now) = self.page_now(cx) else {
            return self.hide(cx);
        };
        let Some(Ok(html)) = self.pictures.read(cx).page(&now.page).cloned() else {
            return;
        };
        let preview = match &self.preview {
            Some(preview) => preview.clone(),
            None => {
                let preview = cx.new(Preview::with_zoom);
                cx.subscribe_in(&preview, window, |p, _, _: &Closing, window, cx| {
                    p.close_larger(window, cx);
                })
                .detach();
                cx.subscribe_in(&preview, window, |p, _, spot: &Spot, window, cx| {
                    p.pin(spot, window, cx)
                })
                .detach();
                self.preview = Some(preview.clone());
                preview
            }
        };
        let same = self.held.as_ref() == Some(&now);
        let loaded = preview.update(cx, |p, cx| {
            if same {
                p.show(cx);
                return Ok(());
            }
            p.device = if now.phone { "phone" } else { "desktop" };
            let doc = Doc {
                html: &html,
                theme: if now.dark { "dark" } else { "light" },
                state: Some("filled"),
            };
            p.load(&doc, window, cx)
        });
        if let Err(e) = loaded {
            log::warn!("sketch: {e}");
            self.larger = None;
            self.note = Some("The sketch cannot be shown larger on this Mac".into());
            return cx.notify();
        }
        self.held = Some(now);
        self.shows = true;
        let pins = self.pins_now();
        self.refine.pins.clone_from(&pins);
        preview.update(cx, |p, cx| p.set_pins(pins, cx));
        cx.notify();
    }

    fn zoom(&self, by: f64, cx: &App) {
        if let Some(preview) = &self.preview {
            preview.read(cx).zoom_by(by, cx);
        }
    }

    // The buttons that Larger has in the bar of its sketch.
    pub(super) fn zoom_el(&self, c: &Colors, cx: &mut Context<Self>) -> [Stateful<Div>; 3] {
        [
            kit::icon_button("larger-out", "Zoom out", "remove", c)
                .tip("Zoom out")
                .on_click(cx.listener(|p, _, _, cx| p.zoom(1. / ZOOM, cx))),
            kit::icon_button("larger-in", "Zoom in", "add", c)
                .tip("Zoom in")
                .on_click(cx.listener(|p, _, _, cx| p.zoom(ZOOM, cx))),
            kit::icon_button("larger-close", "Close", "close", c)
                .debug_selector(|| "larger-close".into())
                .tip("Close")
                .on_click(cx.listener(|p, _, window, cx| p.close_larger(window, cx))),
        ]
    }

    // None when the sketch is not in the task any more.
    pub(super) fn larger_el(&self, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let key = self.larger.as_ref()?;
        let at = self.place_of(key, cx)?;
        let bar = self.bar_el(at, key, true, c, cx);
        let page = div()
            .flex_1()
            .min_h_0()
            .p(tokens::SPACE_16)
            .children(self.preview.clone());
        Some(
            div()
                .flex()
                .flex_col()
                .size_full()
                .bg(c.surf_bg)
                .child(bar)
                .child(page)
                .children(self.change_el(at, key, c, cx)),
        )
    }
}
