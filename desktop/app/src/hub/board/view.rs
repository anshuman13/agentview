// How the Board draws: the head with the project filter and the columns of cards, or the open task in their place.
use std::rc::Rc;

use gpui_kit::base::{Scrollbar, ScrollbarMode};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::rules::{COLUMNS, Card, FIRST_COLUMN, Progress, column_label};
use super::{Board, COLUMN_GAP, COLUMN_W, CONTEXT, CardDrag, Shown};
use crate::theme::kit::Tip as _;
use crate::theme::menu::{self, Entry};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

const HEAD_H: Pixels = px(44.);
// In a page narrower than this a task has its status and project under the title.
const NARROW: Pixels = px(820.);
// A card dragged this near an edge scrolls what is behind it, by this much for each move of the pointer.
const EDGE: Pixels = px(40.);
const STEP: Pixels = px(12.);

// A step of the way back in a page's header.
pub(super) fn crumb(id: &'static str, label: impl Into<SharedString>, c: &Colors) -> Stateful<Div> {
    let strong = c.fg_strong;
    div()
        .id(id)
        .debug_selector(move || id.into())
        .min_w(px(20.))
        .truncate()
        .text_color(c.fg_muted)
        .cursor_pointer()
        .hover(move |d| d.text_color(strong))
        .child(label.into())
}

pub(super) fn titled(card: &Card) -> String {
    if card.title.is_empty() {
        "Untitled".to_owned()
    } else {
        card.title.clone()
    }
}

// How many of a task's subtasks are done.
pub(super) fn count_el(p: Progress, c: &Colors) -> Option<Div> {
    (p.total > 0).then(|| kit::meta(format!("{}/{}", p.done, p.total), c.fg_muted).flex_none())
}

// The icon of a column and its colour.
pub(super) fn mark_of(col: &str, c: &Colors) -> (&'static str, Hsla) {
    match col {
        "planned" => ("status-backlog", c.fg_muted),
        "building" => ("status-progress", c.needs),
        "done" => ("pass-filled", c.ok),
        _ => ("status-unrefined", c.fg_muted),
    }
}

pub(super) fn status_mark(col: &str, c: &Colors) -> Svg {
    let (name, color) = mark_of(col, c);
    kit::icon(name, px(16.), color)
}

// A scroll bar that always shows while there is more than fits.
pub(super) fn thin(id: impl Into<ElementId>, bar: Scrollbar, c: &Colors) -> Scrollbar {
    let (thumb, held) = (c.scroll_thumb, c.control.opacity(0.6));
    bar.id(id).mode(ScrollbarMode::Always).styles(move |s| {
        s.track(|t| {
            t.width(tokens::SPACE_8)
                .bg(transparent_black())
                .border_color(transparent_black())
        })
        .thumb(|t| {
            t.bg(thumb)
                .width(tokens::SPACE_4)
                .inset(tokens::SPACE_2)
                .radius(tokens::SPACE_2)
        })
        .thumb_hover(|t| t.bg(held))
        .thumb_active(|t| t.bg(held))
    })
}

// How far to scroll for a pointer at `p` between `lo` and `hi`: negative near the start.
pub(super) fn nudge(p: Pixels, lo: Pixels, hi: Pixels) -> Pixels {
    if p < lo + EDGE {
        -STEP
    } else if p > hi - EDGE {
        STEP
    } else {
        px(0.)
    }
}

// A column without its rows.
fn lane(c: &Colors) -> Div {
    div()
        .flex()
        .flex_col()
        .flex_none()
        .w(COLUMN_W)
        .h_full()
        .overflow_hidden()
        .rounded(tokens::R_CARD)
        .bg(c.lane)
}

