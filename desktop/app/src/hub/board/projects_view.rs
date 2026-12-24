// How the Projects page draws: the table of projects, and one project with the table of its tasks.
use std::rc::Rc;

use gpui_kit::component::input::{Enter, Input, Textarea};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::projects::{ProjectDrag, ROW_H, table_tasks};
use super::rules::{Card, FIRST_COLUMN, Progress, Project, State};
use super::task_view::plain;
use super::view::{crumb, nudge, status_mark, thin, titled};
use super::{Board, Shown};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, menu, tokens};

const TASKS_W: Pixels = px(70.);
const STATUS_W: Pixels = px(98.);
const HEAD_H: Pixels = px(40.);

// The hexagon of a project, which fills as its tasks get done.
fn project_mark(p: &Progress, c: &Colors) -> Svg {
    let name = match (p.state, p.percent()) {
        (State::Done, _) => "project-done",
        (_, 0) => "project-empty",
        (_, 1..=37) => "project-quarter",
        (_, 38..=62) => "project-half",
        _ => "project-most",
    };
    let color = match p.state {
        State::Todo => c.fg_muted,
        State::Going => c.needs,
        State::Done => c.ok,
    };
    kit::icon(name, px(16.), color)
}

fn line() -> Div {
    div()
        .flex()
        .items_center()
        .h(ROW_H)
        .mx(tokens::SPACE_8)
        .px(tokens::SPACE_12)
        .rounded(tokens::R_CONTROL)
}

// The cells after the name: a number, then the status.
fn cells(n: impl IntoElement, status: impl IntoElement) -> [Div; 2] {
    [
        div().flex().flex_none().justify_end().w(TASKS_W).child(n),
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap(px(10.))
            .w(STATUS_W)
            .pl(px(28.))
            .child(status),
    ]
}

fn table_head(count: &'static str, c: &Colors) -> Div {
    line()
        .h(HEAD_H)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(div().flex_1().child("Name"))
        .children(cells(count, "Status"))
}

fn name_el(name: String, c: &Colors) -> Div {
    div()
        .flex_1()
        .min_w_0()
        .truncate()
        .font_weight(FontWeight::MEDIUM)
        .text_color(c.fg)
        .child(name)
}

fn percent_el(p: &Progress) -> Div {
    div().child(format!("{}%", p.percent()))
}

impl Board {
    pub(super) fn projects_el(&mut self, shown: &Rc<Shown>, cx: &mut Context<Self>) -> Div {
        match self.projects.open.clone() {
            Some(name) => self.project_el(&name, shown, cx),
            None => self.table_el(shown, cx),
        }
    }

