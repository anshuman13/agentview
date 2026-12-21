// How the Tasks page draws: header, search field and chips, add field, week strip or board, the sections, the bulk
// bar and the editor sheet.
use std::collections::{HashMap, HashSet};

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Escape, Input};
use gpui_kit::component::{Disableable, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};

use super::groups::day_label;
use super::rules::{check_items, late_days, task_origin};
use super::search::{TASK_CHIPS, has_token, hit_state, match_hits, parse_query, toggle_token};
use super::{Bulk, Kind, Section, Tasks, pickable};
use crate::hub::now_ms;
use crate::hub::rows::{key, meeting_title, shown_title};
use crate::hub::time::{EVENING, MORNING, at_time, clock, day_start, hour_minute, when};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, tokens};
use crate::workspace::files::char_ranges;

// The due part of a row's meta: "2d late", the day and time, or in a day group just the time off the 09:00 and 19:00
// slots.
fn due_text(r: &Row, now: i64, in_day: bool) -> Option<String> {
    let at = at_time(r.get("at"))?;
    if matches!(text(r, "status"), "note" | "done") {
        return None;
    }
    let late = late_days(at, now);
    if late > 0 {
        return Some(format!("{late}d late"));
    }
    if !in_day {
        return Some(when(at, now));
    }
    let (h, m) = hour_minute(at);
    (m != 0 || (h != MORNING && h != EVENING)).then(|| clock(at))
}

fn extra(r: &Row) -> Option<String> {
    let checks = check_items(text(r, "text"));
    if !checks.is_empty() {
        return Some(format!("{}/{}", checks.iter().filter(|c| c.done).count(), checks.len()));
    }
    if text(r, "status") == "done" {
        return None;
    }
    match num(r, "priority") {
        3 => Some("High".into()),
        2 => Some("Medium".into()),
        _ => None,
    }
}

fn header(label: String, c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .h(tokens::H_HEADER)
        .px(tokens::SPACE_8)
        .text_size(tokens::TEXT_META)
        .text_color(c.fg_muted)
        .child(div().flex_1().child(label.to_uppercase()))
}

