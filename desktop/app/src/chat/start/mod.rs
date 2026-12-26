// The page of a new chat: the box in the middle, and under it where the chat works and how it starts, filled in as in
// the last chat of the project. Nothing is made until its words are sent.
mod more;
mod project;
pub mod rules;

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::component::menu::{DropdownMenu, PopupMenuItem};
use gpui_kit::component::{Side, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::composer::OpenMore;
use super::head::HEAD_H;
use super::transcript::timeline;
use super::{Composer, Transcript};
use crate::net::SavedSession;
use crate::protocol::Sending;
use crate::sidebar::Places;
use crate::store::{Changed, How, NEW, Store};
use crate::theme::{Colors, Theme, kit, tokens};
use rules::{Choice, PLACES, WAYS, chosen};

// The box with its side room.
const WIDE: Pixels = px(672.);
const ICON: Pixels = px(14.);

pub struct Start {
    store: Entity<Store>,
    composer: Entity<Composer>,
    // The projects stand open under their button, and what is typed over them.
    listing: bool,
    query: Entity<InputState>,
    places: Places,
    // By which the projects were used last.
    chats: Vec<SavedSession>,
    // Permission and how it writes, of the chat it stands open for. A chat that runs has it too.
    more: Option<String>,
    more_keys: FocusHandle,
    _subs: Vec<Subscription>,
}

impl Start {
    pub fn new(store: Entity<Store>, composer: Entity<Composer>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let query = cx.new(|cx| InputState::new(window, cx).placeholder("Search projects"));
        let subs = vec![
            cx.subscribe(&store, |s, store, changed: &Changed, cx| {
                let fresh = store.read(cx).fresh();
                if fresh.is_none_or(|f| f.starting.is_some()) {
                    s.listing = false;
                }
                if s.more.is_some() && s.more != key(store.read(cx)) {
                    s.more = None;
                }
                if changed.all || s.more.is_some() {
                    cx.notify();
                }
            }),
            cx.subscribe_in(&composer, window, |s, _, _: &OpenMore, window, cx| {
                s.open_more(window, cx)
            }),
            cx.subscribe_in(&query, window, |s, _, e: &InputEvent, window, cx| match e {
                InputEvent::Change => cx.notify(),
                InputEvent::PressEnter { .. } => s.pick_first(window, cx),
                _ => {}
            }),
        ];
        Self {
            store,
            composer,
            listing: false,
            query,
            places: Places::default(),
            chats: Vec::new(),
            more: None,
            more_keys: cx.focus_handle(),
            _subs: subs,
        }
    }

    fn open_more(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        (self.more, self.listing) = (key(self.store.read(cx)), false);
        self.more_keys.focus(window, cx);
        cx.notify();
    }

    // Closes what is open; the words have the keys again.
    fn close(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        (self.more, self.listing) = (None, false);
        self.composer.update(cx, |c, cx| c.focus(window, cx));
        cx.notify();
    }

    pub fn more_open(&self) -> bool {
        self.more.is_some()
    }

    pub fn bridge_state(&self, cx: &App) -> serde_json::Value {
        let Some(f) = self.store.read(cx).fresh() else {
            return serde_json::Value::Null;
        };
        serde_json::json!({
            "project": f.cwd,
            "copy": f.copy(),
            "how": f.how(),
            "starting": f.starting,
            "failed": f.failed,
            "projects": self.listing.then(|| self.shown(cx).into_iter().map(|r| r.name.clone()).collect::<Vec<_>>()),
            "more": self.more_open(),
        })
    }

    // A choice with a menu of two-line rows.
    fn menu(
        &self,
        id: &'static str,
        icon: &'static str,
        choices: &'static [Choice],
        now: &'static str,
        pick: fn(&'static str) -> How,
        cx: &App,
    ) -> impl IntoElement + use<> {
        let c = &Theme::of(cx).c;
        let (store, muted) = (self.store.clone(), c.fg_muted);
        let field = self.composer.read(cx).field(cx);
        trigger(id, icon, chosen(choices, now).label, c).dropdown_menu_with_anchor(Anchor::TopLeft, move |m, _, _| {
            let m = m.action_context(field.clone()).min_w(px(260.)).check_side(Side::Right);
            choices.iter().fold(m, |m, choice| {
                let store = store.clone();
                m.item(
                    PopupMenuItem::element(move |_, _| two_lines(choice, muted))
                        .accessibility_label(choice.label)
                        .checked(choice.value == now)
                        .on_click(move |_, _, cx| store.update(cx, |s, cx| s.choose(pick(choice.value), cx))),
                )
            })
        })
    }
}

// The chat More is about, None for one that only starts.
fn key(store: &Store) -> Option<String> {
    match store.fresh() {
        Some(f) if f.starting.is_some() => None,
        Some(_) => Some(NEW.to_owned()),
        None => Some(store.chat_id().to_owned()),
    }
}

fn two_lines(choice: &Choice, muted: Hsla) -> Div {
    div()
        .flex()
        .flex_col()
        .flex_1()
        .py(tokens::SPACE_4)
        .child(choice.label)
        .child(div().text_color(muted).child(choice.about))
}

fn trigger(id: &'static str, icon: &'static str, label: impl Into<SharedString>, c: &Colors) -> Button {
    Button::new(id)
        .ghost()
        .small()
        .text_color(c.fg_muted)
        .child(kit::icon(icon, ICON, c.fg_muted))
        .child(
            div()
                .max_w(px(220.))
                .truncate()
                .text_size(tokens::TEXT_SMALL)
                .child(label.into()),
        )
}

impl Render for Start {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let store = self.store.read(cx);
        let Some(f) = store.fresh() else {
            return div().children(self.more_open().then(|| self.sheet(&c, window, cx)));
        };
        let (copies, place) = (f.info.copies, if f.copy() { "copy" } else { "project" });
        let way = chosen(WAYS, f.how().start.as_deref().unwrap_or("now")).value;
        let name = rules::name(&f.cwd).to_owned();
        let failed = f.failed.as_ref().map(|why| {
            let retry = kit::button("start-again", "Retry", &c).on_click(cx.listener(|s, _, window, cx| {
                s.composer.update(cx, |b, cx| b.start_again(window, cx));
            }));
            div()
                .flex()
                .items_center()
                .justify_between()
                .gap(tokens::SPACE_12)
                .px(tokens::SPACE_12)
                .py(tokens::SPACE_8)
                .rounded(px(10.))
                .bg(c.field)
                .text_size(tokens::TEXT_SMALL)
                .child(
                    div()
                        .flex()
                        .min_w_0()
                        .items_center()
                        .gap(tokens::SPACE_8)
                        .text_color(c.fg_muted)
                        .child(kit::icon("error", px(16.), c.err))
                        .child(
                            div()
                                .min_w_0()
                                .child(format!("Not started: {why}. Your words are kept.")),
                        ),
                )
                .child(retry)
        });
        let project =
            trigger("start-project", "folder", name, &c).on_click(cx.listener(|s, _, window, cx| s.list(window, cx)));
        let row = div()
            .flex()
            .flex_wrap()
            .gap(tokens::SPACE_4)
            .px(tokens::SPACE_6)
            .child(
                div()
                    .relative()
                    .child(project)
                    .children(self.listing.then(|| self.projects(&c, window, cx))),
            )
            .when(copies, |d| {
                let pick = |v: &str| How {
                    place: Some(v.into()),
                    ..How::default()
                };
                d.child(self.menu("start-place", "git-branch", PLACES, place, pick, cx))
            })
            .child({
                let pick = |v: &str| How {
                    start: Some(v.into()),
                    ..How::default()
                };
                self.menu("start-way", "play", WAYS, way, pick, cx)
            })
            .child(
                trigger("start-more", "settings-gear", "More", &c)
                    .on_click(cx.listener(|s, _, window, cx| s.open_more(window, cx))),
            );
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .px(tokens::SPACE_16)
            .children(failed)
            .child(row)
            .children(self.more_open().then(|| self.sheet(&c, window, cx)))
    }
}

impl Transcript {
    // The page of a new chat, or while its words are on their way what the chat looks like with them.
    pub(super) fn new_page(&mut self, starting: Option<&str>, c: &Colors, cx: &mut Context<Self>) -> Div {
        if self.composer.update(cx, |b, cx| b.put_away(false, cx)) {
            self.box_.stale();
        }
        let page = div().flex().flex_col().size_full().bg(c.surf_bg);
        let Some(words) = starting else {
            self.wide = self.room.min(WIDE);
            self.composer.update(cx, |b, cx| b.stand_in(self.wide, cx));
            return page.justify_center().child(
                div()
                    .flex()
                    .flex_col()
                    .flex_none()
                    .w(self.wide)
                    .mx_auto()
                    .child(
                        div()
                            .pb(px(10.))
                            .text_center()
                            .text_size(px(24.))
                            .line_height(px(32.))
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(c.fg_strong)
                            .child("What should it do?"),
                    )
                    .child(self.box_.element(self.wide))
                    .child(self.start.clone()),
            );
        };
        self.wide = self.room.min(tokens::CHAT_W);
        self.composer.update(cx, |b, cx| b.stand_in(self.wide, cx));
        let said = div()
            .flex()
            .flex_col()
            .w(self.wide)
            .mx_auto()
            .px(tokens::SPACE_16)
            .child(timeline::user(words, false, Sending::Taken, None, c))
            .child(
                div()
                    .text_size(tokens::TEXT_READING)
                    .text_color(c.fg_muted)
                    .child("Starting"),
            );
        page.child(
            div()
                .flex()
                .flex_none()
                .items_center()
                .h(HEAD_H)
                .px(tokens::SPACE_16)
                .border_b_1()
                .border_color(c.border)
                .text_size(tokens::TEXT_BODY)
                .font_weight(FontWeight::MEDIUM)
                .text_color(c.fg_strong)
                .child("New chat"),
        )
        .child(div().flex_1().min_h_0().overflow_hidden().child(said))
        .child(div().w(self.wide).mx_auto().child(self.box_.element(self.wide)))
    }
}
