// How the Tasks page draws: header, search field and chips, add field, week strip or board, the sections, the bulk
// bar and the editor sheet.
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Escape, Input, InputState};
use gpui_kit::component::{Disableable, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};

use super::actions::{self, Bulk, Deed, other_profile, profile_label};
use super::groups::day_label;
use super::repeat::is_repeat;
use super::rules::{check_items, late_days, task_origin};
use super::search::{TASK_CHIPS, has_token, hit_state, match_hits, parse_query, toggle_token};
use super::{Kind, RECENT, Section, TaskDrag, Tasks, pickable};
use crate::hub::long::{card_row, in_column};
use crate::hub::menu::{self, Entry};
use crate::hub::plan::{estimate_min, minutes_text};
use crate::hub::rows::{key, meeting_title, shown_title};
use crate::hub::time::{EVENING, MORNING, at_time, clock, day_start, hour_minute, when};
use crate::hub::{now_ms, sheet_alone};
use crate::theme::{Theme, kit, tokens};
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
    if is_repeat(text(r, "text")) {
        return Some("Repeats".into());
    }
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

const SHEET_W: Pixels = px(380.);

// One row of the page: a section or one of its tasks by position.
#[derive(Clone, Copy, Debug)]
enum Item {
    Head,
    Search,
    Chips,
    Recent,
    Query(usize),
    Add,
    Read,
    Strip,
    Week,
    Label(usize),
    Task(usize, usize),
    More(usize),
    Nothing(&'static str),
}

// What follows the pointer while a task is dragged.
struct Ghost(String);

impl Render for Ghost {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        div()
            .max_w(px(320.))
            .px(tokens::SPACE_12)
            .py(tokens::SPACE_6)
            .rounded(tokens::R_CARD)
            .border_1()
            .border_color(c.border_strong)
            .bg(c.surf_overlay)
            .shadow_md()
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg_strong)
            .truncate()
            .child(self.0.clone())
    }
}

// Lets an open task be dragged to another place or day.
fn dragged(row: Stateful<Div>, r: &Row) -> Stateful<Div> {
    row.on_drag(TaskDrag(r.clone()), |d, _, _, cx| {
        let title = shown_title(&d.0);
        cx.new(|_| Ghost(title))
    })
}

fn has_more(s: &Section) -> bool {
    s.kind == Kind::Day && s.hidden > 0
}

