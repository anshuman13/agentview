// How the Tasks page draws: header with the search field, add field, week strip or board, the sections, the bulk bar and
// the editor sheet.
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Escape, Input, InputState};
use gpui_kit::component::menu::{DropdownMenu, PopupMenuItem};
use gpui_kit::component::{Disableable, Icon, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};

use super::actions::{self, Bulk, Deed, other_profile, profile_label};
use super::groups::day_label;
use super::repeat::is_repeat;
use super::rules::{check_items, late_days, task_origin};
use super::search::{TASK_CHIPS, has_token, hit_state, match_hits, parse_query, toggle_token};
use super::when::due_when;
use super::{Kind, RECENT, Section, TaskDrag, Tasks, pickable};
use crate::hub::long::{card_row, in_column};
use crate::hub::menu::{self, Entry};
use crate::hub::plan::{estimate_min, minutes_text};
use crate::hub::rows::{deleted, key, meeting_title, shown_title};
use crate::hub::time::{EVENING, MORNING, at_time, clock, day_start, hour_minute};
use crate::hub::{now_ms, sheet_alone};
use crate::theme::kit::Tip;
use crate::theme::{Theme, icons, kit, tokens};
use crate::workspace::files::char_ranges;

// When a row is due: "2 days late", the day and time, or in a day's group just the time, unless it is on the 09:00 or
// 19:00 slot or the task has only its day.
fn due_text(r: &Row, now: i64, in_day: bool) -> Option<String> {
    let at = at_time(r.get("at"))?;
    if matches!(text(r, "status"), "note" | "done") {
        return None;
    }
    let late = late_days(at, now);
    if late > 0 {
        return Some(format!("{late} day{} late", if late == 1 { "" } else { "s" }));
    }
    if !in_day {
        return Some(due_when(at, now));
    }
    let (h, m) = hour_minute(at);
    (m != 0 || !matches!(h, 0 | MORNING | EVENING)).then(|| clock(at))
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
// Under this width the header's switch shows icons, so that the header stays on one row.
const NARROW: Pixels = px(680.);
// Beside an open sheet in a small window: the header keeps only icon buttons, and the strip has two lines.
const TIGHT: Pixels = px(480.);

// One row of the page: a section or one of its tasks by position.
#[derive(Clone, Copy, Debug)]
enum Item {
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
    Clear,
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
    s.kind != Kind::Done && s.hidden > 0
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
                |a| due_when(a, now),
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
        let title_el = div()
            .when(done, |d| d.text_color(c.fg_muted).line_through())
            .child(title_el);
        let under = Some(origin).filter(|o| !o.is_empty()).or_else(|| extra(r));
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
                .border_color(c.control)
                .when(picked, |d| {
                    d.bg(c.primary)
                        .border_color(c.primary)
                        .child(kit::icon("check", px(12.), c.on_primary))
                })
        } else {
            kit::check(done, &c)
        };
        let focused = self.cursor.as_deref() == Some(k.as_str());
        let movable = !picking && !found && text(r, "status") == "open";
        let line = self.over.as_ref().filter(|(key, i)| {
            let end = at + 1 == s.shown().len() && *i == at + 1;
            cx.has_active_drag() && *key == s.key && (*i == at || end)
        });
        let line = line.map(|(_, i)| {
            let line = div().absolute().left_0().right_0().h(px(2.)).bg(c.accent);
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
            .child(kit::lines(title_el, under, &c))
            .children(due.map(|d| kit::meta(d, if late { c.err } else { c.fg_muted })))
            .children(entries.map(|e| menu::button(&k, e)))
            .on_click(cx.listener(move |t, ev: &ClickEvent, window, cx| {
                t.focus.focus(window, cx);
                if ev.modifiers().platform {
                    t.pick(&open, cx);
                } else {
                    t.open(&open, window, cx);
                }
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
            let (me, row) = (cx.entity().downgrade(), r.clone());
            out.push(Entry::new("Select", "check-all", move |window, cx| {
                let _ = me.update(cx, |t, cx| {
                    t.focus.focus(window, cx);
                    t.pick(&row, cx);
                });
            }));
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
        let parts = [new.at.map(|at| due_when(at, now_ms())), repeat.map(str::to_string)]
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
                // All of them, also those behind "Show all".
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
            _ => head,
        }
    }

    fn more_el(&self, s: &Section, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let k = s.key.clone();
        kit::more_row(
            SharedString::from(format!("more-{k}")),
            format!("Show all {}", s.rows.len()),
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
        let mut items = vec![];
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
        } else if !self.searching && (self.day_shown().is_some() || self.strip(cx).iter().any(|d| d.1 + d.2 > 0)) {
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
            for (j, r) in s.shown().iter().enumerate() {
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
        if !board && !self.searching && sections.is_empty() {
            items.push(if self.day_shown().is_some() {
                Item::Nothing("Nothing due that day")
            } else {
                Item::Clear
            });
        }
        let rows = items.iter().map(|item| match item {
            Item::Label(i) => (format!("label:{}", sections[*i].key), None),
            Item::Task(i, j) => (key(&sections[*i].rows[*j]), None),
            Item::More(i) => (format!("more:{}", sections[*i].key), None),
            Item::Query(i) => (format!("{RECENT}{}", queries[*i]), None),
            Item::Add => ("add".into(), Some(self.add.input.focus_handle(cx))),
            other => (format!("{other:?}"), None),
        });
        self.list.set(rows.collect(), cursor);
        items
    }

    fn item_el(&self, item: Item, sections: &[Section], cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let gap = px(28.);
        let card =
            |row: Stateful<Div>, first, last| card_row(row.into_any_element(), first, last, Some(kit::LEAD_INSET), &c);
        match item {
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
            Item::Strip => in_column(self.strip_el(cx), tokens::SPACE_16),
            Item::Week => in_column(self.board_el(cx), gap),
            Item::Label(i) => {
                let above = if i == 0 { tokens::SPACE_16 } else { gap };
                in_column(self.section_head(&sections[i], cx), above)
            }
            Item::Task(i, j) => {
                let s = &sections[i];
                let r = &s.rows[j];
                let row = self.row_el(r, s, j, &self.titles(cx), cx);
                let last = j + 1 == s.shown().len() && !has_more(s);
                let row = card(row, j == 0, last);
                let row = if self.picked.is_some() {
                    row.into_any_element()
                } else {
                    menu::on_right_click(&key(r), row, self.menu(r, cx))
                };
                in_column(row, if j == 0 { tokens::SPACE_8 } else { px(0.) })
            }
            Item::More(i) => in_column(card(self.more_el(&sections[i], cx), false, true), px(0.)),
            Item::Nothing(text) => in_column(kit::empty(text, &c), tokens::SPACE_16),
            Item::Clear => in_column(
                kit::empty_state(
                    "tasklist",
                    "All clear",
                    "Tasks you add, and asks from Slack and meetings, show here.",
                    &c,
                ),
                tokens::SPACE_16,
            ),
        }
    }

    // The next 7 days: how many tasks each has, and a dot when it has meetings. A click shows only that day.
    fn strip_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let tight = self.list_w() < TIGHT;
        let shown = self.day_shown();
        let days = self.strip(cx);
        let cells = days.iter().copied().enumerate().map(|(i, (day, tasks, meetings))| {
            let today = day == day_start(now);
            let (label, name) = if today {
                ("Today".to_string(), "Today".to_string())
            } else {
                let short = crate::hub::time::local(day).strftime("%a").to_string();
                (short, day_label(day, now))
            };
            let on = shown == Some(day);
            let over = c.accent.opacity(0.3);
            let count = match (tasks, meetings) {
                (0, 0) => None,
                (0, _) => Some("\u{2013}".to_string()),
                (n, _) => Some(n.to_string()),
            };
            let load = div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_4)
                .min_h(px(16.))
                .text_color(if tasks > 0 { c.fg } else { c.fg_muted })
                .children(count)
                .when(meetings > 0, |d| {
                    d.child(div().flex_none().size(px(4.)).rounded_full().bg(c.fg_muted))
                });
            div()
                .id(("strip", i))
                .flex_1()
                .min_w_0()
                .flex()
                .when(tight, |d| d.flex_col())
                .items_center()
                .justify_center()
                .gap(if tight { px(0.) } else { tokens::SPACE_6 })
                .min_h(px(28.))
                .rounded(tokens::R_CONTROL)
                .cursor_pointer()
                .text_size(tokens::TEXT_SMALL)
                .when(on, |d| d.bg(c.list_selected))
                .when(!on, |d| d.hover(|d| d.bg(c.card_hover)))
                .child(
                    div()
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(if today { c.accent } else { c.fg })
                        .child(label),
                )
                .child(load)
                .tip(name.clone())
                .drag_over::<TaskDrag>(move |d, _, _, _| d.bg(over))
                .on_drop(cx.listener(move |t, d: &TaskDrag, _, cx| t.drop_on_day(&d.0, day, &name, cx)))
                .on_click(cx.listener(move |t, _, _, cx| t.pick_day(day, cx)))
        });
        kit::card(&c).flex_row().gap(tokens::SPACE_4).p(px(3.)).children(cells)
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
                    .border_color(if late { c.err.opacity(0.5) } else { c.border })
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
                        .font_weight(FontWeight::MEDIUM)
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
                kit::sideways(div().id("task-week"), &self.week.scroll)
                    .flex()
                    .gap(tokens::SPACE_6)
                    .overflow_x_scroll()
                    .restrict_scroll_to_axis()
                    .children(columns),
            )
            .child(div().flex().gap(tokens::SPACE_8).children(rest))
    }

    // Whose tasks show, and while searching the filter words of the query.
    fn filter_el(&self, cx: &mut Context<Self>) -> AnyElement {
        let me = cx.entity().downgrade();
        let shown = self.filter;
        let query = self.searching.then(|| self.search.read(cx).value().to_string());
        Button::new("tasks-filter")
            .icon(Icon::empty().path(icons::path("list-filter")))
            .when_some(shown, |b, p| b.label(profile_label(p)))
            .tooltip("Filter")
            .ghost()
            .small()
            .dropdown_menu_with_anchor(Anchor::TopRight, move |m, _, _| {
                let whose = [(None, "All"), (Some("work"), "Work"), (Some("personal"), "Personal")];
                let m = whose.into_iter().fold(m.min_w(px(160.)), |m, (p, label)| {
                    let me = me.clone();
                    m.item(PopupMenuItem::new(label).checked(shown == p).on_click(move |_, _, cx| {
                        let _ = me.update(cx, |t, cx| t.set_filter(p, cx));
                    }))
                });
                let Some(q) = &query else { return m };
                TASK_CHIPS.iter().fold(m.separator(), |m, (token, label)| {
                    let me = me.clone();
                    // The space keeps what is typed next out of the filter word.
                    let next = format!("{} ", toggle_token(q, token)).trim_start().to_string();
                    m.item(
                        PopupMenuItem::new(*label)
                            .checked(has_token(q, token))
                            .on_click(move |_, window, cx| {
                                let _ = me.update(cx, |t, cx| t.set_query(next.clone(), window, cx));
                            }),
                    )
                })
            })
            .into_any_element()
    }

    fn switch_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let narrow = self.list_w() < NARROW;
        let week = self.week_shown();
        let sides = [
            ("tasks-list", "List", "tasklist", false),
            ("tasks-week", "Week", "calendar", true),
        ];
        let items = sides.map(|(id, label, icon, to)| {
            let on = to == week;
            kit::seg_item(id, if narrow { "" } else { label }, on, &c)
                .when(narrow, |d| {
                    let tone = if on { c.fg_strong } else { c.fg_muted };
                    d.px(tokens::SPACE_6).child(kit::icon(icon, px(14.), tone)).tip(label)
                })
                .on_click(cx.listener(move |t, _, window, cx| {
                    if !on {
                        t.show_week(to, window, cx);
                    }
                }))
        });
        kit::segmented(items, &c)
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
            .border_color(c.border_card)
            .bg(c.surf_bg)
            .shadow_md()
            .child(
                div()
                    .flex_1()
                    .font_weight(FontWeight::MEDIUM)
                    .child(format!("{n} selected")),
            )
            .child(act("bulk-done", "Done", Bulk::Done))
            .child(act("bulk-tomorrow", "Move to tomorrow", Bulk::Tomorrow))
            .child(act("bulk-snooze", "Snooze", Bulk::Snooze))
            .child(act("bulk-delete", "Delete", Bulk::Delete))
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
        let tight = self.list_w() < TIGHT;
        let sub = (open > 0).then(|| format!("{open} open"));
        let bar = kit::title_bar("Tasks", sub, &c).when(self.picked.is_none(), |d| {
            let search = kit::icon_button("tasks-search", "search", &c).tip("Search");
            let add = if tight {
                kit::icon_button("tasks-add", "add", &c).tip("Add task")
            } else {
                kit::primary("tasks-add", "Add task", "add", &c)
            };
            d.child(search.on_click(cx.listener(|t, _, window, cx| t.start_search(window, cx))))
                .child(self.filter_el(cx))
                .when(!tight, |d| d.child(self.switch_el(cx)))
                .child(add.on_click(cx.listener(|t, _, window, cx| t.start_add(window, cx))))
        });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .child(bar)
            .when(self.searching, |d| d.child(self.field_el("search", &self.search, cx)))
    }

    fn sheet_alone(&self) -> bool {
        self.sheet.is_some() && sheet_alone(self.room, SHEET_W)
    }

    // The width the list has beside an open sheet.
    fn list_w(&self) -> Pixels {
        if self.sheet.is_some() {
            self.room - SHEET_W
        } else {
            self.room
        }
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
        // As `groups::split` counts them.
        let counts = |r: &&Row| match text(r, "status") {
            "open" => text(r, "source") != "calendar",
            status => status == "suggested",
        };
        let open = self.tasks(cx).filter(|r| !deleted(r)).filter(counts).count();
        let close = cx.listener(|t, undo: &bool, _, cx| t.close_note(*undo, cx));
        let note = self.note.el("tasks-note", close, &c);
        let items = self.items(&sections, board, cx);
        let rows = self.list.view(cx.processor(move |t, i: usize, _, cx| {
            let last = i + 1 == items.len();
            let row = t.item_el(items[i], &sections, cx);
            let row = if i == 0 { row.mt(-tokens::SPACE_16) } else { row };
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
            .on_action(cx.listener(Self::pick_key))
            .on_action(cx.listener(Self::snooze_key))
            .on_action(cx.listener(Self::remove_key))
            .on_action(cx.listener(Self::add_key))
            .on_action(cx.listener(Self::search_key))
            .on_action(cx.listener(Self::week_key))
            .on_action(cx.listener(Self::cancel_key))
            .child(kit::held(self.head_el(open, cx), rows));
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
        let alone = self.sheet_alone();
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
