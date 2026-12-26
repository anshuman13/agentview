// What you told Mordin to bring up and when: thread rows of kind tell, which hold until you take them back. You say them
// on the phone, in the thread; the phone has the same page in ToldPage.kt.
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};
use serde_json::{Value, json};

use super::top::{foot, press};
use super::{Home, View, list};
use crate::hub::rows::{deleted, key};
use crate::hub::tasks::actions::Deed;
use crate::hub::undo::Change;
use crate::theme::Colors;
use crate::theme::{keys, kit, tokens};
use crate::time::{at_time, local};
use tilework_gpui::Button;

pub const TITLE: &str = "What to tell you about";

// About what, and when: "Access requests", "After 13:00".
pub fn told(r: &Row) -> Option<(String, String)> {
    let step: Value = serde_json::from_str(text(r, "step")).ok()?;
    let word = |k: &str| step[k].as_str().unwrap_or_default().to_owned();
    Some((word("about"), word("when"))).filter(|t| !t.0.is_empty())
}

fn said_at(r: &Row) -> i64 {
    at_time(r.get("at")).unwrap_or_else(|| num(r, "updated_at"))
}

// Those that still hold, the newest first. A thread row that holds is done, so it is not `live`.
pub fn told_rows(thread: &[Row]) -> Vec<&Row> {
    let mut out: Vec<&Row> = thread
        .iter()
        .filter(|r| !deleted(r) && text(r, "kind") == "tell" && text(r, "state") == "done" && told(r).is_some())
        .collect();
    out.sort_by_key(|r| std::cmp::Reverse(said_at(r)));
    out
}

fn muted(text: impl Into<SharedString>, c: &Colors) -> Div {
    div().pt(tokens::SPACE_4).text_color(c.fg_muted).child(text.into())
}

impl Home {
    pub fn show_told(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.show(View::Told, window, cx);
    }

    pub(super) fn told_page(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let page = list::column().child(kit::item_title(TITLE, c));
        let hub = self.hub.read(cx);
        if hub.reading() {
            return page;
        }
        let rows: Vec<Row> = told_rows(hub.rows("thread")).into_iter().cloned().collect();
        if rows.is_empty() {
            return page.child(muted(
                "Nothing here. Say to Mordin what you want to hear about, and when.",
                c,
            ));
        }
        let rows = rows.iter().filter_map(|r| {
            let (about, when) = told(r)?;
            let k = key(r);
            let row = keys::stop(kit::row(ElementId::Name(format!("home-told-{k}").into()), c), c, cx)
                .child(kit::cut(about).flex_1().min_w_0())
                .child(kit::meta(when, c.fg_muted).flex_none())
                .on_click(cx.listener(move |h, _, window, cx| {
                    h.open = k.clone();
                    h.show(View::Rule, window, cx);
                }));
            Some(list::lined(row, c))
        });
        let rows: Vec<AnyElement> = rows.collect();
        page.child(muted("You said these to Mordin. Everything else, Mordin decides.", c).pb(tokens::SPACE_12))
            .children(rows)
    }

    // One of them. Without it, such as after Remove on the phone, the page says so.
    pub(super) fn rule_page(&self, c: &Colors, cx: &mut Context<Self>) -> (String, Div) {
        let hub = self.hub.read(cx);
        let row = told_rows(hub.rows("thread")).into_iter().find(|r| key(r) == self.open);
        let Some((row, (about, when))) = row.cloned().and_then(|r| Some((r.clone(), told(&r)?))) else {
            return ("Removed".into(), list::column().child(kit::item_title("Removed", c)));
        };
        let day = local(said_at(&row)).strftime("%-d %B");
        let remove = press(
            "home-remove",
            "Remove",
            Button::danger,
            false,
            cx,
            move |h, window, cx| {
                let changes = vec![Change::new("thread", &row, json!({ "state": "stopped" }))];
                h.act(
                    Deed {
                        said: "Removed".into(),
                        changes,
                    },
                    cx,
                );
                h.show(View::Told, window, cx);
            },
        );
        let page = list::column()
            .child(kit::item_title(about.clone(), c))
            .child(
                div()
                    .pt(tokens::SPACE_4)
                    .child(format!("{when}. You said it on {day}.")),
            )
            .child(muted("To change it, say it to Mordin in other words.", c))
            .child(foot([remove]));
        (about, page)
    }
}

#[cfg(test)]
mod tests {
    use hubstore::sync::text;
    use serde_json::json;

    use super::told_rows;

    #[test]
    fn a_rule_shows_until_it_is_taken_back() {
        let row = |id: &str, kind: &str, state: &str, at: i64| {
            let step = json!({ "about": "Access requests", "when": "After 13:00" }).to_string();
            let r = json!({ "id": id, "profile": "work", "kind": kind, "state": state, "at": at, "step": step });
            r.as_object().unwrap().clone()
        };
        let gone = {
            let mut r = row("gone", "tell", "done", 5);
            r.insert("deleted".into(), json!(1));
            r
        };
        let thread = [
            row("old", "tell", "done", 1),
            row("new", "tell", "done", 2),
            row("back", "tell", "stopped", 3),
            row("question", "ask", "done", 4),
            gone,
        ];
        let ids: Vec<&str> = told_rows(&thread).iter().map(|r| text(r, "id")).collect();
        assert_eq!(ids, ["new", "old"]);
    }
}