impl Tasks {
    fn row_el(
        &self,
        r: &Row,
        s: &Section,
        at: usize,
        titles: &HashMap<String, String>,
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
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
            due_text(r, now, s.day.is_some())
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
        // A note or a Board card found by the search has no done state to switch.
        let marks = picking || pickable(r) || done;
        let toggle = r.clone();
        let open = r.clone();
        let box_el = if picking {
            div()
                .flex()
                .items_center()
                .justify_center()
                .size(px(18.))
                .rounded(px(5.))
                .border(px(1.5))
                .border_color(c.border_strong)
                .when(picked, |d| {
                    d.bg(c.accent_fill)
                        .border_color(c.accent_fill)
                        .child(kit::icon("check", px(12.), c.on_accent))
                })
        } else {
            kit::check(done, &c)
        };
        let focused = self.cursor.as_deref() == Some(k.as_str());
        let movable = !picking && !found && text(r, "status") == "open";
        let line = self.over.as_ref().filter(|(key, i)| {
            let end = at + 1 == s.rows.len() && *i == at + 1;
            cx.has_active_drag() && *key == s.key && (*i == at || end)
        });
        let line = line.map(|(_, i)| {
            let line = div().absolute().left_0().right_0().h(px(2.)).bg(c.accent_fill);
            if *i == at { line.top_0() } else { line.bottom_0() }
        });
        let section = s.key.clone();
        let entries = (!picking).then(|| self.menu(r, cx));
        kit::row(SharedString::from(format!("task-{k}")), &c)
            .when(movable, |d| dragged(d, r))
            .when(s.takes_drops() && !picking, |d| {
                d.relative()
                    .on_drag_move(cx.listener(move |t, e: &DragMoveEvent<TaskDrag>, _, _| {
                        let p = e.event.position;
                        if e.bounds.contains(&p) {
                            t.over = Some((section.clone(), at + usize::from(p.y > e.bounds.center().y)));
                        }
                    }))
                    .on_drop(cx.listener(|t, d: &TaskDrag, _, cx| t.drop_row(&d.0, cx)))
                    .children(line)
            })
            .when(focused, |d| d.bg(c.list_focus_selected))
            .when(!marks, |d| {
                let name = if text(r, "status") == "note" { "note" } else { "project" };
                d.child(kit::icon(name, px(18.), c.fg_muted))
            })
            .when(marks, |d| {
                d.child(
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
            })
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
            .children(meta.into_iter().map(|m| kit::meta(m, c.fg_muted)))
            .children(due.map(|d| {
                if late {
                    kit::pill(d, c.err)
                } else {
                    kit::meta(d, c.fg_muted)
                }
            }))
            .when(text(r, "status") == "suggested", |d| {
                d.child(kit::pill("Review", c.accent))
            })
            .children(entries.map(|e| menu::button(&k, e)))
            .on_click(cx.listener(move |t, _, window, cx| {
                t.focus.focus(window, cx);
                t.open(&open, window, cx);
            }))
    }

    // The row menu, as the phone has it.
    fn menu(&self, r: &Row, cx: &Context<Self>) -> Rc<Vec<Entry>> {
        let now = now_ms();
        let entry = |label: &str, icon, act: fn(&Row, i64) -> Deed| {
            let (me, row) = (cx.entity().downgrade(), r.clone());
            Entry::new(label.to_string(), icon, move |_, cx| {
                let _ = me.update(cx, |t, cx| t.run(act(&row, now_ms()), cx));
            })
        };
        let (me, row) = (cx.entity().downgrade(), r.clone());
        let mut out = vec![Entry::new("Open", "arrow-right", move |window, cx| {
            let _ = me.update(cx, |t, cx| t.open(&row, window, cx));
        })];
        if pickable(r) {
            if at_time(r.get("at")).is_some_and(|a| late_days(a, now) > 0) {
                out.push(entry("Move to today", "arrow-up", |r, now| {
                    actions::to_today(std::slice::from_ref(r), now)
                }));
            }
            out.push(entry("Snooze", "history", actions::snooze));
            out.push(entry("Tomorrow", "calendar", actions::tomorrow));
        }
        match text(r, "status") {
            "done" => out.push(entry("Not done", "discard", |r, _| actions::reopen(r))),
            "dismissed" => out.push(entry("Restore", "discard", |r, _| actions::restore(r))),
            _ => {}
        }
        let other = format!("Move to {}", profile_label(other_profile(text(r, "profile"))));
        out.push(entry(&other, "arrow-swap", |r, _| actions::move_profile(r)));
        out.push(entry("Delete", "trash", |r, _| actions::remove(r)).danger());
        Rc::new(out)
    }

    // What was read from the typed task: its time, repeat, tags and estimate.
    fn read_el(&self, cx: &App) -> Div {
        let c = Theme::of(cx).c;
        let new = self.typed(cx).unwrap_or_default();
        let repeat = new.repeat.as_deref().and_then(|r| r.strip_prefix("Repeats: "));
        let parts = [new.at.map(|at| when(at, now_ms())), repeat.map(str::to_string)]
            .into_iter()
            .flatten()
            .chain(new.tags.iter().map(|t| format!("#{t}")))
            .chain(estimate_min(&new.title).map(minutes_text));
        div()
            .flex()
            .flex_wrap()
            .gap(tokens::SPACE_6)
            .children(parts.map(|p| kit::pill(p, c.accent)))
    }

    fn query_el(&self, q: String, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let on = self.cursor.as_deref().and_then(|k| k.strip_prefix(RECENT)) == Some(q.as_str());
        kit::row(SharedString::from(format!("recent-{q}")), &c)
            .when(on, |d| d.bg(c.list_focus_selected))
            .child(kit::icon("history", px(18.), c.fg_muted))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_color(c.fg_strong)
                    .child(q.clone()),
            )
            .on_click(cx.listener(move |t, _, window, cx| t.set_query(q.clone(), window, cx)))
    }

