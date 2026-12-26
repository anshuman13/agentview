use gpui_kit::component::Sizable;
use gpui_kit::component::input::Input;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Setup;
use super::rules::{Kind, SetupRow, Step, where_to_open};
use crate::shell::frames;
use crate::theme::tokens::Colors;
use crate::theme::{kit, tokens};

fn said(text: impl Into<SharedString>, color: Hsla) -> Div {
    div().text_size(tokens::TEXT_SMALL).text_color(color).child(text.into())
}

fn line() -> Div {
    div().flex().flex_wrap().items_center().gap(tokens::SPACE_8)
}

impl Setup {
    // The row's button, and under it why the last press failed or the steps of its sign-in. `later` stands before the button
    // until it was pressed.
    pub fn act_el(&self, r: &SetupRow, later: Option<AnyElement>, c: &Colors, cx: &mut Context<Self>) -> Div {
        self.act_as(r, later, false, c, cx)
    }

    // The same beside a page's own main button.
    pub fn act_quiet(&self, r: &SetupRow, c: &Colors, cx: &mut Context<Self>) -> Div {
        self.act_as(r, None, true, c, cx)
    }

    fn act_as(&self, r: &SetupRow, later: Option<AnyElement>, quiet: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        frames::drew("setup", cx);
        let action = r.action.clone().filter(|a| a.kind != Kind::Unknown);
        let signs = action.as_ref().filter(|a| a.kind == Kind::SignIn);
        let steps = signs.and_then(|a| self.steps(&a.value, c, cx));
        let busy = self.busy.as_ref() == Some(&r.id);
        let why = self.failed.as_ref().filter(|f| f.0 == r.id);
        let id = r.id.clone();
        let press = match action {
            _ if busy && quiet => Some(kit::button("setup-do", "Working", c).bg(c.surf_bg).opacity(0.4)),
            _ if busy => Some(kit::primary_off("setup-do", "Working", "", c)),
            Some(a) if steps.is_none() => Some(
                if quiet {
                    kit::button("setup-do", a.label.clone(), c).bg(c.surf_bg)
                } else {
                    kit::primary("setup-do", a.label.clone(), "", c)
                }
                .debug_selector(|| "setup-do".into())
                .on_click(cx.listener(move |s, _, window, cx| s.act(&id, &a, window, cx))),
            ),
            _ => None,
        };
        let buttons = steps.is_none().then(|| line().children(later).children(press));
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .children(why.map(|f| said(f.1.clone(), c.err)))
            .children(steps)
            .children(buttons)
    }

    // The open sign-in of login `id`: what to do on its page, and the field for its code.
    pub fn steps(&self, id: &str, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let signing = self.signing.as_ref().filter(|s| s.id == id)?;
        let cancel = |label: &'static str| {
            kit::button("signin-cancel", label, c).on_click(cx.listener(|s, _, _, cx| s.cancel(cx)))
        };
        let again = |url: &str| {
            let url = url.to_owned();
            kit::button("signin-open", "Open page", c).on_click(move |_, _, cx| cx.open_url(&url))
        };
        let copy_link = |url: &str| {
            let url = url.to_owned();
            let label = if signing.copied { "Link copied" } else { "Copy link" };
            kit::button("signin-copy-link", label, c)
                .on_click(cx.listener(move |s, _, _, cx| s.copy_link(url.clone(), cx)))
        };
        let out = div().flex().flex_col().gap(tokens::SPACE_8);
        Some(match &signing.step {
            Step::Starting => out.child(
                line()
                    .child(said("Getting the sign-in page", c.fg_muted))
                    .child(cancel("Cancel")),
            ),
            Step::Paste { url, slot } => out
                .child(said(where_to_open(slot.as_deref()), c.fg_muted))
                .child(line().child(again(url)).child(copy_link(url)))
                .child(said("Then paste the code the page shows", c.fg_muted))
                .child(
                    line()
                        .child(div().flex_1().min_w(px(180.)).child(Input::new(&self.code).small()))
                        .child(
                            kit::primary("signin-send", "Send code", "check", c)
                                .on_click(cx.listener(|s, _, _, cx| s.send_code(cx))),
                        )
                        .child(cancel("Cancel")),
                ),
            Step::Type { url, code } => {
                let copied = code.clone();
                out.child(said(
                    if signing.not_yet {
                        "Not signed in yet. Type this code on the page, then check again"
                    } else {
                        "Type this code on the page that opened, then come back here"
                    },
                    c.fg_muted,
                ))
                .child(
                    line()
                        .child(
                            div()
                                .flex_1()
                                .min_w(px(120.))
                                .font_family(tokens::FONT_CODE)
                                .text_size(tokens::TEXT_HEADLINE)
                                .text_color(c.fg_strong)
                                .child(code.clone()),
                        )
                        .child(kit::button("signin-copy", "Copy code", c).on_click(move |_, _, cx| {
                            cx.write_to_clipboard(ClipboardItem::new_string(copied.clone()));
                        }))
                        .child(again(url))
                        .child(copy_link(url))
                        .child(
                            kit::button("signin-check", "Check", c)
                                .on_click(cx.listener(|s, _, _, cx| s.check_sign_in(true, cx))),
                        )
                        .child(cancel("Cancel")),
                )
            }
            Step::Checking => out.child(
                line()
                    .child(said("Checking the code", c.fg_muted))
                    .child(cancel("Cancel")),
            ),
            Step::Done => out.child(said("Signed in", c.ok)),
            Step::Failed(why) => {
                let id = id.to_owned();
                out.child(said(why.clone(), c.err)).child(
                    line()
                        .child(
                            kit::button("signin-retry", "Try again", c)
                                .on_click(cx.listener(move |s, _, window, cx| s.sign_in(&id, window, cx))),
                        )
                        .child(cancel("Close")),
                )
            }
        })
    }
}
