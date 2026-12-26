// Above the chat while it stands at a hit: the words, which hit it is, and the way to the next and the previous one. Also
// how the chat goes to a message.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::{Find, FindPage, GoTo};
use crate::chat::Transcript;
use crate::chat::transcript::place::row_near;
use crate::theme::kit::Tip as _;
use crate::theme::{Colors, Theme, kit, tokens};

actions!(find, [NextHit, PreviousHit, LeaveFind]);

const BAR: &str = "FindBar";
const WIDTH: Pixels = px(330.);
// With the space above it.
pub(in crate::chat) const BAR_H: Pixels = tokens::H_BAR;

pub fn init(cx: &mut App) {
    cx.bind_keys([
        KeyBinding::new("enter", NextHit, Some(BAR)),
        KeyBinding::new("shift-enter", PreviousHit, Some(BAR)),
        KeyBinding::new("escape", LeaveFind, Some(BAR)),
    ]);
}

impl FindPage {
    pub fn bar(&self, c: &Colors, cx: &Context<Self>) -> Option<Stateful<Div>> {
        let at = self.at.filter(|_| !self.open)?;
        let arrow = |id: &'static str, icon: &'static str, tip: &'static str, on: bool| {
            kit::icon_button(id, tip, icon, c)
                .debug_selector(|| id.into())
                .tip(tip)
                .on_click(cx.listener(move |f, _, _, cx| f.step(on, cx)))
        };
        let words = div()
            .id("find-words")
            .debug_selector(|| "find-words".into())
            .flex_1()
            .min_w_0()
            .truncate()
            .cursor_pointer()
            .child(self.asked.clone())
            .on_click(cx.listener(|f, _, window, cx| f.show(window, cx)));
        let bar = div()
            .id("find-bar")
            .debug_selector(|| "find-bar".into())
            .track_focus(&self.keys)
            .key_context(BAR)
            .on_action(cx.listener(|f, _: &NextHit, _, cx| f.step(true, cx)))
            .on_action(cx.listener(|f, _: &PreviousHit, _, cx| f.step(false, cx)))
            .on_action(cx.listener(|_, _: &LeaveFind, _, cx| cx.emit(Find::Leave)))
            // The clicks on it are not for the chat under it.
            .occlude()
            .absolute()
            .top(tokens::SPACE_8)
            .right(tokens::SPACE_16)
            .w(WIDTH)
            .max_w(relative(0.9))
            .flex()
            .items_center()
            .gap(tokens::SPACE_4)
            .py(tokens::SPACE_4)
            .pl(tokens::SPACE_12)
            .pr(tokens::SPACE_6)
            .rounded(tokens::R_CARD)
            .border_1()
            .border_color(c.border_strong)
            .bg(c.surf_overlay)
            .shadow_md()
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg)
            .child(kit::icon("search", tokens::ICON, c.fg_muted))
            .child(words)
            .child(
                div()
                    .flex_none()
                    .text_color(c.fg_muted)
                    .child(format!("{} of {}", at + 1, self.hits().len())),
            )
            .child(arrow("find-previous", "arrow-up", "Previous (⇧Enter)", false))
            .child(arrow("find-next", "arrow-down", "Next (Enter)", true))
            .child(
                kit::icon_button("find-close", "Close", "close", c)
                    .debug_selector(|| "find-close".into())
                    .tip("Close")
                    .on_click(cx.listener(|_, _, _, cx| cx.emit(Find::Leave))),
            );
        Some(bar)
    }
}

impl Transcript {
    pub fn open_find(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.empty(cx) {
            return;
        }
        self.waiting_page.update(cx, |p, cx| p.close(cx));
        self.work.update(cx, |w, cx| w.close(cx));
        self.changes.update(cx, |w, cx| w.close(cx));
        self.findings.update(cx, |w, cx| w.close(cx));
        self.find.update(cx, |f, cx| f.show(window, cx));
    }

    // Closes Find, also the bar, and gives the keys to the box.
    pub(in crate::chat) fn leave_find(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.find.update(cx, |f, cx| f.close(cx));
        self.take_keys(window, cx);
        self.unlight(cx);
    }

    // Opens the chat at a message. The part it is in loads alone when it is not there.
    pub(in crate::chat) fn go_to(&mut self, to: &GoTo, window: &mut Window, cx: &mut Context<Self>) {
        (self.seek, self.opens, self.sought) = (None, None, None);
        if to.query.is_some() {
            let keys = self.find.read(cx).keys.clone();
            keys.focus(window, cx);
        } else {
            self.take_keys(window, cx);
        }
        let there = self.store.update(cx, |s, cx| s.turn_to(&to.id, cx));
        let (id, at, query) = (to.id.clone(), to.at, to.query.clone());
        self.going = Some(cx.spawn(async move |this, cx| {
            let there = there.await;
            let _ = this.update(cx, |t, cx| {
                t.going = None;
                if there {
                    t.stand_at(&id, at, query, cx);
                } else {
                    t.find.update(cx, |f, cx| f.missed(cx));
                }
            });
        }));
    }

    // The message at the top, unless all of it is on screen.
    fn stand_at(&mut self, id: &str, at: i64, query: Option<String>, cx: &mut Context<Self>) {
        self.unfold(id, cx);
        let store = self.store.clone();
        let Some(ix) = row_near(&self.rows, store.read(cx).chats.shown(), id, at) else {
            return;
        };
        self.held = None;
        if query.is_none() || !self.in_full(ix, cx) {
            self.resized = true;
            self.scroller.update(cx, |s, cx| s.scroll_to_item(ix, cx));
        }
        self.unlight(cx);
        if let Some(query) = query {
            self.light_word(ix, query, cx);
        }
        cx.notify();
    }

    pub fn find_state(&self, cx: &App) -> Option<serde_json::Value> {
        self.find.read(cx).bridge_state(cx)
    }

    // The bar over the list.
    pub(in crate::chat) fn find_bar(&self, cx: &mut Context<Self>) -> Option<Stateful<Div>> {
        let c = Theme::of(cx).c;
        self.find.update(cx, |f, cx| f.bar(&c, cx))
    }
}
