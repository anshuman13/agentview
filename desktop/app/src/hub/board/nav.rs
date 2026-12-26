// The Board's tasks in the side column while one of them is open: the project filter, then the columns, of which one
// is unfolded. A task opens beside the list, so you can go through a project one task at a time.
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Board;
use super::rules::{Card, Grid, column_label};
use super::view::{count_el, mark_of, titled};
use crate::sidebar::parts;
use crate::theme::kit::Tip as _;
use crate::theme::{Theme, kit, tokens};

pub struct Nav {
    board: Entity<Board>,
    _sub: Subscription,
}

impl Nav {
    pub fn new(board: Entity<Board>, cx: &mut Context<Self>) -> Self {
        Self {
            _sub: cx.observe(&board, |_, _, cx| cx.notify()),
            board,
        }
    }
}

impl Render for Nav {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.board.update(cx, |b, cx| b.nav_el(cx))
    }
}

enum Line {
    Column(&'static str, usize),
    Task(Box<Card>),
}

impl Board {
    // The column of the open task unfolds, and its row comes into view.
    pub(super) fn follow_nav(&mut self, id: &str, cx: &App) {
        let shown = self.shown(cx);
        let id = shown.top_of(id);
        if let Some((column, at)) = Grid::new(&shown.columns).find(id) {
            self.unfolded = Some(shown.columns[column].0);
            self.nav.scroll_to_item(column + 1 + at, ScrollStrategy::Nearest);
        }
    }

    // After the filter changed: a task that it hides gives its place to the first one shown.
    pub(super) fn keep_shown(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(id) = self.task_id(cx).filter(|id| !id.is_empty()) else {
            return;
        };
        let shown = self.shown(cx);
        let grid = Grid::new(&shown.columns);
        if grid.has(shown.top_of(&id)) {
            self.open(&id, window, cx);
        } else if let Some(next) = grid.first() {
            self.open(next, window, cx);
        } else if self.projects.on {
            self.close_task(window, cx);
        }
    }

    fn nav_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let shown = self.shown(cx);
        let mut lines = Vec::new();
        for (col, cards) in &shown.columns {
            lines.push(Line::Column(col, cards.len()));
            if self.unfolded == Some(*col) {
                lines.extend(cards.iter().map(|card| Line::Task(Box::new(card.clone()))));
            }
        }
        let lines = Rc::new(lines);
        let n = lines.len();
        let rows = cx.processor(move |b: &mut Self, range: std::ops::Range<usize>, _, cx| {
            range.map(|i| b.nav_line(&lines[i], cx)).collect::<Vec<_>>()
        });
        let close = parts::act("board-nav-close", "layout-sidebar-left", &c)
            .tip("Close sidebar (⌘B)")
            .on_click(|_, window, cx| window.dispatch_action(Box::new(crate::shell::ToggleSidebar), cx));
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(parts::title("Tasks", &c).child(div().flex_1()).child(close))
            .child(
                div()
                    .flex()
                    .flex_none()
                    .px(parts::INSET)
                    .pb(tokens::SPACE_8)
                    .child(self.filter_el(&shown, cx)),
            )
            .child(
                uniform_list("board-nav", n, rows)
                    .track_scroll(&self.nav)
                    .flex_1()
                    .min_h_0()
                    .pb(tokens::SPACE_8),
            )
    }

    fn nav_line(&self, line: &Line, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        match line {
            Line::Column(col, n) => {
                let col = *col;
                let open = self.unfolded == Some(col);
                parts::section(
                    SharedString::from(format!("board-nav-{col}")),
                    column_label(col),
                    Some(open),
                    &c,
                )
                .h(tokens::H_NAV)
                .child(kit::meta(n.to_string(), c.fg_muted))
                .on_click(cx.listener(move |b, _, _, cx| {
                    b.unfolded = (b.unfolded != Some(col)).then_some(col);
                    cx.notify();
                }))
                .into_any_element()
            }
            Line::Task(card) => {
                let shown = self.shown(cx);
                let on = self.task_id(cx).is_some_and(|id| shown.top_of(&id) == card.id);
                let title = titled(card);
                let (id, whole) = (card.id.clone(), title.clone());
                let (icon, color) = mark_of(card.column, &c);
                let hover = c.list_hover;
                // `uniform_list` gives each row its whole width, so the inset is around the row.
                let row = div()
                    .id(SharedString::from(format!("board-nav-{id}")))
                    .debug_selector(|| format!("board-nav-{title}"))
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_6)
                    .h(tokens::H_NAV)
                    .px(parts::INSET - parts::ROW_INSET)
                    .rounded(tokens::R_ROW)
                    .cursor_pointer()
                    .when(on, |d| kit::picked(d, false, &c).text_color(c.fg_strong))
                    .when(!on, |d| d.text_color(c.fg).hover(move |d| d.bg(hover)))
                    .child(kit::icon(icon, tokens::ICON_ROW, color))
                    .child(div().flex_1().min_w_0().truncate().child(title))
                    .children(count_el(shown.under(&card.id), &c))
                    .tip(whole)
                    .on_click(cx.listener(move |b, _, window, cx| b.open(&id, window, cx)));
                div().w_full().px(parts::ROW_INSET).child(row).into_any_element()
            }
        }
    }
}