    fn section_head(&self, s: &Section, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let picking = self.picked.is_some();
        let head = kit::section(s.label.clone(), &c);
        match s.kind {
            Kind::Overdue if !picking => {
                let rows = s.rows.clone();
                head.child(
                    Button::new("move-overdue")
                        .label("Move all to today")
                        .ghost()
                        .xsmall()
                        .on_click(cx.listener(move |t, _, _, cx| t.run(actions::to_today(&rows, now_ms()), cx))),
                )
            }
            Kind::Done => head
                .child(kit::pill(format!("{}", s.hidden), c.fg_muted))
                .child(
                    Button::new("done-toggle")
                        .label(if self.done_open { "Hide" } else { "Show" })
                        .ghost()
                        .xsmall()
                        .on_click(cx.listener(|t, _, _, cx| {
                            t.done_open = !t.done_open;
                            cx.notify();
                        })),
                )
                .when(self.done_open, |d| {
                    d.child(
                        Button::new("done-clear")
                            .label("Clear")
                            .ghost()
                            .xsmall()
                            .on_click(cx.listener(|t, _, _, cx| t.clear_done(cx))),
                    )
                }),
            Kind::Found => head.child(kit::pill(format!("{}", s.rows.len()), c.fg_muted)),
            _ => head,
        }
    }

    fn more_el(&self, s: &Section, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let k = s.key.clone();
        kit::more_row(
            SharedString::from(format!("more-{k}")),
            format!("{} more", s.hidden),
            &c,
        )
        .on_click(cx.listener(move |t, _, _, cx| {
            t.more.insert(k.clone());
            cx.notify();
        }))
    }

    fn field_el(&self, icon: &str, input: &Entity<InputState>, cx: &App) -> Div {
        let c = Theme::of(cx).c;
        kit::field(&c)
            .child(kit::icon(icon, px(14.), c.fg_muted))
            .child(div().flex_1().child(Input::new(input).appearance(false)))
    }

    // The page's rows in order, handed to the list with the row the cursor is on.
    fn items(&self, sections: &[Section], board: bool, cx: &App) -> Vec<Item> {
        let mut items = vec![Item::Head];
        if self.searching {
            items.extend([Item::Search, Item::Chips]);
        }
        let queries = self.queries(cx);
        if !queries.is_empty() {
            items.push(Item::Recent);
            items.extend((0..queries.len()).map(Item::Query));
        }
        if self.adding {
            items.push(Item::Add);
            let typed = self.typed(cx);
            if typed.is_some_and(|t| t.at.is_some() || !t.tags.is_empty() || estimate_min(&t.title).is_some()) {
                items.push(Item::Read);
            }
        }
        if board {
            items.push(Item::Week);
        } else if !self.searching && self.picked.is_none() {
            items.push(Item::Strip);
        }
        let mut cursor = self
            .cursor
            .as_deref()
            .and_then(|c| c.strip_prefix(RECENT))
            .and_then(|c| {
                let i = queries.iter().position(|q| q == c)?;
                items.iter().position(|item| matches!(item, Item::Query(n) if *n == i))
            });
        for (i, s) in sections.iter().enumerate() {
            items.push(Item::Label(i));
            for (j, r) in s.rows.iter().enumerate() {
                if self.cursor.as_ref().is_some_and(|c| *c == key(r)) {
                    cursor = Some(items.len());
                }
                items.push(Item::Task(i, j));
            }
            if has_more(s) {
                items.push(Item::More(i));
            }
            if s.kind == Kind::Found && s.rows.is_empty() {
                items.push(Item::Nothing("No task matches"));
            }
        }
        if !board && !self.searching && sections.iter().all(|s| s.rows.is_empty() && s.kind != Kind::Done) {
            items.push(Item::Nothing("All clear"));
        }
        let rows = items.iter().map(|item| match item {
            Item::Label(i) => (format!("label:{}", sections[*i].key), None),
            Item::Task(i, j) => (key(&sections[*i].rows[*j]), None),
            Item::More(i) => (format!("more:{}", sections[*i].key), None),
            Item::Query(i) => (format!("{RECENT}{}", queries[*i]), None),
            Item::Search => ("search".into(), Some(self.search.focus_handle(cx))),
            Item::Add => ("add".into(), Some(self.add.input.focus_handle(cx))),
            other => (format!("{other:?}"), None),
        });
        self.list.set(rows.collect(), cursor);
        items
    }

