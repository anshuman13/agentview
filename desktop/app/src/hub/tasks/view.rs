// How the Tasks page draws: the bar with where you are, the title or the search of All tasks, the parts of the page with
// their rows and the bulk bar. The week's columns are in week.rs, the page of one task in task_view.rs.
use std::collections::HashSet;
use std::rc::Rc;

use gpui_kit::component::Disableable;
use gpui_kit::component::ElementExt;
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::Escape;
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};

use super::actions::{self, Bulk, Deed, other_profile, profile_label};
use super::old;
use super::pages::{End, NO_TASKS, Page, Part, Show, View, closed, day_name, late, row_end, row_line};
use super::parts::task_title;
use super::search::{match_hits, parse_query};
use super::{TaskDrag, Tasks, pickable};
use crate::hub::home::{lined, part, row};
use crate::hub::rows::{key, live, title_of};
use crate::ops::mcp::CONNECTORS_URL;
use crate::theme::kit::Tip;
use crate::theme::menu::{self, Entry};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};
use crate::time::now_ms;
use crate::workspace::files::char_ranges;

// A new task that the hub does not have, while it cannot be reached.
const ONLY_HERE: &str = "Only on this device so far";
const COLUMN: Pixels = px(664.);
// The week's columns take more room, and under this width its days stand under each other.
const WEEK_W: Pixels = px(844.);
const COLUMNS_MIN: Pixels = px(520.);
const BARS: [f32; 6] = [0.62, 0.48, 0.71, 0.55, 0.4, 0.66];

