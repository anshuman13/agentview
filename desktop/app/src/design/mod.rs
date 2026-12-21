// The Design page, the design system site in the window: an overview, the guidelines from `docs/design`, the tokens
// in both themes and the shared view pieces with live demos.
mod components;
pub mod guides;
pub mod swatches;
#[cfg(test)]
mod tests;
mod view;

use gpui_kit::component::input::InputState;
use gpui_kit::*;
use serde_json::{Value, json};

pub use components::COMPONENTS;
use guides::GUIDES;
use swatches::TOKEN_GROUPS;

pub struct NavPage {
    pub slug: &'static str,
    pub name: &'static str,
    pub summary: &'static str,
}

// The nav groups in order: Guidelines, Tokens, Components.
pub fn nav() -> Vec<(&'static str, Vec<NavPage>)> {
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
    ]
}

pub struct Design {
    pub focus: FocusHandle,
    // The open page's slug, "" for the overview.
    pub slug: &'static str,
    pub seg: &'static str,
    pub checked: bool,
    pub switched: bool,
    pub field: Entity<InputState>,
    scroll: ScrollHandle,
}

impl Design {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        Self {
            focus: cx.focus_handle(),
            slug: "",
            seg: components::SEG_OPTIONS[0].0,
            checked: true,
            switched: false,
            field: cx.new(|cx| InputState::new(window, cx).placeholder("Search tasks")),
            scroll: ScrollHandle::new(),
        }
    }

    pub fn open(&mut self, slug: &'static str, cx: &mut Context<Self>) {
        self.slug = slug;
        self.scroll.set_offset(point(px(0.), px(0.)));
        cx.notify();
    }

    pub fn bridge_state(&self) -> Value {
        json!({
            "page": self.slug,
            "pages": nav().iter().flat_map(|(_, p)| p.iter().map(|p| p.slug)).collect::<Vec<_>>(),
        })
    }
}
