// The menu that a key or a chip opens over the page, for Move, how long a task takes and how it repeats. The keys return
// to where they were when it closes.
use gpui_kit::base::actions::SelectDown;
use gpui_kit::component::menu::PopupMenu;
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::theme::menu::{self, Entry};
use crate::theme::tokens;

// How far it stands from the head of the page, and from the foot over the bar of a selection.
const UNDER_HEAD: Pixels = tokens::H_BAR;
const OVER_BAR: Pixels = px(68.);

pub struct Choices {
    pub focus: FocusHandle,
    menu: Entity<PopupMenu>,
    labels: Vec<String>,
    // The one Enter takes, until the first frame marks it.
    at: Option<usize>,
    // Over the bar of a selection, which is at the foot.
    foot: bool,
    _closed: Subscription,
}

impl EventEmitter<DismissEvent> for Choices {}

impl Choices {
    pub fn new(entries: &[Entry], at: usize, foot: bool, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let back = window.focused(cx);
        let menu = PopupMenu::build(window, cx, |m, window, cx| {
            let m = back.into_iter().fold(m, PopupMenu::action_context);
            menu::fill(m, entries, window, cx)
        });
        let focus = menu.focus_handle(cx);
        focus.focus(window, cx);
        Self {
            focus,
            labels: entries.iter().map(|e| e.label.to_string()).collect(),
            at: Some(at),
            foot,
            _closed: cx.subscribe(&menu, |_, _, _: &DismissEvent, cx| cx.emit(DismissEvent)),
            menu,
        }
    }

    pub fn labels(&self) -> Vec<String> {
        self.labels.clone()
    }
}

impl Render for Choices {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if let Some(at) = self.at.take() {
            let focus = self.focus.clone();
            window.defer(cx, move |window, cx| {
                for _ in 0..=at {
                    focus.dispatch_action(&SelectDown, window, cx);
                }
            });
        }
        let menu = div().absolute().occlude().child(self.menu.clone());
        div().absolute().inset_0().child(if self.foot {
            menu.bottom(OVER_BAR).left(tokens::SPACE_32)
        } else {
            menu.top(UNDER_HEAD).right(tokens::SPACE_16)
        })
    }
}