    fn item_el(&self, item: Item, sections: &[Section], open: usize, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let gap = px(28.);
        let card =
            |row: Stateful<Div>, first, last| card_row(row.into_any_element(), first, last, Some(kit::LEAD_INSET), &c);
        match item {
            Item::Head => in_column(self.head_el(open, cx), px(36.)),
            Item::Search => in_column(self.field_el("search", &self.search, cx), gap),
            Item::Chips => in_column(self.chips_el(cx), tokens::SPACE_12),
            Item::Recent => {
                let clear = kit::action("tasks-clear-recent", "Clear", "close", &c)
                    .on_click(cx.listener(|t, _, _, cx| t.recent.update(cx, |r, cx| r.clear(true, cx))));
                in_column(kit::section("Recent searches", &c).child(clear), gap)
            }
            Item::Query(i) => {
                let queries = self.queries(cx);
                let last = i + 1 == queries.len();
                let q = queries.get(i).cloned().unwrap_or_default();
                in_column(
                    card(self.query_el(q, cx), i == 0, last),
                    if i == 0 { tokens::SPACE_8 } else { px(0.) },
                )
            }
            Item::Read => in_column(self.read_el(cx), tokens::SPACE_8),
            Item::Add => in_column(self.field_el("add", &self.add.input, cx), gap),
            Item::Strip => in_column(self.strip_el(cx), gap),
            Item::Week => in_column(self.board_el(cx), gap),
            Item::Label(i) => in_column(self.section_head(&sections[i], cx), gap),
            Item::Task(i, j) => {
                let s = &sections[i];
                let r = &s.rows[j];
                let row = self.row_el(r, s, j, &self.titles(cx), cx);
                let last = j + 1 == s.rows.len() && !has_more(s);
                let row = card(row, j == 0, last);
                let row = if self.picked.is_some() {
                    row.into_any_element()
                } else {
                    menu::on_right_click(&key(r), row, self.menu(r, cx))
                };
                in_column(row, if j == 0 { tokens::SPACE_8 } else { px(0.) })
            }
            Item::More(i) => in_column(card(self.more_el(&sections[i], cx), false, true), px(0.)),
            Item::Nothing(text) => in_column(kit::empty(text, &c), tokens::SPACE_8),
        }
    }

