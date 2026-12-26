// The Slack summary page: the asks that wait, the latest Slack brief with its lines by channel, and the Slack chats read
// lately. Summarize asks the hub for a new brief.
mod brief;
mod range;

use std::collections::HashSet;

use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};
use serde_json::{Value, json};

use super::Hub;
use super::home::Go;
use super::meetings::list::wrapped;
use super::rows::deleted;
use super::search::Open;
use super::search::rules::Kind;
use super::tasks::parts::task_title;
use super::wiki::index::ago;
use crate::page_text::{self, PageText};
use crate::shell::history::{Spot, Top};
use crate::theme::kit::Tip as _;
use crate::theme::{Theme, keys, kit, tokens};
use crate::time::now_ms;
use brief::{Line, by_channel};
use range::{RANGES, chats_in};

// A thread is a chat with a mention of the user.
const KINDS: [(&str, &str); 3] = [
    ("dm", "Direct messages"),
    ("channel", "Channels"),
    ("mention", "Threads"),
];

pub struct Summary {
    hub: Entity<Hub>,
    pub focus: FocusHandle,
    range: &'static str,
    // The groups that show all their rows, by label.
    open: HashSet<String>,
    busy: bool,
    note: Option<String>,
    scroll: ScrollHandle,
    _sub: Subscription,
}

impl EventEmitter<Go> for Summary {}
impl EventEmitter<Open> for Summary {}

fn kind_of(r: &Row) -> &'static str {
    match text(r, "kind") {
        "dm" => "dm",
        "mention" => "mention",
        _ => "channel",
    }
}

impl Summary {
    pub fn new(hub: Entity<Hub>, cx: &mut Context<Self>) -> Self {
        Self {
            _sub: cx.observe(&hub, |_, _, cx| cx.notify()),
            hub,
            focus: cx.focus_handle(),
            range: "week",
            open: HashSet::new(),
            busy: false,
            note: None,
            scroll: ScrollHandle::new(),
        }
    }

    fn brief(&self, cx: &App) -> Option<Row> {
        self.hub
            .read(cx)
            .rows("briefs")
            .iter()
            .filter(|b| !deleted(b) && text(b, "kind") == "slack")
            .max_by_key(|b| num(b, "to_at"))
            .cloned()
    }

    fn chats(&self, cx: &App) -> Vec<Row> {
        chats_in(self.hub.read(cx).rows("chats"), self.range, now_ms())
    }

    // The lines of a brief by channel.
    fn channels(&self, brief: &Row, cx: &App) -> Vec<(String, Vec<Line>)> {
        let chats = self.hub.read(cx).rows("chats").iter();
        let chats: Vec<(String, String)> = chats
            .map(|r| (text(r, "url").to_string(), text(r, "name").to_string()))
            .collect();
        by_channel(text(brief, "text"), &chats)
    }

    fn note_el(&self, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let close = kit::icon_button("sm-note-close", "Close", "close", &c).on_click(cx.listener(|s, _, _, cx| {
            s.note = None;
            cx.notify();
        }));
        let note = self.note.clone()?;
        Some(kit::note(note, c.fg_strong, vec![close], &c))
    }

    // The asks to review, newest first.
    fn asks(&self, cx: &App) -> Vec<Row> {
        let rows = self.hub.read(cx).rows("items").iter();
        let mut out: Vec<Row> = rows
            .filter(|r| !deleted(r) && text(r, "source") == "slack" && text(r, "status") == "suggested")
            .cloned()
            .collect();
        out.sort_by_key(|r| std::cmp::Reverse(num(r, "updated_at")));
        out
    }

