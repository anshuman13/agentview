// The Slack summary page: the task report for a date range, the latest Slack brief, and the Slack chats read lately
// grouped as DMs, Mentions and Channels. Summarize asks the hub for a new brief.
pub mod report;

use std::collections::HashSet;

use gpui_kit::component::text::TextView;
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};
use serde_json::{Value, json};

use super::home::Go;
use super::rows::deleted;
use super::search::Open;
use super::search::rules::{Kind, day_label};
use super::time::clock;
use super::wiki::index::ago;
use super::{Hub, now_ms};
use crate::sidebar::Page;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};
use report::{RANGES, STATUSES, brief_head, build_report, chats_in};

const FIRST: usize = 5;
const BRIEF_LINES: usize = 8;
const KINDS: [(&str, &str); 3] = [("dm", "DMs"), ("mention", "Mentions"), ("channel", "Channels")];

pub struct Summary {
    hub: Entity<Hub>,
    pub focus: FocusHandle,
    range: &'static str,
    status: &'static str,
    open_kinds: HashSet<&'static str>,
    all_brief: bool,
    busy: bool,
    note: Option<String>,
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
            status: "all",
            open_kinds: HashSet::new(),
            all_brief: false,
            busy: false,
            note: None,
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

    fn asks(&self, cx: &App) -> usize {
        self.hub
            .read(cx)
            .rows("items")
            .iter()
            .filter(|r| !deleted(r) && text(r, "source") == "slack" && text(r, "status") == "suggested")
            .count()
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

    pub fn bridge_state(&self, cx: &App) -> Value {
        let items = self.hub.read(cx).rows("items");
        let report = build_report(items, self.range, self.status, now_ms());
        json!({
            "range": self.range,
            "status": self.status,
            "title": report.title,
            "groups": report.groups.iter().map(|g| json!({ "name": g.name, "lines": g.lines.len() })).collect::<Vec<_>>(),
            "brief": self.brief(cx).is_some(),
            "chats": self.chats(cx).len(),
            "busy": self.busy,
            "note": self.note,
        })
    }

    fn seg(
        &self,
        id: &str,
        options: &[(&'static str, &'static str)],
        picked: &str,
        pick: fn(&mut Self, &'static str),
        cx: &mut Context<Self>,
    ) -> Div {
        let c = Theme::of(cx).c;
        kit::segmented(
            options.iter().map(|&(v, label)| {
                kit::seg_item(SharedString::from(format!("{id}-{v}")), label, v == picked, &c).on_click(cx.listener(
                    move |s, _, _, cx| {
                        pick(s, v);
                        cx.notify();
                    },
                ))
            }),
            &c,
        )
    }

    fn brief_card(&self, b: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let full = text(b, "text").to_string();
        let lines: Vec<&str> = full.split('\n').collect();
        let long = lines.len() > BRIEF_LINES;
        let shown = if self.all_brief || !long {
            full.clone()
        } else {
            brief_head(&lines, BRIEF_LINES)
        };
        let from = num(b, "from_at");
        let range = format!("{} {} to {}", day_label(from), clock(from), clock(num(b, "to_at")));
        let head = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .min_h(kit::ROW_MIN)
            .pl(kit::ROW_PAD)
            .pr(tokens::SPACE_8)
            .child(kit::icon("sparkle", px(15.), c.accent))
            .child(
                div()
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(c.fg_strong)
                    .child("Sonnet"),
            )
            .child(div().flex_1().min_w_0().child(kit::meta(range, c.fg_muted)))
            .child(
                kit::icon_button("sm-brief-copy", "copy", &c)
                    .tooltip(|w, cx| Tooltip::new("Copy summary").build(w, cx))
                    .on_click(cx.listener(move |s, _, _, cx| {
                        cx.write_to_clipboard(ClipboardItem::new_string(full.clone()));
                        s.note = Some("Summary copied".to_string());
                        cx.notify();
                    })),
            );
        kit::card(&c)
            .child(head)
            .child(div().h(px(1.)).bg(c.separator))
            .child(
                div()
                    .px(px(18.))
                    .py(tokens::SPACE_12)
                    .text_color(c.fg)
                    .child(TextView::markdown("sm-brief", shown)),
            )
            .when(long, |d| {
                d.child(div().h(px(1.)).bg(c.separator)).child(kit::round_ends(
                    kit::more_row(
                        "sm-brief-more",
                        if self.all_brief { "Show less" } else { "Show all" },
                        &c,
                    )
                    .pl(kit::ROW_PAD)
                    .on_click(cx.listener(|s, _, _, cx| {
                        s.all_brief = !s.all_brief;
                        cx.notify();
                    })),
                    false,
                    true,
                ))
            })
    }

    fn chat_group(&self, kind: &'static str, label: &str, rows: Vec<&Row>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let all = self.open_kinds.contains(kind);
        let n = rows.len();
        let mut els: Vec<AnyElement> = rows
            .into_iter()
            .take(if all { n } else { FIRST })
            .enumerate()
            .map(|(i, r)| {
                let at = num(r, "last_at");
                let preview = text(r, "summary").lines().next().unwrap_or("").to_string();
                let name = Some(text(r, "name"))
                    .filter(|n| !n.is_empty())
                    .unwrap_or("Untitled")
                    .to_string();
                let url = text(r, "url");
                let url = (url.starts_with("https://") || url.starts_with("http://")).then(|| url.to_string());
                let id = SharedString::from(format!("sm-chat-{kind}-{i}"));
                match url {
                    Some(url) => kit::row(id, &c).on_click(move |_, _, cx| cx.open_url(&url)),
                    None => kit::still_row(id),
                }
                .child(avatar(&name, kind, &c))
                .child(kit::lines(name, Some(preview), &c))
                .when(at > 0, |d| d.child(kit::meta(ago(at), c.fg_muted)))
                .into_any_element()
            })
            .collect();
        if n > FIRST && !all {
            els.push(
                kit::more_row(
                    SharedString::from(format!("sm-all-{kind}")),
                    format!("Show all {n}"),
                    &c,
                )
                .pl(px(56.))
                .on_click(cx.listener(move |s, _, _, cx| {
                    s.open_kinds.insert(kind);
                    cx.notify();
                }))
                .into_any_element(),
            );
        }
        kit::group(
            kit::section(label.to_string(), &c).child(kit::meta(n.to_string(), c.fg_muted)),
            kit::list(els, px(56.), &c),
        )
    }
}

fn initials(name: &str) -> String {
    let first = name.split(',').next().unwrap_or(name);
    let words: Vec<&str> = first.split_whitespace().collect();
    let pick = |w: Option<&&str>| w.and_then(|w| w.chars().next()).map(|ch| ch.to_uppercase().to_string());
    let a = pick(words.first()).unwrap_or_default();
    let b = if words.len() > 1 {
        pick(words.last()).unwrap_or_default()
    } else {
        String::new()
    };
    if a.is_empty() { "?".to_string() } else { a + &b }
}

fn avatar(name: &str, kind: &str, c: &Colors) -> Div {
    let tones = [c.accent, c.accent, c.ok, c.agent, c.modified];
    let tone = tones[name.bytes().map(usize::from).sum::<usize>() % tones.len()];
    let label = if kind == "dm" { initials(name) } else { "#".to_string() };
    div()
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .size(px(30.))
        .rounded_full()
        .bg(tone.opacity(0.18))
        .text_color(tone)
        .text_size(tokens::TEXT_SMALL)
        .font_weight(FontWeight::SEMIBOLD)
        .child(label)
}

impl Render for Summary {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let report = build_report(self.hub.read(cx).rows("items"), self.range, self.status, now);
        let markdown = report.markdown.clone();
        let mut col = kit::column()
            .child(
                kit::title_bar("Summary", Some(report.title.clone()), &c).child(if self.busy {
                    kit::primary_off("sm-summarize", "Summarizing", "sparkle", &c)
                } else {
                    kit::primary("sm-summarize", "Summarize", "sparkle", &c)
                        .on_click(cx.listener(|s, _, _, cx| s.summarize(cx)))
                }),
            )
            .children(
                self.hub
                    .read(cx)
                    .status()
                    .map(|s| div().text_color(c.fg_muted).child(s)),
            )
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .child(self.seg("sm-range", &RANGES, self.range, |s, v| s.range = v, cx))
                    .child(self.seg("sm-status", &STATUSES, self.status, |s, v| s.status = v, cx))
                    .child(div().flex_1())
                    .child(
                        kit::action("sm-copy", "Copy", "copy", &c).on_click(cx.listener(move |s, _, _, cx| {
                            cx.write_to_clipboard(ClipboardItem::new_string(markdown.clone()));
                            s.note = Some("Report copied".to_string());
                            cx.notify();
                        })),
                    ),
            );
        if report.groups.is_empty() {
            col = col.child(kit::empty("No tasks in this range", &c));
        }
        for g in report.groups {
            let done = g.name == "Completed";
            let n = g.lines.len();
            let rows = g
                .lines
                .into_iter()
                .enumerate()
                .map(|(i, l)| {
                    let open = Open {
                        kind: Kind::Task,
                        profile: text(&l.row, "profile").to_string(),
                        id: text(&l.row, "id").to_string(),
                    };
                    let late = !done && l.at < now;
                    kit::row(SharedString::from(format!("sm-{}-{i}", g.name)), &c)
                        .child(kit::check(done, &c))
                        .child(kit::lines(l.text, None, &c))
                        .child(kit::meta(day_label(l.at), if late { c.err } else { c.fg_muted }))
                        .on_click(cx.listener(move |_, _, _, cx| cx.emit(open.clone())))
                        .into_any_element()
                })
                .collect();
            col = col.child(kit::group(
                kit::section(g.name, &c).child(kit::meta(n.to_string(), c.fg_muted)),
                kit::list(rows, kit::LEAD_INSET, &c),
            ));
        }
        let asks = self.asks(cx);
        if asks > 0 {
            col = col.child(kit::list(
                vec![
                    kit::row("sm-asks", &c)
                        .child(kit::tile("comment-discussion", c.accent))
                        .child(kit::lines(
                            format!("{asks} from Slack to review"),
                            Some("Suggested tasks wait in Tasks".to_string()),
                            &c,
                        ))
                        .child(kit::icon("chevron-right", px(14.), c.fg_muted))
                        .on_click(cx.listener(|_, _, _, cx| cx.emit(Go(Page::Tasks))))
                        .into_any_element(),
                ],
                kit::LEAD_INSET,
                &c,
            ));
        }
        let brief = self.brief(cx);
        if let Some(b) = brief.as_ref().filter(|b| !text(b, "text").is_empty()) {
            col = col.child(kit::group(kit::section("Slack summary", &c), self.brief_card(b, cx)));
        }
        let chats = self.chats(cx);
        for (kind, label) in KINDS {
            let rows: Vec<&Row> = chats.iter().filter(|r| kind_of(r) == kind).collect();
            if !rows.is_empty() {
                col = col.child(self.chat_group(kind, label, rows, cx));
            }
        }
        if chats.is_empty() && brief.is_none() {
            let read = self.hub.read(cx).rows("chats").iter().any(|r| !deleted(r));
            let line = if read {
                "No Slack chats in this range"
            } else {
                "Nothing read yet. Slack is read every 15 minutes on weekdays from 07 to 19"
            };
            col = col.child(kit::empty(line, &c));
        }
        div()
            .id("summary")
            .track_focus(&self.focus)
            .size_full()
            .child(kit::page("summary-body", col))
            .children(self.note.clone().map(|n| {
                let close = kit::icon_button("sm-note-close", "close", &c).on_click(cx.listener(|s, _, _, cx| {
                    s.note = None;
                    cx.notify();
                }));
                kit::note(n, c.fg_strong, vec![close], &c)
            }))
    }
}
