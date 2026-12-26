// More: what the chat may do without asking, and how it writes.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Start;
use super::rules::{Choice, PERMISSIONS, STYLES, permitted};
use crate::chat::head::permission;
use crate::store::How;
use crate::theme::{Colors, kit, tokens};
use tilework_gpui::{Button, Modal};

impl Start {
    fn group(
        &self,
        title: &'static str,
        choices: &'static [Choice],
        on: Option<&'static str>,
        pick: fn(&'static str) -> How,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Div {
        let rows = choices.iter().map(|choice| {
            let on = on == Some(choice.value);
            div()
                .id(choice.value)
                .flex()
                .gap(tokens::SPACE_12)
                .px(tokens::SPACE_12)
                .py(tokens::SPACE_8)
                .rounded(tokens::R_CARD)
                .border_1()
                .border_color(if on { c.primary } else { c.border_card })
                .cursor_pointer()
                .hover(|d| d.bg(c.card_hover))
                .child(kit::pick_mark(on, false, c))
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .min_w_0()
                        .child(div().font_weight(FontWeight::MEDIUM).child(choice.label))
                        .child(div().text_color(c.fg_muted).child(choice.about)),
                )
                .on_click(cx.listener(move |s, _, _, cx| {
                    s.store.update(cx, |s, cx| s.settle(pick(choice.value), cx));
                }))
        });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .child(
                div()
                    .text_size(tokens::TEXT_BODY)
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(title),
            )
            .children(rows)
    }

    pub(super) fn sheet(&self, c: &Colors, cx: &Context<Self>) -> impl IntoElement + use<> {
        let store = self.store.read(cx);
        let (how, session) = (store.box_how(), store.box_session());
        let may = permission(how.mode.as_deref(), how.review == Some(true));
        let may = PERMISSIONS.iter().find(|p| p.value == may).map(|p| p.value);
        // Codex and OpenRouter's own agent have no writing styles.
        let plain = session.provider.as_deref() == Some("codex")
            || session.rest.get("runtime").is_some_and(|r| r == "openrouter-native");
        let style = how.style.as_deref().unwrap_or(STYLES[0].value);
        let style = STYLES.iter().find(|s| s.value == style).map(|s| s.value);
        let permissions = self.group("Permission", PERMISSIONS, may, permitted, c, cx);
        let styles = (!plain).then(|| {
            let pick = |v: &'static str| How {
                style: Some(v.into()),
                ..How::default()
            };
            self.group("How it writes", STYLES, style, pick, c, cx)
        });
        let close = cx.listener(|s, _, window, cx| s.close(window, cx));
        let done = cx.listener(|s, _, window, cx| s.close(window, cx));
        let body = div()
            .track_focus(&self.more_keys)
            .on_key_down(cx.listener(|s, e: &KeyDownEvent, window, cx| {
                if s.more_keys.is_focused(window) && e.keystroke.key == "enter" && !e.is_held {
                    s.close(window, cx);
                }
            }))
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .text_size(tokens::TEXT_SMALL)
            .child(permissions)
            .children(styles);
        Modal::new("start-sheet", "More choices", close)
            .focus(&self.more_keys)
            .child(body)
            .button(Button::new("start-done", "Done").primary().on_click(done))
    }
}