impl Board {
    pub(super) fn filter_el(&self, shown: &Shown, cx: &Context<Self>) -> impl IntoElement + use<> {
        let c = Theme::of(cx).c;
        let choice = |label: &str, project: Option<String>| {
            let me = cx.entity().downgrade();
            Entry::toggle(label.to_string(), shown.project == project, move |window, cx| {
                let _ = me.update(cx, |b, cx| {
                    b.filter_by(project.clone(), window, cx);
                    b.keep_shown(window, cx);
                });
            })
        };
        // On Projects the tasks are those of one.
        let all = (!self.projects.on).then(|| choice("All projects", None));
        let mut entries: Vec<Entry> = all.into_iter().collect();
        entries.extend(
            shown
                .projects
                .iter()
                .map(|p| choice(p, Some(p.clone())).mark("project-empty", c.fg_muted)),
        );
        menu::narrow("board-filter", entries, c.fg_muted)
    }

    fn head(&self, shown: &Shown, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let new = kit::action("board-new", "New task", "add", &c)
            .h(px(30.))
            .pr(tokens::SPACE_12)
            .gap(tokens::SPACE_6)
            .border_1()
            .border_color(c.border_strong)
            .font_weight(FontWeight::MEDIUM)
            .on_click(cx.listener(|b, _, window, cx| b.new_task(FIRST_COLUMN, window, cx)));
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_12)
            .h(px(52.))
            .pl(px(20.))
            .pr(tokens::SPACE_16)
            .child(
                div()
                    .text_size(px(15.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child("Board"),
            )
            .child(self.filter_el(shown, cx))
            .child(div().flex_1())
            .child(new)
    }

    fn card_el(&self, card: &Card, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let picked = self.cursor.as_deref() == Some(card.id.as_str());
        let id = card.id.clone();
        let title = titled(card);
        let drag = CardDrag {
            id: card.id.clone(),
            title: title.clone(),
        };
        let edge = c.border_strong;
        let under = self.shown(cx).under(&card.id);
        let el = div()
            .id(SharedString::from(format!("card-{}", card.id)))
            .px(tokens::SPACE_12)
            .py(px(10.))
            .rounded(px(10.))
            .border_1()
            .border_color(if picked { c.accent } else { c.border_card })
            .bg(c.lane_card)
            .cursor_pointer()
            .when(!picked, |d| d.hover(move |d| d.border_color(edge)))
            .child(
                div()
                    .flex()
                    .items_start()
                    .gap(tokens::SPACE_8)
                    .child(status_mark(card.column, &c).mt(px(1.)))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .text_color(c.fg)
                            .line_height(px(19.))
                            .line_clamp(4)
                            .text_ellipsis()
                            .child(title),
                    ),
            )
            .children((card.project.is_some() || under.total > 0).then(|| {
                let project = card.project.as_ref().map(|p| {
                    div()
                        .flex()
                        .items_center()
                        .min_w_0()
                        .h(px(24.))
                        .px(px(10.))
                        .rounded_full()
                        .border_1()
                        .border_color(c.border_card)
                        .text_size(tokens::TEXT_META)
                        .text_color(c.fg_muted)
                        .child(div().min_w_0().truncate().child(p.clone()))
                });
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .mt(tokens::SPACE_8)
                    .children(project)
                    .child(div().flex_1())
                    .children(count_el(under, &c))
            }))
            .on_drag(drag, |d, _, _, cx| {
                let title = d.title.clone();
                cx.new(|_| kit::Ghost(title))
            })
            .on_click(cx.listener(move |b, _, window, cx| b.open(&id, window, cx)));
        menu::on_right_click(&card.id, el, Rc::new(self.card_menu(card, &c, cx)))
    }