    fn table_el(&mut self, shown: &Rc<Shown>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let naming = self.projects.naming.is_some();
        let empty = shown.list.is_empty() && !naming;
        // The line above the page says why nothing is here, so the button stays in the header.
        let failed = self.hub.read(cx).unsynced.is_some();
        let new = (!empty || failed).then(|| {
            kit::action("projects-new", "New project", "add", &c)
                .debug_selector(|| "projects-new".into())
                .on_click(cx.listener(|b, _, window, cx| b.name_new(window, cx)))
        });
        let head = div()
            .flex()
            .flex_none()
            .items_center()
            .h(px(52.))
            .pl(px(20.))
            .pr(tokens::SPACE_16)
            .child(
                div()
                    .flex_1()
                    .text_size(px(15.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child("Projects"),
            )
            .children(new);
        let page = div().flex().flex_col().size_full().child(head);
        let hub = self.hub.read(cx);
        if empty && hub.reading() {
            return page;
        }
        if empty {
            return page.children((!failed).then(|| {
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .items_center()
                    .gap(tokens::SPACE_16)
                    .pt(relative(0.25))
                    .px(tokens::SPACE_24)
                    .text_center()
                    .child("Put tasks that belong together in a project")
                    .child(
                        kit::primary("projects-first", "New project", "", &c)
                            .debug_selector(|| "projects-first".into())
                            .h(px(30.))
                            .on_click(cx.listener(|b, _, window, cx| b.name_new(window, cx))),
                    )
            }));
        }
        let field = self.projects.naming.as_ref().map(|(input, _)| {
            line()
                .flex_none()
                .debug_selector(|| "projects-name".into())
                .child(div().flex_1().ml(px(-10.)).child(Input::new(input).appearance(false)))
        });
        let n = shown.list.len();
        let rows = shown
            .list
            .iter()
            .map(|p| (format!("project:{}", p.name), None))
            .collect();
        let at = shown
            .list
            .iter()
            .position(|p| self.projects.cursor.as_ref() == Some(&p.name));
        self.projects.list.set(rows, at);
        let all = shown.clone();
        let list = self
            .projects
            .list
            .view(cx.processor(move |b: &mut Self, at: usize, _, cx| b.project_line(&all.list[at], at, cx)));
        page.child(table_head("Tasks", &c).flex_none()).children(field).child(
            div()
                .relative()
                .flex_1()
                .min_h_0()
                // Before the rows see the move, so the place is the end while the pointer is under them all.
                .on_drag_move(cx.listener(move |b, e: &DragMoveEvent<ProjectDrag>, _, cx| {
                    let p = e.event.position;
                    b.projects.over = e.bounds.contains(&p).then_some(n);
                    if b.projects.over.is_some() {
                        b.projects.list.scroll_by(nudge(p.y, e.bounds.top(), e.bounds.bottom()));
                    }
                    cx.notify();
                }))
                .on_drop(cx.listener(|b, d: &ProjectDrag, _, cx| b.drop_project(d, cx)))
                .child(list)
                .child(thin("projects-bar", self.projects.list.bar(), &c)),
        )
    }

    fn project_line(&self, p: &Project, at: usize, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let on = self.projects.cursor.as_ref() == Some(&p.name);
        let (hover, name) = (c.list_hover, p.name.clone());
        let row = line()
            .id(SharedString::from(format!("project-{name}")))
            .debug_selector(|| format!("project-{name}"))
            .cursor_pointer()
            .when(on, |d| kit::picked(d, false, &c))
            .when(!on, |d| d.hover(move |d| d.bg(hover)))
            .child(name_el(p.name.clone(), &c))
            .children(cells(
                p.progress.total.to_string(),
                div()
                    .flex()
                    .items_center()
                    .gap(px(10.))
                    .child(project_mark(&p.progress, &c))
                    .child(percent_el(&p.progress)),
            ))
            .on_drag(ProjectDrag(name.clone()), |d, _, _, cx| {
                let name = d.0.clone();
                cx.new(|_| kit::Ghost(name))
            })
            .on_click(cx.listener(move |b, _, window, cx| b.open_project(name.clone(), window, cx)));
        let row = menu::on_right_click(&p.name, row, Rc::new(self.project_menu(&p.name, cx)));
        let over = cx.has_active_drag().then_some(self.projects.over).flatten();
        let last = at + 1 == self.shown(cx).list.len();
        let edge = |on: bool| {
            on.then(|| {
                let line = div().absolute().h(px(2.)).bg(c.accent);
                line.left(tokens::SPACE_8).right(tokens::SPACE_8)
            })
        };
        div()
            .relative()
            .child(row)
            .children(edge(over == Some(at)).map(|d| d.top_0()))
            .children(edge(last && over == Some(at + 1)).map(|d| d.bottom_0()))
            .on_drag_move(cx.listener(move |b, e: &DragMoveEvent<ProjectDrag>, _, _| {
                let p = e.event.position;
                if b.projects.over.is_some() && e.bounds.contains(&p) {
                    b.projects.over = Some(at + usize::from(p.y > e.bounds.center().y));
                }
            }))
            .into_any_element()
    }

    fn project_el(&mut self, name: &str, shown: &Rc<Shown>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let progress = Progress::of(table_tasks(shown));
        let left = progress.total > progress.done;
        let build = left.then(|| {
            kit::button("project-build", "Build", &c)
                .debug_selector(|| "project-build".into())
                .on_click(cx.listener(|b, _, _, cx| b.build(cx)))
        });
        let root = crumb("projects-all", "Projects", &c)
            .flex_none()
            .on_click(cx.listener(|b, _, window, cx| b.close_project(window, cx)));
        let head = div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_8)
            .h(px(52.))
            .pl(px(20.))
            .pr(tokens::SPACE_16)
            .border_b_1()
            .border_color(c.border)
            .child(root)
            .child(kit::icon("chevron-right", px(14.), c.fg_muted).flex_none())
            .child(project_mark(&progress, &c).flex_none())
            .child(div().flex_1().min_w_0().truncate().child(name.to_owned()))
            .children(build);
        let tasks: Rc<Vec<Card>> = Rc::new(table_tasks(shown).cloned().collect());
        let title = self.projects.title.input.focus_handle(cx);
        let mut rows = vec![("head".to_owned(), Some(title))];
        rows.extend(tasks.iter().map(|card| (format!("task:{}", card.id), None)));
        rows.push(("new".to_owned(), None));
        let at = tasks.iter().position(|card| self.cursor.as_ref() == Some(&card.id));
        self.projects.tasks.set(rows, at.map(|i| i + 1));
        let list = self
            .projects
            .tasks
            .view(cx.processor(move |b: &mut Self, at: usize, _, cx| match at {
                0 => b.project_top(!tasks.is_empty(), cx),
                at => match tasks.get(at - 1) {
                    Some(card) => b.task_line(card, cx),
                    None => b.new_line(cx),
                },
            }));
        div().flex().flex_col().size_full().child(head).child(
            div()
                .relative()
                .flex_1()
                .min_h_0()
                .child(list)
                .child(thin("project-bar", self.projects.tasks.bar(), &c)),
        )
    }

    // The name, what the project is for and the head of the table.
    fn project_top(&self, any: bool, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let field = |id: &'static str, field: Textarea, cx: &mut Context<Self>| {
            div()
                .debug_selector(|| id.into())
                // Enter saves the field and leaves it.
                .capture_action(cx.listener(|b, _: &Enter, window, cx| {
                    cx.stop_propagation();
                    b.left_field(window, cx);
                    b.focus.focus(window, cx);
                }))
                .child(plain(field))
        };
        let title = Textarea::new(&self.projects.title.input)
            .text_size(px(24.))
            .line_height(px(30.))
            .font_weight(FontWeight::SEMIBOLD)
            .text_color(c.fg_strong);
        let summary = Textarea::new(&self.projects.summary.input).text_color(c.fg_muted);
        div()
            .child(
                div()
                    .px(px(20.))
                    .pt(px(36.))
                    .pb(tokens::SPACE_24)
                    .child(field("project-title", title, cx))
                    .child(field("project-summary", summary, cx).mt(tokens::SPACE_6)),
            )
            .children(any.then(|| table_head("Subtasks", &c)))
            .into_any_element()
    }

