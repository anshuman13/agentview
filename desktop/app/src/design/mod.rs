// The Design page, the design system site in the window: an overview, the guidelines from `docs/design`, the tokens
// in both themes and the shared view pieces with live demos. The nav has a search field; Up and Down move over it, Enter
// opens. A narrow window shows either the overview or a page, not the nav beside it.
// `preview.rs`, `camera.rs`, `pins.rs`, `notes.rs` and `step/` are not part of that page: they show the HTML an agent
// drew, make a picture of it, tell where it was clicked and list the notes pinned on it, and `step/` is the design of a
// build beside its chat.
pub mod camera;
mod charts;
mod components;
mod demos;
mod examples;
pub mod guides;
pub mod notes;
pub mod pins;
pub mod preview;
mod rules;
pub mod step;
pub mod swatches;
#[cfg(test)]
mod tests;
mod view;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::*;
use serde_json::{Value, json};

pub use components::{COMPONENTS, HELPERS};
use guides::GUIDES;
use rules::{filter, step};
use swatches::TOKEN_GROUPS;

use crate::page_text::PageText;
use crate::shell::history::{Spot, Top};
use crate::theme::chart;
use crate::theme::in_view::Reveal;

actions!(design, [NextPage, PrevPage, OpenPage, FocusSearch, Back]);

// The nav, or the overview in a narrow window. The search field is inside it, so Enter and letters are left to that.
const NAV: &str = "DesignNav";
const NAV_ONLY: &str = "DesignNav && !Input";
// A page in a narrow window.
const PAGE: &str = "DesignPage";

pub fn init(cx: &mut App) {
    cx.bind_keys([
        KeyBinding::new("down", NextPage, Some(NAV)),
        KeyBinding::new("up", PrevPage, Some(NAV)),
        KeyBinding::new("enter", OpenPage, Some(NAV_ONLY)),
        KeyBinding::new("/", FocusSearch, Some(NAV_ONLY)),
        KeyBinding::new("escape", Back, Some(NAV)),
        KeyBinding::new("escape", Back, Some(PAGE)),
    ]);
}

#[derive(Clone, Copy)]
pub struct NavPage {
    pub slug: &'static str,
    pub name: &'static str,
    pub summary: &'static str,
}