    fn strip_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let days = self.strip(cx);
        let cells = days.iter().copied().enumerate().map(|(i, (day, tasks, meetings))| {
            let label = if i == 0 {
                "Today".to_string()
            } else {
                crate::hub::time::local(day).strftime("%a %-d").to_string()
            };
            let today = day == day_start(now);
            let (name, over) = (label.clone(), c.accent.opacity(0.3));
            div()
                .id(("strip", i))
                .flex_1()
                .flex()
                .flex_col()
                .items_center()
                .gap(px(2.))
                .py(tokens::SPACE_8)
                .rounded(px(9.))
                .cursor_pointer()
                .when(today, |d| d.bg(c.accent_soft))
                .when(!today, |d| d.hover(|d| d.bg(c.card_hover)))
                .child(
                    div()
                        .text_size(tokens::TEXT_SMALL)
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(if today { c.accent } else { c.fg })
                        .child(label),
                )
                .child(
                    div()
                        .text_size(tokens::TEXT_META)
                        .text_color(c.fg_muted)
                        .child(match (tasks, meetings) {
                            (0, 0) => "-".to_string(),
                            (0, m) => format!("{m} mtg"),
                            (t, 0) => format!("{t} task{}", if t == 1 { "" } else { "s" }),
                            (t, m) => format!("{t} · {m} mtg"),
                        }),
                )
                .drag_over::<TaskDrag>(move |d, _, _, _| d.bg(over))
                .on_drop(cx.listener(move |t, d: &TaskDrag, _, cx| t.drop_on_day(&d.0, day, &name, cx)))
                .on_click(cx.listener(move |t, _, _, cx| t.open_day(day, cx)))
        });
        kit::card(&c)
            .flex_row()
            .gap(tokens::SPACE_4)
            .p(tokens::SPACE_4)
            .children(cells)
    }

    fn board_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let week = self.days(cx);
        let (b, items, meetings) = (&week.board, &week.items, &week.meetings);
        let columns = b.columns.iter().enumerate().map(|(i, col)| {
            let label = if i == 0 {
                "Today".to_string()
            } else {
                day_label(col.day, now)
            };
            let ms = col.meetings.iter().filter_map(|k| meetings.get(k)).map(|m| {
                div()
                    .flex()
                    .flex_col()
                    .pl(tokens::SPACE_6)
                    .border_l_2()
                    .border_color(c.accent.opacity(0.6))
                    .child(
                        div()
                            .text_size(tokens::TEXT_META)
                            .text_color(c.fg_muted)
                            .child(clock(at_time(m.get("starts_at")).unwrap_or(0))),
                    )
                    .child(
                        div()
                            .text_size(tokens::TEXT_SMALL)
                            .overflow_hidden()
                            .text_ellipsis()
                            .whitespace_nowrap()
                            .child(meeting_title(m)),
                    )
            });
            let ts = col.tasks.iter().filter_map(|k| items.get(k)).map(|r| {
                let open = r.clone();
                let late = at_time(r.get("at")).is_some_and(|a| late_days(a, now) > 0);
                let card = div()
                    .id(SharedString::from(format!("board-{}", key(r))))
                    .px(tokens::SPACE_8)
                    .py(tokens::SPACE_6)
                    .rounded(tokens::R_DIALOG)
                    .border_1()
                    .border_color(if late { c.err.opacity(0.5) } else { c.card_border })
                    .bg(c.surf_bg)
                    .text_size(tokens::TEXT_SMALL)
                    .cursor_pointer()
                    .hover(|d| d.bg(c.card_hover))
                    .child(div().line_clamp(4).text_ellipsis().child(shown_title(r)))
                    .on_click(cx.listener(move |t, _, window, cx| t.open(&open, window, cx)));
                menu::on_right_click(&key(r), dragged(card, r), self.menu(r, cx))
            });
            let picked = self.day == Some(col.day);
            let (day, name, over) = (col.day, label.clone(), c.accent);
            let card = kit::card(&c)
                .drag_over::<TaskDrag>(move |d, _, _, _| d.border_color(over))
                .on_drop(cx.listener(move |t, d: &TaskDrag, _, cx| t.drop_on_day(&d.0, day, &name, cx)))
                .when(picked, |d| d.border_color(c.accent))
                .gap(tokens::SPACE_6)
                .flex_1()
                .min_w(px(96.))
                .flex_shrink_0()
                .min_h(px(160.))
                .p(tokens::SPACE_8)
                .child(
                    div()
                        .pb(tokens::SPACE_4)
                        .text_size(tokens::TEXT_SMALL)
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(if i == 0 { c.accent } else { c.fg_muted })
                        .child(label),
                )
                .children(ms)
                .children(ts);
            if picked { self.week.mark(card) } else { card }
        });
        let rest = [("later", "Later", b.later), ("nodate", "No date", b.nodate)]
            .into_iter()
            .filter(|r| r.2 > 0)
            .map(|(id, label, n)| {
                kit::chip(id, format!("{label} · {n}"), false, &c).on_click(cx.listener(|t, _, _, cx| {
                    t.board = false;
                    cx.notify();
                }))
            });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .child(
                div()
                    .id("task-week")
                    .flex()
                    .gap(tokens::SPACE_6)
                    .overflow_x_scroll()
                    .track_scroll(&self.week.scroll)
                    .children(columns),
            )
            .child(div().flex().gap(tokens::SPACE_8).children(rest))
    }

    fn chips_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let q = self.search.read(cx).value().to_string();
        let chips = TASK_CHIPS.iter().enumerate().map(|(i, (token, label))| {
            let on = has_token(&q, token);
            // The space keeps what is typed next out of the filter word.
            let next = format!("{} ", toggle_token(&q, token)).trim_start().to_string();
            kit::chip(("chip", i), *label, on, &c)
                .on_click(cx.listener(move |t, _, window, cx| t.set_query(next.clone(), window, cx)))
        });
        div().flex().flex_wrap().gap(tokens::SPACE_6).children(chips)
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
            .mx_auto()
            .mb(tokens::SPACE_12)
            .w_full()
            .max_w(kit::COLUMN_W - px(64.))
            .py(tokens::SPACE_8)
            .px(tokens::SPACE_12)
            .rounded(tokens::R_CARD)
            .border_1()
            .border_color(c.card_border)
            .bg(c.card)
            .shadow_md()
            .child(
                div()
                    .flex_1()
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(format!("{n} selected")),
            )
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

    fn head_el(&self, open: usize, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let board = self.week_shown();
        let sub = (!board && !self.searching).then(|| format!("{open} open"));
        kit::title_bar("Tasks", sub, &c).when(self.picked.is_none(), |d| {
            d.child(
                kit::action("tasks-search", "Search", "search", &c)
                    .on_click(cx.listener(|t, _, window, cx| t.start_search(window, cx))),
            )
            .child(
                kit::action(
                    "tasks-week",
                    if board { "List" } else { "Week" },
                    if board { "list-tree" } else { "calendar" },
                    &c,
                )
                .on_click(cx.listener(|t, _, window, cx| t.toggle_week(window, cx))),
            )
            .child(
                kit::action("tasks-select", "Select", "check-all", &c).on_click(cx.listener(|t, _, window, cx| {
                    t.picked = Some(HashSet::new());
                    t.focus.focus(window, cx);
                    cx.notify();
                })),
            )
            .child(
                kit::action(
                    "tasks-show",
                    self.filter.map_or("All", profile_label),
                    "list-filter",
                    &c,
                )
                .on_click(cx.listener(|t, _, _, cx| t.next_filter(cx))),
            )
            .child(
                // The open task's own button is the blue one.
                if self.sheet.is_some() {
                    kit::action("tasks-add", "Add task", "add", &c)
                } else {
                    kit::primary("tasks-add", "Add task", "add", &c)
                }
                .on_click(cx.listener(|t, _, window, cx| t.start_add(window, cx))),
            )
        })
    }

    // The week takes the place of the sections, but not of results or a selection.
    fn week_shown(&self) -> bool {
        self.board && !self.searching && self.picked.is_none()
    }
}