impl Tasks {
    fn row_el(&self, r: &Row, s: &Section, titles: &HashMap<String, String>, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let k = key(r);
        let picking = self.picked.is_some();
        let picked = self.picked.as_ref().is_some_and(|p| p.contains(&k));
        let done = matches!(text(r, "status"), "done" | "dismissed");
        let meeting =
            (!text(r, "meeting_id").is_empty()).then(|| format!("{}:{}", text(r, "profile"), text(r, "meeting_id")));
        let origin = if pickable(r) {
            task_origin(meeting.as_deref(), text(r, "source"), text(r, "people"), |m| {
                titles.get(m).cloned()
            })
        } else {
            String::new()
        };
        let late = at_time(r.get("at")).is_some_and(|a| late_days(a, now) > 0) && !done;
        let found = s.kind == Kind::Found;
        let due = if found {
            hit_state(
                r,
                now,
                |a| when(a, now),
                |a| crate::hub::time::local(a).strftime("%-d %b").to_string(),
            )
        } else {
            due_text(r, now, s.in_day)
        };
        let title = Some(shown_title(r))
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| "Untitled".into());
        let hits = if found {
            match_hits(&title, &parse_query(&self.search.read(cx).value()).words.join(" "))
        } else {
            Vec::new()
        };
        let title_el = StyledText::new(title.clone()).with_highlights(char_ranges(&title, &hits, c.accent));
        let meta: Vec<String> = [Some(origin).filter(|o| !o.is_empty()).or_else(|| extra(r))]
            .into_iter()
            .flatten()
            .collect();
        let toggle = r.clone();
        let open = r.clone();
        let box_el = if picking {
            div()
                .size(px(14.))
                .rounded(px(3.))
                .border_1()
                .border_color(c.border_strong)
                .when(picked, |d| d.bg(c.accent).border_color(c.accent))
        } else {
            div()
                .size(px(14.))
                .rounded_full()
                .border_1()
                .border_color(c.border_strong)
                .when(done, |d| d.bg(c.accent).border_color(c.accent))
                .hover(|d| d.border_color(c.accent))
        };
        div()
            .id(SharedString::from(format!("task-{k}")))
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .min_h(tokens::ROW_H)
            .px(tokens::SPACE_8)
            .rounded(tokens::R_CONTROL)
            .cursor_pointer()
            .when(self.cursor.as_deref() == Some(k.as_str()), |d| {
                d.bg(c.list_focus_selected)
            })
            .when(self.cursor.as_deref() != Some(k.as_str()), |d| {
                d.hover(|d| d.bg(c.list_hover))
            })
            .child(
                div()
                    .id(SharedString::from(format!("check-{k}")))
                    .flex_none()
                    .child(box_el)
                    .on_click(cx.listener(move |t, _, window, cx| {
                        cx.stop_propagation();
                        if t.picked.is_some() {
                            t.open(&toggle, window, cx);
                        } else {
                            t.toggle_done(&toggle, cx);
                        }
                    })),
            )
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .overflow_hidden()
                    .text_ellipsis()
                    .whitespace_nowrap()
                    .text_color(if done { c.fg_muted } else { c.fg_strong })
                    .when(done, |d| d.line_through())
                    .child(title_el),
            )
            .children(meta.into_iter().map(|m| {
                div()
                    .flex_none()
                    .max_w(px(220.))
                    .overflow_hidden()
                    .text_ellipsis()
                    .whitespace_nowrap()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(m)
            }))
            .children(due.map(|d| {
                div()
                    .flex_none()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(if late { c.err } else { c.fg_muted })
                    .child(d)
            }))
            .when(text(r, "status") == "suggested", |d| {
                d.child(
                    div()
                        .flex_none()
                        .px(tokens::SPACE_6)
                        .rounded(tokens::R_CONTROL)
                        .border_1()
                        .border_color(c.accent)
                        .text_size(tokens::TEXT_META)
                        .text_color(c.accent)
                        .child("Review"),
                )
            })
            .on_click(cx.listener(move |t, _, window, cx| {
                t.focus.focus(window, cx);
                t.open(&open, window, cx);
            }))
    }

    fn section_el(&self, s: &Section, titles: &HashMap<String, String>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let picking = self.picked.is_some();
        let mut head = header(s.label.clone(), &c);
        match s.kind {
            Kind::Overdue if !picking => {
                let rows = s.rows.clone();
                head = head.child(
                    Button::new("move-overdue")
                        .label("Move all to today")
                        .ghost()
                        .xsmall()
                        .on_click(cx.listener(move |t, _, _, cx| t.move_overdue(rows.clone(), cx))),
                );
            }
            Kind::Done => {
                head = head.child(format!("{}", s.hidden)).child(
                    Button::new("done-toggle")
                        .label(if self.done_open { "Hide" } else { "Show" })
                        .ghost()
                        .xsmall()
                        .on_click(cx.listener(|t, _, _, cx| {
                            t.done_open = !t.done_open;
                            cx.notify();
                        })),
                );
                if self.done_open {
                    head = head.child(
                        Button::new("done-clear")
                            .label("Clear")
                            .ghost()
                            .xsmall()
                            .on_click(cx.listener(|t, _, _, cx| t.clear_done(cx))),
                    );
                }
            }
            Kind::Found => head = head.child(format!("{}", s.rows.len())),
            _ => {}
        }
        let rows: Vec<Stateful<Div>> = s.rows.iter().map(|r| self.row_el(r, s, titles, cx)).collect();
        let more = (s.kind == Kind::Day && s.hidden > 0).then(|| {
            let k = s.key.clone();
            Button::new(SharedString::from(format!("more-{k}")))
                .label(format!("{} more", s.hidden))
                .ghost()
                .xsmall()
                .on_click(cx.listener(move |t, _, _, cx| {
                    t.more.insert(k.clone());
                    cx.notify();
                }))
        });
        div()
            .flex()
            .flex_col()
            .pb(tokens::SPACE_8)
            .child(head)
            .children(rows)
            .children(more)
    }

    fn strip_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let cells =
            self.strip(cx)
                .into_iter()
                .enumerate()
                .map(|(i, (day, tasks, meetings))| {
                    let label = if i == 0 {
                        "Today".to_string()
                    } else {
                        crate::hub::time::local(day).strftime("%a %-d").to_string()
                    };
                    div()
                        .id(("strip", i))
                        .flex_1()
                        .flex()
                        .flex_col()
                        .items_center()
                        .py(tokens::SPACE_4)
                        .rounded(tokens::R_CONTROL)
                        .cursor_pointer()
                        .hover(|d| d.bg(c.list_hover))
                        .when(day == day_start(now), |d| d.text_color(c.accent))
                        .child(div().text_size(tokens::TEXT_SMALL).child(label))
                        .child(div().text_size(tokens::TEXT_META).text_color(c.fg_muted).child(
                            match (tasks, meetings) {
                                (0, 0) => "·".to_string(),
                                (t, 0) => format!("{t}"),
                                (t, m) => format!("{t} · {m}m"),
                            },
                        ))
                        .on_click(cx.listener(|t, _, _, cx| {
                            t.board = true;
                            cx.notify();
                        }))
                });
        div()
            .flex()
            .gap(tokens::SPACE_4)
            .px(tokens::SPACE_8)
            .pb(tokens::SPACE_8)
            .children(cells)
    }

    fn board_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let b = self.board(cx);
        let items: HashMap<String, Row> = self
            .hub
            .read(cx)
            .rows("items")
            .iter()
            .map(|r| (key(r), r.clone()))
            .collect();
        let meetings: HashMap<String, Row> = self.meetings(cx).into_iter().map(|m| (key(&m), m)).collect();
        let columns = b.columns.iter().enumerate().map(|(i, col)| {
            let label = if i == 0 {
                "Today".to_string()
            } else {
                day_label(col.day, now)
            };
            let ms = col.meetings.iter().filter_map(|k| meetings.get(k)).map(|m| {
                div()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .overflow_hidden()
                    .text_ellipsis()
                    .whitespace_nowrap()
                    .child(format!(
                        "{} {}",
                        clock(at_time(m.get("starts_at")).unwrap_or(0)),
                        meeting_title(m)
                    ))
            });
            let ts = col.tasks.iter().filter_map(|k| items.get(k)).map(|r| {
                let open = r.clone();
                let late = at_time(r.get("at")).is_some_and(|a| late_days(a, now) > 0);
                div()
                    .id(SharedString::from(format!("board-{}", key(r))))
                    .px(tokens::SPACE_6)
                    .py(tokens::SPACE_4)
                    .rounded(tokens::R_CONTROL)
                    .border_1()
                    .border_color(if late { c.err } else { c.border })
                    .bg(c.surf_panel)
                    .cursor_pointer()
                    .hover(|d| d.bg(c.list_hover))
                    .child(shown_title(r))
                    .on_click(cx.listener(move |t, _, window, cx| t.open(&open, window, cx)))
            });
            div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_4)
                .flex_1()
                .min_w(px(110.))
                .p(tokens::SPACE_4)
                .child(header(label, &c))
                .children(ms)
                .children(ts)
        });
        let rest = [("later", "Later", b.later), ("nodate", "No date", b.nodate)]
            .into_iter()
            .filter(|r| r.2 > 0)
            .map(|(id, label, n)| {
                Button::new(id)
                    .label(format!("{label} {n}"))
                    .ghost()
                    .xsmall()
                    .on_click(cx.listener(|t, _, _, cx| {
                        t.board = false;
                        cx.notify();
                    }))
            });
        div()
            .flex()
            .flex_col()
            .child(div().flex().gap(tokens::SPACE_4).children(columns))
            .child(div().flex().gap(tokens::SPACE_8).px(tokens::SPACE_8).children(rest))
    }

    fn chips_el(&self, cx: &mut Context<Self>) -> Div {
        let q = self.search.read(cx).value().to_string();
        let chips = TASK_CHIPS.iter().enumerate().map(|(i, (token, label))| {
            let on = has_token(&q, token);
            let next = toggle_token(&q, token);
            let b = Button::new(("chip", i)).label(*label).xsmall();
            let b = if on { b.primary() } else { b.ghost() };
            b.on_click(cx.listener(move |t, _, window, cx| t.set_query(next.clone(), window, cx)))
        });
        div()
            .flex()
            .flex_wrap()
            .gap(tokens::SPACE_4)
            .px(tokens::SPACE_8)
            .pb(tokens::SPACE_8)
            .children(chips)
    }

    fn bulk_el(&self, n: usize, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let enabled = n > 0;
        let act = |id: &'static str, label: &'static str, kind: Bulk| {
            Button::new(id)
                .label(label)
                .small()
                .disabled(!enabled)
                .on_click(cx.listener(move |t, _, _, cx| t.bulk(kind, cx)))
        };
        div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .p(tokens::SPACE_8)
            .border_t_1()
            .border_color(c.border)
            .bg(c.surf_panel)
            .child(div().flex_1().child(format!("{n} selected")))
            .child(act("bulk-done", "Done", Bulk::Done))
            .child(act("bulk-tomorrow", "Move to tomorrow", Bulk::Tomorrow))
            .child(act("bulk-snooze", "Snooze", Bulk::Snooze))
            .child(act("bulk-delete", "Delete", Bulk::Delete).danger())
            .child(
                Button::new("bulk-cancel")
                    .label("Cancel")
                    .ghost()
                    .small()
                    .on_click(cx.listener(|t, _, _, cx| {
                        t.picked = None;
                        cx.notify();
                    })),
            )
    }
}