// One row of the page, a part or one of its tasks by position.
#[derive(Clone, Copy, Debug)]
enum Item {
    Title,
    // What is asked about tasks that kept sliding, and the line that leads to them from All tasks.
    Asks,
    Waiting,
    // What stands over those on their own page.
    Old,
    Find,
    Add,
    Loading,
    Says(&'static str),
    // What to do while there is no task at all.
    Start,
    Week,
    Label(usize),
    Task(usize, usize),
    Lead(usize),
    Fold(usize),
    // Adds a task to the shown day.
    ToDay(i64),
}

// Lets an open task be dragged to another day of the week.
pub(super) fn dragged(row: Stateful<Div>, r: &Row) -> Stateful<Div> {
    row.on_drag(TaskDrag(r.clone()), |d, _, _, cx| {
        let title = task_title(&d.0);
        cx.new(|_| kit::Ghost(title))
    })
}

// A muted line that opens another page or more rows.
fn leads(id: SharedString, label: SharedString, c: &Colors) -> Stateful<Div> {
    row(id, c)
        .gap(tokens::SPACE_6)
        .text_color(c.fg_muted)
        .child(kit::icon("chevron-right", px(14.), c.fg_muted))
        .child(label)
}

impl Tasks {
    fn row_el(&self, r: &Row, end: End, query: &str, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let k = key(r);
        let picking = self.picked.is_some() || self.is_old();
        let picked = self.picked.as_ref().is_some_and(|p| p.contains(&k));
        let done = closed(r);
        let hub = self.hub.read(cx);
        let here = hub.only_here(r).then(|| ONLY_HERE.to_owned());
        let under = here.or_else(|| row_line(r, end, now, |m| title_of(hub.rows("meetings"), m)));
        let title = Some(task_title(r))
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| "Untitled".into());
        let hits = match_hits(&title, &parse_query(query).words.join(" "));
        let title = StyledText::new(title.clone()).with_highlights(char_ranges(&title, &hits, c.accent));
        let title = div().when(done, |d| d.text_color(c.fg_muted)).child(title);
        // A note found by the search has no done state to switch.
        let marks = picking || pickable(r) || done;
        let (toggle, open) = (r.clone(), r.clone());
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
            kit::done_check(done, &c)
        };
        let tone = if late(r, now).is_some() { c.err } else { c.fg_muted };
        let entries = (!picking).then(|| self.menu(r, cx));
        let time = row_end(r, end, now);
        let timed = time.is_some();
        row(SharedString::from(format!("task-{k}")), &c)
            .when(self.cursor.as_ref() == Some(&k), |d| kit::at(d, Some(&self.focus), &c))
            .when(!marks, |d| d.child(kit::icon("note", px(18.), c.fg_muted)))
            .when(marks, |d| {
                d.child(
                    div()
                        .id(SharedString::from(format!("check-{k}")))
                        .flex_none()
                        .child(box_el)
                        .on_click(cx.listener(move |t, _, window, cx| {
                            cx.stop_propagation();
                            if t.picked.is_some() || t.is_old() {
                                t.open(&toggle, window, cx);
                            } else {
                                t.toggle_done(&toggle, cx);
                            }
                        })),
                )
            })
            .child(kit::lines(title, under, &c))
            .children(time.map(|text| {
                // Its place is the menu's while the pointer is on the row.
                kit::meta(text, tone).when(!picking, |d| d.group_hover(kit::ROW_GROUP, |s| s.opacity(0.)))
            }))
            .relative()
            .children(entries.map(|e| {
                let place = div().flex().items_center();
                // A title without a time beside it ends before the menu.
                let over = |d: Div| d.absolute().top_0().bottom_0().right(kit::ROW_PAD);
                place.when(timed, over).child(menu::button(&k, e))
            }))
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
    pub(super) fn menu(&self, r: &Row, cx: &Context<Self>) -> Rc<Vec<Entry>> {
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
            if late(r, now).is_some() {
                out.push(entry("Move to today", "arrow-up", |r, now| {
                    actions::to_today(std::slice::from_ref(r), now)
                }));
            }
            let (me, row) = (cx.entity().downgrade(), r.clone());
            out.push(Entry::new("Move", "calendar", move |window, cx| {
                let (me, row) = (me.clone(), row.clone());
                // The menu gives the keys back first.
                window.defer(cx, move |window, cx| {
                    let _ = me.update(cx, |t, cx| t.choose_move(vec![row], window, cx));
                });
            }));
        }
        match text(r, "status") {
            "done" => out.push(entry("Not done", "discard", |r, _| actions::reopen(r))),
            "dismissed" => out.push(entry("Restore", "discard", |r, _| actions::restore(r))),
            _ => {}
        }
        let other = format!(
            "Make it {}",
            profile_label(other_profile(text(r, "profile"))).to_lowercase()
        );
        out.push(entry(&other, "arrow-swap", |r, _| actions::move_profile(r)));
        out.push(entry("Delete", "trash", |r, _| actions::remove(r)).danger());
        Rc::new(out)
    }

    // The page's name, in its bar and over its rows. All tasks starts with its search instead.
    pub(super) fn title(&self) -> String {
        match self.view {
            View::First | View::Today => "Tasks".into(),
            View::Week => "The week".into(),
            View::Day(at) => day_name(at, now_ms()),
            View::All(_) => "All tasks".into(),
            View::ThisWeek => "This week".into(),
            View::Later => "Later".into(),
            View::Old(_) => old::TITLE.into(),
        }
    }

    // The pages over this one. This week and Later come from All tasks, a day from the week.
    pub(super) fn path(&self) -> Vec<(String, View)> {
        let over: &[(&str, View)] = match self.view {
            View::First | View::Today => &[],
            View::Week | View::All(_) | View::Old(_) => &[("Tasks", View::First)],
            View::Day(_) => &[("Tasks", View::First), ("The week", View::Week)],
            View::ThisWeek | View::Later => &[("Tasks", View::First), ("All tasks", View::All(Show::Open))],
        };
        over.iter().map(|(label, view)| ((*label).to_owned(), *view)).collect()
    }

    fn head_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let first = self.view == View::First;
        let over = self.path();
        let backs = over.into_iter().map(|(label, view)| {
            kit::crumb(SharedString::from(format!("tasks-crumb-{label}")), label, &c)
                .on_click(cx.listener(move |t, _, window, cx| t.show(view, window, cx)))
        });
        let crumbs = kit::crumbs(backs, self.title(), &c);
        let find = first.then(|| {
            kit::icon_button("tasks-search", "search", &c)
                .tip("Search")
                .on_click(cx.listener(|t, _, window, cx| t.start_search(window, cx)))
        });
        let adds = !self.adding && matches!(self.view, View::First | View::Week | View::All(_));
        let add = adds.then(|| {
            kit::button("tasks-add", "Add task", &c).on_click(cx.listener(|t, _, window, cx| t.start_add(window, cx)))
        });
        let tick = self.tick_in_bar(cx);
        let picking = self.picked.is_some();
        kit::bar(&c)
            .gap(tokens::SPACE_8)
            .child(crumbs)
            .when(!picking, |d| d.children(find).children(add))
            .children(tick)
    }

    fn find_el(&self, shown: Show, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let me = cx.entity();
        let choices = Show::ALL.into_iter().map(|show| {
            let me = me.clone();
            let entry = Entry::toggle(show.label(), show == shown, move |_, cx| {
                me.update(cx, |t, cx| t.filter(show, cx));
            });
            if show == Show::Work { entry.apart() } else { entry }
        });
        div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .child(kit::search(&self.search, &c).flex_1())
            .child(menu::choices("tasks-show", shown.label(), choices.collect(), &c))
    }

    // The page's rows in order, handed to the list with the row the cursor is on.
    fn items(&self, page: &Page, cx: &App) -> Vec<Item> {
        let hub = self.hub.read(cx);
        let mut items = vec![match self.view {
            View::All(_) => Item::Find,
            _ => Item::Title,
        }];
        if self.adding {
            items.push(Item::Add);
        }
        let mut cursor = None;
        if hub.reading() {
            items.push(Item::Loading);
        } else if self.columns_shown() {
            items.push(Item::Week);
        } else if !hub.unread() {
            // While the sync fails a page may only look empty, and the shell's line over it says so.
            if page.asks.is_some() {
                let first = self.view == View::First;
                items.push(if first { Item::Asks } else { Item::Waiting });
            }
            if self.is_old() {
                items.push(Item::Old);
            }
            items.extend(page.note.map(Item::Says));
            if page.note == Some(NO_TASKS) {
                items.push(Item::Start);
            }
            for (i, p) in page.parts.iter().enumerate() {
                if p.rows.is_empty() {
                    continue;
                }
                if !p.label.is_empty() {
                    items.push(Item::Label(i));
                }
                for (j, r) in p.rows.iter().enumerate() {
                    if self.cursor.as_ref().is_some_and(|c| *c == key(r)) {
                        cursor = Some(items.len());
                    }
                    items.push(Item::Task(i, j));
                }
                if p.leads.is_some() {
                    items.push(Item::Lead(i));
                }
            }
            items.extend((0..page.folds.len()).map(Item::Fold));
            if let View::Day(at) = self.view {
                items.push(Item::ToDay(at));
            }
        }
        let rows = items.iter().map(|item| match item {
            Item::Label(i) => (format!("label:{}", page.parts[*i].label), None),
            Item::Task(i, j) => (key(&page.parts[*i].rows[*j]), None),
            Item::Lead(i) => (format!("lead:{}", page.parts[*i].label), None),
            Item::Find => ("find".into(), Some(self.search.read(cx).focus_handle(cx))),
            Item::Add => ("add".into(), Some(self.add.input.focus_handle(cx))),
            other => (format!("{other:?}"), None),
        });
        self.list.set(rows.collect(), cursor);
        items
    }

    fn item_el(&self, item: Item, page: &Page, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let wide = if self.columns_shown() { WEEK_W } else { COLUMN };
        let put = |el: AnyElement| div().child(div().w_full().max_w(wide).mx_auto().px(px(32.)).child(el));
        match item {
            Item::Title => put(kit::title(self.title(), &c).pb(tokens::SPACE_8).into_any_element()),
            Item::Find => {
                let View::All(show) = self.view else { return div() };
                put(self.find_el(show, cx).pb(tokens::SPACE_8).into_any_element())
            }
            Item::Asks => {
                let Some(asks) = &page.asks else { return div() };
                put(self.asks_el(asks, cx).into_any_element())
            }
            Item::Waiting => {
                let el = leads("tasks-waiting".into(), old::TITLE.into(), &c)
                    .on_click(cx.listener(|t, _, window, cx| t.show(View::Old(None), window, cx)));
                put(el.into_any_element())
            }
            Item::Old => put(self.old_head(cx).into_any_element()),
            Item::Add => put(self.add_el(cx).into_any_element()),
            Item::Loading => put(kit::loading_text("tasks-loading", &BARS).into_any_element()),
            Item::Says(text) => {
                let tone = if text == NO_TASKS { c.fg } else { c.fg_muted };
                put(div()
                    .py(tokens::SPACE_6)
                    .text_color(tone)
                    .child(text)
                    .into_any_element())
            }
            Item::Start => {
                let add = kit::primary("tasks-first", "Add task", "", &c)
                    .on_click(cx.listener(|t, _, window, cx| t.start_add(window, cx)));
                let reads = kit::quiet_button("tasks-reads", "Choose what Mordin reads", &c)
                    .on_click(|_, _, cx| cx.open_url(CONNECTORS_URL));
                let buttons = div().flex().gap(tokens::SPACE_8).pt(tokens::SPACE_8);
                let add = (!self.adding).then_some(add);
                put(buttons.children(add).child(reads).into_any_element())
            }
            Item::Week => put(self.week_el(&page.parts, cx).into_any_element()),
            Item::Label(i) => put(part(page.parts[i].label.clone(), &c).into_any_element()),
            Item::Task(i, j) => {
                let p = &page.parts[i];
                let r = &p.rows[j];
                let query = self.query(cx).unwrap_or_default();
                let el = self.row_el(r, p.end, &query, cx);
                let el = lined(el, &c);
                put(if self.picked.is_some() || self.is_old() {
                    el
                } else {
                    menu::on_right_click(&key(r), el, self.menu(r, cx))
                })
            }
            Item::Lead(i) => {
                let Part {
                    label,
                    leads: Some((to, lead)),
                    ..
                } = &page.parts[i]
                else {
                    return div();
                };
                let lead = *lead;
                let el = leads(format!("tasks-lead-{label}").into(), to.clone().into(), &c)
                    .on_click(cx.listener(move |t, _, window, cx| t.follow(lead, window, cx)));
                put(el.into_any_element())
            }
            Item::Fold(i) => {
                let (label, view) = page.folds[i].clone();
                let el = leads(format!("tasks-fold-{label}").into(), label.into(), &c)
                    .on_click(cx.listener(move |t, _, window, cx| t.show(view, window, cx)));
                put(el.into_any_element())
            }
            Item::ToDay(at) => {
                let name = Some(day_name(at, now_ms()))
                    .map(|n| if n == "Tomorrow" { n.to_lowercase() } else { n })
                    .unwrap_or_default();
                let add = kit::button("tasks-to-day", format!("Add a task for {name}"), &c)
                    .on_click(cx.listener(|t, _, window, cx| t.start_add(window, cx)));
                put(div().flex().pt(tokens::SPACE_16).child(add).into_any_element())
            }
        }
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
        let buttons = if self.is_old() {
            self.answers_el(enabled, cx)
        } else {
            let shift = Button::new("bulk-move").label("Move").small().disabled(!enabled);
            [
                act("bulk-done", "Done", Bulk::Done),
                shift.on_click(cx.listener(|t, _, window, cx| t.choose_move(t.picked_rows(cx), window, cx))),
                act("bulk-delete", "Delete", Bulk::Delete),
            ]
        };
        div()
            .flex()
            .flex_wrap()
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
                    .whitespace_nowrap()
                    .font_weight(FontWeight::MEDIUM)
                    .child(format!("{n} selected")),
            )
            // On a line of their own where they do not fit beside the count.
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .children(buttons)
                    .child(
                        Button::new("bulk-cancel")
                            .label("Cancel")
                            .ghost()
                            .small()
                            .on_click(cx.listener(|t, _, _, cx| {
                                t.picked = None;
                                cx.notify();
                            })),
                    ),
            )
    }

    // The days of the week stand beside each other, where there is room and no selection.
    pub(super) fn columns_shown(&self) -> bool {
        self.view == View::Week && self.picked.is_none() && self.room >= COLUMNS_MIN
    }
}