    fn task_line(&self, card: &Card, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let on = self.cursor.as_ref() == Some(&card.id);
        let under = self.shown(cx).under(&card.id);
        let (hover, id, title) = (c.list_hover, card.id.clone(), titled(card));
        let any = under.total > 0;
        let row = line()
            .id(SharedString::from(format!("project-task-{id}")))
            .debug_selector(|| format!("project-task-{title}"))
            .cursor_pointer()
            .when(on, |d| kit::picked(d, false, &c))
            .when(!on, |d| d.hover(move |d| d.bg(hover)))
            .child(name_el(title.clone(), &c))
            .children(cells(
                if any { under.total.to_string() } else { String::new() },
                div()
                    .flex()
                    .items_center()
                    .gap(px(10.))
                    .child(status_mark(card.column, &c))
                    .children(any.then(|| percent_el(&under))),
            ))
            .on_click(cx.listener(move |b, _, window, cx| b.open(&id, window, cx)));
        menu::on_right_click(&card.id, row, Rc::new(self.card_menu(card, &c, cx)))
    }

    fn new_line(&self, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let hover = c.list_hover;
        let row = line()
            .id("project-new-task")
            .debug_selector(|| "project-new-task".into())
            .gap(tokens::SPACE_8)
            .text_color(c.fg_muted)
            .cursor_pointer()
            .hover(move |d| d.bg(hover))
            .child(kit::icon("add", px(16.), c.fg_muted))
            .child("New task")
            .on_click(cx.listener(|b, _, window, cx| b.new_task(FIRST_COLUMN, window, cx)));
        div().pb(tokens::SPACE_24).child(row).into_any_element()
    }
}