    fn summarize(&mut self, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        self.busy = true;
        self.note = None;
        cx.notify();
        let api = self.hub.read(cx).api();
        cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move { api.hub_summarize_slack() }).await;
            let _ = this.update(cx, |s, cx| {
                s.busy = false;
                s.note = Some(match got {
                    Ok(0) => "Summary ready".to_string(),
                    Ok(n) => format!("Summary ready, {n} suggested {}", if n == 1 { "task" } else { "tasks" }),
                    Err(e) => format!("Summary failed: {e}"),
                });
                s.hub.update(cx, |h, cx| h.sync(cx));
                cx.notify();
            });
        })
        .detach();
    }

    // Where it is scrolled to, for Back and Forward.
    pub fn place(&self) -> Spot {
        Spot::new(&[], Top::of(&self.scroll))
    }

    pub fn go_to(&mut self, spot: &Spot, _: &mut Window, cx: &mut Context<Self>) -> bool {
        spot.top.put(&self.scroll);
        cx.notify();
        true
    }

    // What a chat reads of it.
    pub fn page_text(&self, cx: &App) -> PageText {
        let mut page = PageText::new("Slack summary");
        for (name, lines) in self.brief(cx).map(|b| self.channels(&b, cx)).unwrap_or_default() {
            let line = |l: Line| [l.text, l.url.unwrap_or_default()].join(" ");
            page = page.list(&name, lines.into_iter().map(line));
        }
        let chat = |r: &Row| [text(r, "name"), text(r, "summary"), text(r, "url")].join(" | ");
        page.list("To review", self.asks(cx).iter().map(page_text::row))
            .list("Chats read", self.chats(cx).iter().map(chat))
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let brief = self.brief(cx).map(|b| self.channels(&b, cx)).unwrap_or_default();
        json!({
            "range": self.range,
            "brief": brief.iter().map(|(name, lines)| json!({ "name": name, "lines": lines.len() })).collect::<Vec<_>>(),
            "asks": self.asks(cx).len(),
            "chats": self.chats(cx).len(),
            "busy": self.busy,
            "note": self.note,
        })
    }

    // A label over its rows: the first ones, with the line that shows the rest.
    fn group(&self, label: impl Into<String>, mut rows: Vec<AnyElement>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let label = label.into();
        let n = rows.len();
        if n > kit::FOLD && !self.open.contains(&label) {
            rows.truncate(kit::FOLD);
            let name = label.clone();
            let all = kit::show_all(SharedString::from(format!("sm-all-{label}")), n, &c).pl(kit::ROW_PAD);
            rows.push(
                kit::stop(all, &c, cx)
                    .on_click(cx.listener(move |s, _, _, cx| {
                        s.open.insert(name.clone());
                        cx.notify();
                    }))
                    .into_any_element(),
            );
        }
        kit::group(kit::section(label, &c), kit::list(rows, kit::ROW_PAD, &c))
    }

    // A row that opens its message in Slack, when it has one.
    fn slack_row(id: String, url: Option<String>, cx: &App) -> kit::Stop {
        let c = Theme::of(cx).c;
        let id = SharedString::from(id);
        match url.filter(|u| u.starts_with("https://") || u.starts_with("http://")) {
            Some(url) => kit::stop(kit::row(id, &c), &c, cx).on_click(move |_, _, cx| cx.open_url(&url)),
            None => kit::still_row(id).into(),
        }
    }

    fn ask_rows(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let asks = self.asks(cx);
        let row = |r: &Row| {
            let open = Open {
                kind: Kind::Task,
                profile: text(r, "profile").to_string(),
                id: text(r, "id").to_string(),
                said: None,
            };
            let id = SharedString::from(format!("sm-ask-{}", open.id));
            kit::stop(kit::row(id, &c), &c, cx)
                .child(kit::lines(task_title(r), Some(text(r, "people").to_string()), &c))
                .on_click(cx.listener(move |_, _, _, cx| cx.emit(open.clone())))
                .into_any_element()
        };
        asks.iter().map(row).collect()
    }

    fn brief_rows(channel: usize, lines: Vec<Line>, cx: &App) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let row = |(i, line): (usize, Line)| {
            Self::slack_row(format!("sm-line-{channel}-{i}"), line.url, cx)
                .child(wrapped(line.text, None, &c))
                .into_any_element()
        };
        lines.into_iter().enumerate().map(row).collect()
    }

    fn chat_row(r: &Row, cx: &App) -> AnyElement {
        let c = Theme::of(cx).c;
        let name = Some(text(r, "name")).filter(|n| !n.is_empty()).unwrap_or("Untitled");
        let said = text(r, "summary").trim().lines().next().unwrap_or("");
        let url = Some(text(r, "url").to_string());
        Self::slack_row(format!("sm-chat-{}", text(r, "id")), url, cx)
            .child(kit::lines(name.to_string(), Some(said.to_string()), &c))
            .child(kit::end(ago(num(r, "last_at")), c.fg_muted))
            .into_any_element()
    }

    // The chats read, by kind, under the switch for their dates.
    fn chats_el(&self, cx: &mut Context<Self>) -> Vec<Div> {
        let c = Theme::of(cx).c;
        let dates = RANGES.iter().map(|&(v, label)| {
            let id = SharedString::from(format!("sm-range-{v}"));
            kit::seg_item(id, label, v == self.range, &c).on_click(cx.listener(move |s, _, _, cx| {
                s.range = v;
                cx.notify();
            }))
        });
        let head = div()
            .flex()
            .flex_wrap()
            .items_center()
            .gap(tokens::SPACE_8)
            .child(
                div()
                    .flex_1()
                    .pl(tokens::SPACE_4)
                    .text_size(tokens::TEXT_HEADLINE)
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .whitespace_nowrap()
                    .child("Chats read"),
            )
            .child(kit::segmented(dates, &c));
        let mut out = vec![head];
        let chats = self.chats(cx);
        for (kind, label) in KINDS {
            let rows: Vec<AnyElement> = chats
                .iter()
                .filter(|r| kind_of(r) == kind)
                .map(|r| Self::chat_row(r, cx))
                .collect();
            if !rows.is_empty() {
                out.push(self.group(label, rows, cx));
            }
        }
        if chats.is_empty() {
            out.push(kit::empty("No Slack chats in this range", &c));
        }
        out
    }

    fn head_el(&self, brief: Option<&Row>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let read = brief.map(|b| format!("Read {}", ago(num(b, "to_at"))));
        let copy = brief.map(|b| {
            let full = text(b, "text").to_string();
            kit::icon_button("sm-copy", "Copy summary", "copy", &c)
                .tip("Copy summary")
                .on_click(cx.listener(move |s, _, _, cx| {
                    cx.write_to_clipboard(ClipboardItem::new_string(full.clone()));
                    s.note = Some("Summary copied".to_string());
                    cx.notify();
                }))
        });
        kit::title_bar("Slack summary", read, &c)
            .children(copy)
            .child(if self.busy {
                kit::primary_off("sm-summarize", "Summarizing", "sparkle", &c)
            } else {
                kit::primary("sm-summarize", "Summarize", "sparkle", &c)
                    .on_click(cx.listener(|s, _, _, cx| s.summarize(cx)))
            })
    }
}

