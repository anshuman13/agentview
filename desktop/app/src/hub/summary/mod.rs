// The Slack summary page: the task report for a date range, the latest Slack brief, and the Slack chats read lately
// grouped as DMs, Mentions and Channels. Summarize asks the hub for a new brief.
pub mod report;

use std::collections::HashSet;

use gpui_kit::component::Disableable;
use gpui_kit::component::button::ButtonVariants;
use gpui_kit::component::text::TextView;
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};
use serde_json::{Value, json};

use super::home::Go;
use super::rows::deleted;
use super::search::Open;
use super::search::rules::{Kind, day_label};
use super::time::{clock, day_start};
use super::wiki::index::{ago, nav, small};
use super::{Hub, now_ms};
use crate::finance::view::{group, note, section};
use crate::ops::{frame, header};
use crate::sidebar::Page;
use crate::theme::{Theme, tokens};
use report::{RANGES, STATUSES, brief_head, build_report};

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
        let now = now_ms();
        let since = if self.range == "today" {
            day_start(now)
        } else {
            now - 7 * 86_400_000
        };
        let mut chats: Vec<Row> = self
            .hub
            .read(cx)
            .rows("chats")
            .iter()
            .filter(|c| !deleted(c) && !text(c, "summary").trim().is_empty() && num(c, "last_at") >= since)
            .cloned()
            .collect();
        chats.sort_by_key(|c| -num(c, "last_at"));
        chats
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
        div()
            .flex()
            .gap(tokens::SPACE_4)
            .children(options.iter().map(|&(v, label)| {
                let b = small(format!("{id}-{v}"), label);
                if v == picked { b.primary() } else { b }.on_click(cx.listener(move |s, _, _, cx| {
                    pick(s, v);
                    cx.notify();
                }))
            }))
    }
}

impl Render for Summary {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let report = build_report(self.hub.read(cx).rows("items"), self.range, self.status, now_ms());
        let markdown = report.markdown.clone();
        let empty = report.groups.is_empty();
        let mut body = div()
            .flex()
            .flex_col()
            .child(section(report.title.clone(), None, &c))
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .gap(tokens::SPACE_12)
                    .px(tokens::SPACE_8)
                    .pb(tokens::SPACE_8)
                    .child(self.seg("sm-range", &RANGES, self.range, |s, v| s.range = v, cx))
                    .child(self.seg("sm-status", &STATUSES, self.status, |s, v| s.status = v, cx)),
            );
        for g in report.groups {
            body = body
                .child(section(format!("{} {}", g.name, g.lines.len()), None, &c))
                .child(group(g.lines.into_iter().enumerate().map(|(i, l)| {
                    let open = Open {
                        kind: Kind::Task,
                        profile: text(&l.row, "profile").to_string(),
                        id: text(&l.row, "id").to_string(),
                    };
                    nav(format!("sm-{}-{i}", g.name), l.text, Some(day_label(l.at)), &c)
                        .on_click(cx.listener(move |_, _, _, cx| cx.emit(open.clone())))
                })));
        }
        if empty {
            body = body.child(note("No tasks in this range", &c));
        }
        body = body.child(
            div()
                .px(tokens::SPACE_8)
                .pb(tokens::SPACE_12)
                .child(small("sm-copy", "Copy").on_click(cx.listener(move |s, _, _, cx| {
                    cx.write_to_clipboard(ClipboardItem::new_string(markdown.clone()));
                    s.note = Some("Summary copied".to_string());
                    cx.notify();
                }))),
        );
        let asks = self.asks(cx);
        if asks > 0 {
            body = body.child(
                nav("sm-asks", format!("{asks} from Slack to review"), None, &c)
                    .on_click(cx.listener(|_, _, _, cx| cx.emit(Go(Page::Tasks)))),
            );
        }
        let brief = self.brief(cx);
        if let Some(b) = brief.as_ref().filter(|b| !text(b, "text").is_empty()) {
            let full = text(b, "text");
            let lines: Vec<&str> = full.split('\n').collect();
            let long = lines.len() > BRIEF_LINES;
            let shown = if self.all_brief || !long {
                full.to_string()
            } else {
                brief_head(&lines, BRIEF_LINES)
            };
            let from = num(b, "from_at");
            let meta = format!("{} {} to {}", day_label(from), clock(from), clock(num(b, "to_at")));
            body = body
                .child(section("Sonnet summary", Some(note(meta, &c).into_any_element()), &c))
                .child(div().px(tokens::SPACE_8).child(TextView::markdown("sm-brief", shown)))
                .when(long, |d| {
                    d.child(div().px(tokens::SPACE_8).pb(tokens::SPACE_12).child(
                        small("sm-brief-more", if self.all_brief { "Show less" } else { "Show all" }).on_click(
                            cx.listener(|s, _, _, cx| {
                                s.all_brief = !s.all_brief;
                                cx.notify();
                            }),
                        ),
                    ))
                });
        }
        let chats = self.chats(cx);
        for (kind, label) in KINDS {
            let rows: Vec<&Row> = chats.iter().filter(|r| kind_of(r) == kind).collect();
            if rows.is_empty() {
                continue;
            }
            let all = self.open_kinds.contains(kind);
            let n = rows.len();
            body = body.child(section(format!("{label} {n}"), None, &c)).child(
                group(
                    rows.into_iter()
                        .take(if all { n } else { FIRST })
                        .enumerate()
                        .map(|(i, r)| {
                            let summary = text(r, "summary");
                            let at = num(r, "last_at");
                            let first = summary.lines().next().unwrap_or("");
                            let meta = if at > 0 {
                                format!("{} · {first}", ago(at))
                            } else {
                                first.to_string()
                            };
                            let name = Some(text(r, "name")).filter(|n| !n.is_empty()).unwrap_or("Untitled");
                            let url = text(r, "url");
                            let url =
                                (url.starts_with("https://") || url.starts_with("http://")).then(|| url.to_string());
                            nav(format!("sm-chat-{kind}-{i}"), name.to_string(), Some(meta), &c)
                                .when_some(url, |d, url| d.on_click(move |_, _, cx| cx.open_url(&url)))
                        }),
                )
                .when(n > FIRST && !all, |d| {
                    d.child(
                        nav(format!("sm-all-{kind}"), format!("Show all {n}"), None, &c).on_click(cx.listener(
                            move |s, _, _, cx| {
                                s.open_kinds.insert(kind);
                                cx.notify();
                            },
                        )),
                    )
                }),
            );
        }
        if chats.is_empty() && brief.is_none() {
            body = body.child(note(
                "Nothing read yet. Slack is read every 15 minutes on weekdays from 07 to 19",
                &c,
            ));
        }
        let label = if self.busy { "Summarizing" } else { "Summarize" };
        let action = small("sm-summarize", label)
            .primary()
            .disabled(self.busy)
            .on_click(cx.listener(|s, _, _, cx| s.summarize(cx)))
            .into_any_element();
        div().id("summary").track_focus(&self.focus).size_full().child(frame(
            "summary-body",
            header(None, "Summary", vec![action], &c),
            self.note.clone(),
            body,
            &c,
        ))
    }
}
