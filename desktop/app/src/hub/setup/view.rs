use gpui_kit::component::Sizable;
use gpui_kit::component::input::Input;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Setup;
use super::rules::{Kind, SetupRow, Step, where_to_open};
use crate::shell::frames;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

fn said(text: impl Into<SharedString>, color: Hsla) -> Div {
    div().text_size(tokens::TEXT_SMALL).text_color(color).child(text.into())
}

fn line() -> Div {
    div().flex().flex_wrap().items_center().gap(tokens::SPACE_8)
}

impl Setup {
    fn row(&self, r: &SetupRow, c: &Colors, cx: &mut Context<Self>) -> AnyElement {
        let name = |part: &str| ElementId::Name(format!("setup-{part}-{}", r.id).into());
        let (mark, tone) = match r.state.as_str() {
            "missing" => ("info", c.fg_muted),
            _ => ("warning", c.warn),
        };
        let action = r.action.clone().filter(|a| a.kind != Kind::Unknown);
        let steps = action
            .as_ref()
            .filter(|a| a.kind == Kind::SignIn)
            .and_then(|a| self.steps(&a.value, c, cx));
        let busy = self.busy.as_ref() == Some(&r.id);
        let mut line = kit::still_row(name("line"));
        // The arrows stop at it, and Enter presses its button. A click beside the button does nothing.
        if let Some(a) = action.clone() {
            let (id, idle) = (r.id.clone(), !busy && steps.is_none());
            line = kit::stop(line, c, cx).on_click(cx.listener(move |s, ev, window, cx| {
                if idle && matches!(ev, ClickEvent::Keyboard(_)) {
                    s.act(&id, &a, window, cx);
                }
            }));
        }
        let end = match action {
            _ if busy => Some(said("Working", c.fg_muted).into_any_element()),
            Some(a) if steps.is_none() => {
                let id = r.id.clone();
                Some(
                    kit::button(name("do"), a.label.clone(), c)
                        .on_click(cx.listener(move |s, _, window, cx| s.act(&id, &a, window, cx)))
                        .into_any_element(),
                )
            }
            _ => None,
        };
        let why = self
            .failed
            .as_ref()
            .filter(|f| f.0 == r.id)
            .map(|f| said(f.1.clone(), c.err));
        let under = (steps.is_some() || why.is_some()).then(|| {
            div()
                .pl(kit::LEAD_INSET)
                .pr(kit::ROW_PAD)
                .pb(tokens::SPACE_12)
                .children(why)
                .children(steps)
        });
        let line = line
            .child(kit::icon(mark, px(16.), tone))
            .child(div().flex_1().min_w_0().text_color(c.fg_strong).child(r.text.clone()))
            .children(end);
        // Alone it is the row itself, whose corners the list rounds.
        let Some(under) = under else {
            return line.into_any_element();
        };
        div()
            .id(name("row"))
            .flex()
            .flex_col()
            .child(line)
            .child(under)
            .into_any_element()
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

    // Its rows for Home's list of what needs you.
    pub fn row_els(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        frames::drew("setup", cx);
        let c = Theme::of(cx).c;
        self.rows.iter().map(|r| self.row(r, &c, cx)).collect()
    }
}
