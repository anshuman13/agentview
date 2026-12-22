// Settings > Models: who each Claude account of the connected Mac is signed in as, with the sign-in of `hub::setup`.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Settings;
use super::data::ClaudeAccount;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

// The email and organisation, or the state when they are not known, and the button's label.
pub fn looks(a: &ClaudeAccount) -> (String, &'static str) {
    let who: Vec<&str> = [&a.email, &a.org].into_iter().flatten().map(String::as_str).collect();
    let who = who.join(" · ");
    match a.state.as_str() {
        "in" if who.is_empty() => ("Signed in".into(), "Switch account"),
        "in" => (who, "Switch account"),
        "lost" if !who.is_empty() => (format!("Signed out · {who}"), "Sign in"),
        _ => ("Not signed in".into(), "Sign in"),
    }
}

impl Settings {
    pub(super) fn load_accounts(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.fetch(
            |api| Ok(api.claude_accounts()),
            |s, got, _, _| match got {
                Ok(v) => {
                    s.accounts = Some(v);
                    s.accounts_unread = None;
                }
                Err(e) => s.accounts_unread = Some(e),
            },
            window,
            cx,
        );
    }

    fn account(&self, a: &ClaudeAccount, c: &Colors, cx: &mut Context<Self>) -> AnyElement {
        let name = |part: &str| ElementId::Name(format!("st-{part}-{}", a.id).into());
        let steps = self.setup.update(cx, |s, cx| s.steps(&a.id, c, cx));
        let (who, label) = looks(a);
        let id = a.id.clone();
        let button = steps.is_none().then(|| {
            kit::button(name("signin"), label, c).on_click(cx.listener(move |s, _, window, cx| {
                s.setup.update(cx, |s, cx| s.sign_in(&id, window, cx));
            }))
        });
        let same = a.same.clone().map(|text| {
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_4)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.warn)
                .child(kit::icon("warning", px(14.), c.warn))
                .child(text)
        });
        div()
            .id(name("account"))
            .flex()
            .flex_col()
            .child(
                kit::still_row(name("line"))
                    .child(kit::lines(a.slot.clone(), Some(who), c).children(same))
                    .children(button),
            )
            .children(steps.map(|s| div().px(kit::ROW_PAD).pb(tokens::SPACE_12).child(s)))
            .into_any_element()
    }

    pub(super) fn accounts_card(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let unread = self.accounts_unread.as_ref().map(|e| {
            let retry = kit::button("st-accounts-retry", "Retry", &c)
                .on_click(cx.listener(|s, _, window, cx| s.load_accounts(window, cx)));
            kit::failed(format!("Could not read the Claude accounts: {e}"), Some(retry), &c)
        });
        let Some(v) = &self.accounts else {
            return unread.unwrap_or_else(|| {
                let rows = kit::loading("st-accounts-loading", 2);
                kit::group(kit::section("Claude accounts", &c), rows)
            });
        };
        let title = format!("Claude accounts on {}", v.mac);
        let rows = v.accounts.iter().map(|a| self.account(a, &c, cx)).collect();
        let group = kit::group(kit::section(title, &c), kit::list(rows, kit::ROW_PAD, &c));
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .children(unread)
            .child(group)
    }
}