impl Render for Tasks {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let hub = self.hub.read(cx);
        let status = (!hub.ready || !hub.message.is_empty()).then(|| hub.message.clone());
        let titles: HashMap<String, String> = self.meetings(cx).iter().map(|m| (key(m), meeting_title(m))).collect();
        let board = self.board && !self.searching && self.picked.is_none();
        let sections = if board { Vec::new() } else { self.sections(cx) };
        let empty = !board && !self.searching && sections.iter().all(|s| s.rows.is_empty() && s.kind != Kind::Done);
        let picked_n = self.picked.as_ref().map(|p| {
            let live: HashSet<String> = self
                .hub
                .read(cx)
                .rows("items")
                .iter()
                .filter(|r| pickable(r))
                .map(key)
                .collect();
            p.iter().filter(|k| live.contains(*k)).count()
        });
        let section_els: Vec<Div> = sections.iter().map(|s| self.section_el(s, &titles, cx)).collect();
        let head = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .px(tokens::SPACE_8)
            .pb(tokens::SPACE_8)
            .child(div().flex_1().text_color(c.fg_strong).child("Tasks"))
            .when(self.picked.is_none(), |d| {
                d.child(
                    Button::new("tasks-search")
                        .label("Search")
                        .ghost()
                        .xsmall()
                        .on_click(cx.listener(|t, _, window, cx| t.start_search(window, cx))),
                )
                .child(
                    Button::new("tasks-week")
                        .label(if self.board { "List" } else { "Week" })
                        .ghost()
                        .xsmall()
                        .on_click(cx.listener(|t, _, _, cx| {
                            t.board = !t.board;
                            cx.notify();
                        })),
                )
                .child(
                    Button::new("tasks-select")
                        .label("Select")
                        .ghost()
                        .xsmall()
                        .on_click(cx.listener(|t, _, window, cx| {
                            t.picked = Some(HashSet::new());
                            t.focus.focus(window, cx);
                            cx.notify();
                        })),
                )
                .child(
                    Button::new("tasks-add")
                        .label("Add task")
                        .primary()
                        .xsmall()
                        .on_click(cx.listener(|t, _, window, cx| t.start_add(window, cx))),
                )
            });
        let list = div()
            .id("task-list")
            .key_context(super::CONTEXT)
            .track_focus(&self.focus)
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .on_action(cx.listener(Self::next_row))
            .on_action(cx.listener(Self::prev_row))
            .on_action(cx.listener(Self::open_row))
            .on_action(cx.listener(Self::done_key))
            .on_action(cx.listener(Self::snooze_key))
            .on_action(cx.listener(Self::remove_key))
            .on_action(cx.listener(Self::add_key))
            .on_action(cx.listener(Self::search_key))
            .on_action(cx.listener(Self::week_key))
            .on_action(cx.listener(Self::cancel_key))
            .when(board, |d| d.child(self.board_el(cx)))
            .children(section_els)
            .when(empty, |d| {
                d.child(
                    div()
                        .px(tokens::SPACE_8)
                        .py(tokens::SPACE_12)
                        .text_color(c.fg_muted)
                        .child("All clear"),
                )
            });
        let main = div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w_0()
            .h_full()
            .pt(tokens::SPACE_16)
            .child(head)
            .children(status.filter(|s| !s.is_empty()).map(|s| {
                div()
                    .px(tokens::SPACE_8)
                    .pb(tokens::SPACE_8)
                    .text_color(c.fg_muted)
                    .child(s)
            }))
            .children(self.note.clone().map(|n| {
                div()
                    .id("tasks-note")
                    .px(tokens::SPACE_8)
                    .pb(tokens::SPACE_8)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(n)
                    .on_click(cx.listener(|t, _, _, cx| {
                        t.note = None;
                        cx.notify();
                    }))
            }))
            .when(self.searching, |d| {
                d.child(
                    div()
                        .px(tokens::SPACE_8)
                        .pb(tokens::SPACE_8)
                        .child(Input::new(&self.search).small()),
                )
                .child(self.chips_el(cx))
            })
            .when(self.adding, |d| {
                d.child(
                    div()
                        .px(tokens::SPACE_8)
                        .pb(tokens::SPACE_8)
                        .child(Input::new(&self.add).small()),
                )
            })
            .when(!board && !self.searching && self.picked.is_none(), |d| {
                d.child(self.strip_el(cx))
            })
            .child(list)
            .children(picked_n.map(|n| self.bulk_el(n, cx)));
        div()
            .id("tasks")
            .flex()
            .size_full()
            .on_action(cx.listener(|t, _: &Escape, window, cx| t.cancel(window, cx)))
            .child(
                div()
                    .flex()
                    .flex_1()
                    .min_w_0()
                    .justify_center()
                    .child(div().w_full().max_w(px(820.)).h_full().child(main)),
            )
            .children(self.sheet.clone())
    }
}