pub type NavGroup = (&'static str, Vec<NavPage>);

// The nav groups in order.
pub fn nav() -> Vec<NavGroup> {
    let page = |slug, name, summary| NavPage { slug, name, summary };
    vec![
        (
            "Guidelines",
            GUIDES.iter().map(|g| page(g.slug, g.name, g.summary)).collect(),
        ),
        (
            "Tokens",
            TOKEN_GROUPS.iter().map(|g| page(g.slug, g.name, g.summary)).collect(),
        ),
        (
            "Components",
            COMPONENTS.iter().map(|c| page(c.slug, c.name, c.summary)).collect(),
        ),
        (
            "Other pages",
            HELPERS.iter().map(|c| page(c.slug, c.name, c.summary)).collect(),
        ),
    ]
}

pub struct Design {
    pub focus: FocusHandle,
    // The width beside the sidebar, from the shell.
    pub room: Pixels,
    // The open page's slug, "" for the overview.
    pub slug: &'static str,
    search: Entity<InputState>,
    // The query the cursor was last set for.
    searched: String,
    // The nav row the keys are on, none until they move it.
    cursor: Option<&'static str>,
    reveal: Reveal,
    // The name copied last on this page.
    copied: Option<&'static str>,
    scroll: ScrollHandle,
    // The demos' state.
    pressed: Option<&'static str>,
    seg: &'static str,
    on: bool,
    field: Entity<InputState>,
    charts: [Entity<chart::Cursor>; charts::EXAMPLES],
    _sub: Subscription,
}

impl Design {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Search pages"));
        let sub = cx.subscribe_in(&search, window, |d, _, ev: &InputEvent, window, cx| match ev {
            // Enter sends a Change too, with the same text.
            InputEvent::Change if d.query(cx) != d.searched => {
                d.searched = d.query(cx);
                let first = d.slugs(cx).first().copied();
                d.cursor = first.filter(|_| !d.query(cx).is_empty());
                d.reveal.ask();
                cx.notify();
            }
            InputEvent::PressEnter { .. } => {
                d.open_cursor(cx);
                // The field is not on a narrow window's page.
                if d.narrow() && !d.slug.is_empty() {
                    d.focus.focus(window, cx);
                }
            }
            InputEvent::Change | InputEvent::Focus | InputEvent::Blur => cx.notify(),
        });
        Self {
            focus: cx.focus_handle(),
            room: px(0.),
            slug: "",
            search,
            searched: String::new(),
            cursor: None,
            reveal: Reveal::default(),
            copied: None,
            scroll: ScrollHandle::new(),
            pressed: None,
            seg: demos::SEG_OPTIONS[0].0,
            on: true,
            field: cx.new(|cx| InputState::new(window, cx).placeholder("Search tasks")),
            charts: std::array::from_fn(|_| chart::cursor(cx)),
            _sub: sub,
        }
    }

    pub fn open(&mut self, slug: &'static str, cx: &mut Context<Self>) {
        self.slug = slug;
        self.cursor = None;
        self.copied = None;
        self.pressed = None;
        self.scroll.set_offset(point(px(0.), px(0.)));
        cx.notify();
    }

    fn query(&self, cx: &App) -> String {
        self.search.read(cx).value().trim().to_string()
    }

    fn shown(&self, cx: &App) -> Vec<NavGroup> {
        filter(nav(), &self.query(cx))
    }

    // The nav's rows in order; the overview is left out of a search, and of the list on the overview itself.
    fn slugs(&self, cx: &App) -> Vec<&'static str> {
        let home = (self.query(cx).is_empty() && !self.narrow()).then_some("");
        let pages = self.shown(cx).into_iter().flat_map(|(_, p)| p).map(|p| p.slug);
        home.into_iter().chain(pages).collect()
    }

    fn go(&mut self, down: bool, cx: &mut Context<Self>) {
        self.cursor = step(&self.slugs(cx), self.cursor.or(Some(self.slug)), down);
        self.reveal.ask();
        cx.notify();
    }

    fn open_cursor(&mut self, cx: &mut Context<Self>) {
        if let Some(slug) = self.cursor {
            self.open(slug, cx);
        }
    }

    // Escape clears the search first when it is on screen, then goes to the overview.
    fn back(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let alone = self.narrow() && !self.slug.is_empty();
        if alone || self.query(cx).is_empty() {
            self.open("", cx);
        } else {
            self.search.update(cx, |i, cx| i.set_value("", window, cx));
            self.searched.clear();
            self.cursor = None;
            cx.notify();
        }
    }

    fn copy(&mut self, name: &'static str, cx: &mut Context<Self>) {
        cx.write_to_clipboard(ClipboardItem::new_string(name.to_string()));
        self.copied = Some(name);
        cx.notify();
    }

    // What shows, for Back and Forward.
    pub fn place(&self) -> Spot {
        let top = Top::of(&self.scroll);
        if self.slug.is_empty() {
            Spot::new(&[], top)
        } else {
            Spot::new(&[self.slug], top)
        }
    }

    pub fn go_to(&mut self, spot: &Spot, _: &mut Window, cx: &mut Context<Self>) -> bool {
        let slug = match spot.parts().as_slice() {
            [] => "",
            [slug] => {
                let known = nav().into_iter().flat_map(|(_, pages)| pages).find(|p| p.slug == *slug);
                let Some(page) = known else {
                    return false;
                };
                page.slug
            }
            _ => return false,
        };
        if self.slug != slug {
            self.open(slug, cx);
        }
        spot.top.put(&self.scroll);
        cx.notify();
        true
    }

    // What a chat reads of it.
    pub fn page_text(&self) -> PageText {
        let page = PageText::new("Design system");
        let pages = nav().into_iter().flat_map(|(_, pages)| pages);
        match pages.into_iter().find(|p| p.slug == self.slug) {
            Some(p) => page.on(p.name).line(p.summary),
            None => page,
        }
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        json!({
            "page": self.slug,
            "pages": self.slugs(cx),
            "query": self.query(cx),
            "cursor": self.cursor,
            "copied": self.copied,
            "pressed": self.pressed,
            "seg": self.seg,
            "on": self.on,
            "narrow": self.narrow(),
        })
    }
}