impl Render for Tasks {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let board = self.week_shown();
        let sections = if board { Rc::default() } else { self.sections(cx) };
        let picked_n = self.picked.as_ref().map(|p| {
            let live: HashSet<String> = self.tasks(cx).filter(|r| pickable(r)).map(key).collect();
            p.iter().filter(|k| live.contains(*k)).count()
        });
        let open: usize = sections
            .iter()
            .filter(|s| s.kind != Kind::Done && s.kind != Kind::Found)
            .map(|s| s.rows.len() + if s.kind == Kind::Day { s.hidden } else { 0 })
            .sum();
        let close = cx.listener(|t, undo: &bool, _, cx| t.close_note(*undo, cx));
        let note = self.note.el("tasks-note", close, &c);
        let items = self.items(&sections, board, cx);
        let rows = self.list.view(cx.processor(move |t, i: usize, _, cx| {
            let last = i + 1 == items.len();
            let row = t.item_el(items[i], &sections, open, cx);
            row.when(last, |d| d.pb(px(48.))).into_any_element()
        }));
        let list = div()
            .id("task-list")
            .key_context(super::CONTEXT)
            .track_focus(&self.focus)
            .flex_1()
            .min_h_0()
            // Before the rows see the move, so the place is empty while the pointer is over none of them.
            .on_drag_move(cx.listener(|t, _: &DragMoveEvent<TaskDrag>, _, cx| {
                t.over = None;
                cx.notify();
            }))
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
            .child(rows);
        let main = div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w_0()
            .h_full()
            .child(
                // The note stays over the list, above the bar of a selection.
                div()
                    .relative()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_h_0()
                    .child(list)
                    .children(note),
            )
            .children(picked_n.map(|n| self.bulk_el(n, cx)));
        let alone = self.sheet.is_some() && sheet_alone(self.room, SHEET_W);
        div()
            .id("tasks")
            .flex()
            .size_full()
            .on_action(cx.listener(|t, _: &Escape, window, cx| t.cancel(window, cx)))
            .when(!alone, |d| d.child(main))
            .children(self.sheet.clone().map(|s| {
                div()
                    .flex_none()
                    .h_full()
                    .w(if alone { self.room } else { SHEET_W })
                    .child(s)
            }))
    }
}