    // Row `at` of a column's list: the cards, then the plus.
    fn row_el(&self, col: &'static str, cards: &[Card], at: usize, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let row = div().relative().px(tokens::SPACE_8).pb(tokens::SPACE_8);
        let here = cx.has_active_drag() && self.over == Some((col, at));
        let row = row.when(here, |d| {
            let line = div().absolute().top_0().h(px(2.)).bg(c.accent);
            d.child(line.left(tokens::SPACE_8).right(tokens::SPACE_8))
        });
        let Some(card) = cards.get(at) else {
            let plus = div()
                .id(SharedString::from(format!("board-more-{col}")))
                .flex()
                .items_center()
                .justify_center()
                .h(px(30.))
                .rounded_full()
                .border_1()
                .border_color(c.border)
                .cursor_pointer()
                .hover(|d| d.bg(c.list_hover))
                .tip("New task")
                .child(kit::icon("add", px(16.), c.fg_muted))
                .on_click(cx.listener(move |b, _, window, cx| b.new_task(col, window, cx)));
            return row.child(plus);
        };
        row.child(self.card_el(card, cx))
            .on_drag_move(cx.listener(move |b, e: &DragMoveEvent<CardDrag>, _, _| {
                let p = e.event.position;
                // Not the part of a card that is scrolled under the column's head.
                if b.over.is_some_and(|(to, _)| to == col) && e.bounds.contains(&p) {
                    b.over = Some((col, at + usize::from(p.y > e.bounds.center().y)));
                }
            }))
    }

    // The keys of a column's rows, for its list, and the row of the card the keys act on.
    fn set_rows(&self, i: usize, cards: &[Card]) {
        let rows = cards.iter().map(|card| (format!("card:{}", card.id), None));
        self.lists[i].set(
            rows.chain([("plus".to_string(), None)]).collect(),
            cards.iter().position(|card| self.cursor.as_ref() == Some(&card.id)),
        );
    }

    fn column_head(&self, col: &'static str, n: Option<usize>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_8)
            .h(HEAD_H)
            .pl(px(14.))
            .pr(tokens::SPACE_8)
            .child(status_mark(col, &c))
            .child(
                div()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg)
                    .child(column_label(col)),
            )
            .children(n.map(|n| div().text_color(c.fg_muted).child(n.to_string())))
            .child(div().flex_1())
            .children(n.map(|_| {
                kit::icon_button(SharedString::from(format!("board-add-{col}")), "add", &c)
                    .tip("New task")
                    .on_click(cx.listener(move |b, _, window, cx| b.new_task(col, window, cx)))
            }))
    }

    fn column_el(&self, i: usize, shown: &Rc<Shown>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let (col, cards) = &shown.columns[i];
        let (col, n) = (*col, cards.len());
        self.set_rows(i, cards);
        let rows = shown.clone();
        let list = self.lists[i].view(cx.processor(move |b: &mut Self, at: usize, _, cx| {
            b.row_el(col, &rows.columns[i].1, at, cx).into_any_element()
        }));
        lane(&c)
            // Before the cards see the move, so the place is the column's end while the pointer is under them all.
            .on_drag_move(cx.listener(move |b, e: &DragMoveEvent<CardDrag>, _, _| {
                let p = e.event.position;
                if e.bounds.contains(&p) {
                    let top = e.bounds.top() + HEAD_H;
                    if p.y < top {
                        b.over = None;
                        return;
                    }
                    b.over = Some((col, n));
                    b.lists[i].scroll_by(nudge(p.y, top, e.bounds.bottom()));
                }
            }))
            .on_drop(cx.listener(|b, d: &CardDrag, _, cx| b.drop_card(d, cx)))
            .child(self.column_head(col, Some(n), cx))
            .child(div().relative().flex_1().min_h_0().child(list).child(thin(
                ("board-bar", i),
                self.lists[i].bar(),
                &c,
            )))
    }

    // The columns while the rows are read for the first time.
    fn waiting_el(&self, i: usize, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let card = || {
            div()
                .mx(tokens::SPACE_8)
                .mb(tokens::SPACE_8)
                .px(tokens::SPACE_12)
                .py(px(10.))
                .rounded(px(10.))
                .border_1()
                .border_color(c.border_card)
                .bg(c.lane_card)
                .child(
                    div()
                        .h(px(14.))
                        .w(relative(0.75))
                        .rounded(tokens::R_ROW)
                        .bg(c.card_hover),
                )
        };
        lane(&c)
            .child(self.column_head(COLUMNS[i], None, cx))
            .children((0..COLUMNS.len() - i).map(|_| card()))
    }

    fn columns_el(&self, shown: &Rc<Shown>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let waiting = self.hub.read(cx).reading();
        let columns: Vec<Div> = (0..COLUMNS.len())
            .map(|i| {
                if waiting {
                    self.waiting_el(i, cx)
                } else {
                    self.column_el(i, shown, cx)
                }
            })
            .collect();
        let n = COLUMNS.len() as f32;
        let row = div()
            .flex()
            .flex_none()
            .h_full()
            .w(COLUMN_W * n + COLUMN_GAP * (n - 1.) + tokens::SPACE_16 * 2.)
            .gap(COLUMN_GAP)
            .px(tokens::SPACE_16)
            .pb(tokens::SPACE_12)
            .children(columns);
        let scroller = kit::sideways(div().id("board-scroll"), &self.scroll)
            .flex()
            .size_full()
            .overflow_x_scroll()
            .restrict_scroll_to_axis()
            .on_drag_move(cx.listener(|b, e: &DragMoveEvent<CardDrag>, _, cx| {
                b.over = None;
                let by = nudge(e.event.position.x, e.bounds.left(), e.bounds.right());
                let at = b.scroll.offset();
                let x = (at.x - by).max(-b.scroll.max_offset().x).min(px(0.));
                b.scroll.set_offset(point(x, at.y));
                cx.notify();
            }))
            .child(row);
        div().relative().flex_1().min_h_0().child(scroller).child(thin(
            "board-bar-x",
            Scrollbar::horizontal(&self.scroll),
            &c,
        ))
    }

    fn empty_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let hub = self.hub.read(cx);
        let failed = hub.unsynced.is_some();
        let text = "New tasks land in Unrefined backlog.";
        let state = hub.empty_state("project", "No tasks yet", text, &c);
        div().px(px(20.)).pt(tokens::SPACE_8).child(state.when(!failed, |d| {
            d.child(
                div().pt(tokens::SPACE_8).child(
                    kit::primary("board-first", "New task", "add", &c)
                        .on_click(cx.listener(|b, _, window, cx| b.new_task(FIRST_COLUMN, window, cx))),
                ),
            )
        }))
    }
}