impl Tasks {
    fn list_el(&self, note: Option<Div>, cx: &mut Context<Self>) -> Div {
        let page = self.shows(cx);
        let picked_n = self.picked.as_ref().map(|p| {
            let open: HashSet<String> = live(self.hub.read(cx).rows("items"))
                .filter(|r| pickable(r))
                .map(key)
                .collect();
            p.iter().filter(|k| open.contains(*k)).count()
        });
        let items = self.items(&page, cx);
        let first = self.view == View::First;
        let me = cx.weak_entity();
        let rows = self.list.view(cx.processor(move |t, i: usize, _, cx| {
            let last = i + 1 == items.len();
            let row = t.item_el(items[i], &page, cx);
            row.when(i == 0, |d| d.pt(tokens::SPACE_24))
                .when(last, |d| d.pb(if first { tokens::SPACE_16 } else { px(48.) }))
                .into_any_element()
        }));
        let list = div()
            .id("task-list")
            .key_context(super::CONTEXT)
            .track_focus(&self.focus)
            .flex()
            .flex_col()
            .flex_1()
            .min_h_0()
            .on_action(cx.listener(Self::next_row))
            .on_action(cx.listener(Self::prev_row))
            .on_action(cx.listener(Self::day_before))
            .on_action(cx.listener(Self::day_after))
            .on_action(cx.listener(Self::move_before))
            .on_action(cx.listener(Self::move_after))
            .on_action(cx.listener(Self::open_row))
            .on_action(cx.listener(Self::pick_key))
            .on_action(cx.listener(Self::add_key))
            .on_action(cx.listener(Self::search_key))
            .on_action(cx.listener(Self::week_key))
            .child(self.head_el(cx))
            .child(div().flex_1().min_h_0().child(rows).on_prepaint(move |b, window, cx| {
                let (me, tall) = (me.clone(), b.size.height);
                // The page is still being drawn.
                window.defer(cx, move |_, cx| {
                    let _ = me.update(cx, |t, cx| {
                        if t.tall != tall {
                            t.tall = tall;
                            cx.notify();
                        }
                    });
                });
            }));
        div()
            .flex()
            .flex_col()
            .size_full()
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
            .children(picked_n.filter(|_| !self.only_failed()).map(|n| self.bulk_el(n, cx)))
    }
}

impl Render for Tasks {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let close = cx.listener(|t, yes: &bool, window, cx| t.close_note(*yes, window, cx));
        let note = self.note.el("tasks-note", close, &c);
        let page = match self.task.clone() {
            Some(task) => div().size_full().child(task).children(note),
            None => self.list_el(note, cx),
        };
        div()
            .id("tasks")
            .relative()
            .size_full()
            .on_action(cx.listener(|t, _: &Escape, window, cx| t.cancel(window, cx)))
            // From the list or the open task.
            .on_action(cx.listener(Self::cancel_key))
            .on_action(cx.listener(Self::done_key))
            .on_action(cx.listener(Self::move_key))
            .on_action(cx.listener(Self::remove_key))
            .child(page)
            .children(self.choosing.as_ref().map(|c| c.0.clone()))
            .children(self.dating.as_ref().map(|d| d.0.clone()))
            .children(self.again_el(cx))
    }
}