impl Render for Summary {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let brief = self.brief(cx).filter(|b| !text(b, "text").trim().is_empty());
        let head = self.head_el(brief.as_ref(), cx);
        let mut col = kit::body();
        let asks = self.ask_rows(cx);
        let none = asks.is_empty() && brief.is_none();
        if !asks.is_empty() {
            col = col.child(self.group("Waiting for you", asks, cx));
        }
        let channels = brief.map(|b| self.channels(&b, cx)).unwrap_or_default();
        for (i, (name, lines)) in channels.into_iter().enumerate() {
            let name = if name.is_empty() { "Summary".to_string() } else { name };
            let rows = Self::brief_rows(i, lines, cx);
            col = col.child(self.group(name, rows, cx));
        }
        let hub = self.hub.read(cx);
        if hub.rows("chats").iter().any(|r| !deleted(r)) {
            col = col.children(self.chats_el(cx));
        } else if !hub.tables.contains_key("chats") {
            col = col.child(kit::loading("sm-loading", 6));
        } else if none {
            let text = "Slack is read every 15 minutes on weekdays from 07 to 19.";
            col = col.child(hub.empty_state("comment-discussion", "Nothing read yet", text, &c));
        }
        let page = kit::held(head, kit::page("summary-body", col).track_scroll(&self.scroll));
        keys::over(div().id("summary"), "Summary", Some(&self.scroll))
            .track_focus(&self.focus)
            .size_full()
            .child(kit::noted(page, self.note_el(cx)))
    }
}