impl Render for Board {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let shown = self.shown(cx);
        let page = if let Some(open) = &self.task {
            let narrow = self.room < NARROW;
            open.page.update(cx, |p, _| p.narrow = narrow);
            div().size_full().child(open.page.clone())
        } else if self.projects.on {
            self.projects_el(&shown, cx)
        } else {
            let empty = shown.cards.is_empty() && !self.hub.read(cx).reading();
            let body = if empty {
                self.empty_el(cx)
            } else {
                self.columns_el(&shown, cx)
            };
            let head = self.head(&shown, cx);
            div().flex().flex_col().size_full().child(head).child(body)
        };
        let close = cx.listener(|b, undo: &bool, _, cx| b.close_note(*undo, cx));
        let note = self.note.el("board-note", close, &c);
        div()
            .id("board")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(|b, _: &super::Up, _, cx| b.step(0, -1, cx)))
            .on_action(cx.listener(|b, _: &super::Down, _, cx| b.step(0, 1, cx)))
            .on_action(cx.listener(|b, _: &super::Left, _, cx| b.step(-1, 0, cx)))
            .on_action(cx.listener(|b, _: &super::Right, _, cx| b.step(1, 0, cx)))
            .on_action(cx.listener(|b, _: &super::MoveUp, _, cx| b.shift(0, -1, cx)))
            .on_action(cx.listener(|b, _: &super::MoveDown, _, cx| b.shift(0, 1, cx)))
            .on_action(cx.listener(|b, _: &super::MoveLeft, _, cx| b.shift(-1, 0, cx)))
            .on_action(cx.listener(|b, _: &super::MoveRight, _, cx| b.shift(1, 0, cx)))
            .on_action(cx.listener(|b, _: &super::Open, window, cx| {
                if b.task.is_none() {
                    b.enter(window, cx);
                }
            }))
            .on_action(cx.listener(Self::back))
            .size_full()
            .child(kit::noted(page, note))
    }
}
