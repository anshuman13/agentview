// How the page of a task draws: the way back to the Board, the title and description in one column, and Status and
// Project beside them.
use gpui_kit::component::input::{Enter, Input, Textarea};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::text;

use super::body::Piece;
use super::rules::{COLUMNS, column_label};
use super::sketch::PartKind;
use super::task::{TaskEvent, TaskPage};
use super::view::{mark_of, titled};
use crate::hub::rows::written;
use crate::theme::kit::Tip as _;
use crate::theme::menu::{self, Entry};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};
use crate::time::now_ms;

const TEXT_W: Pixels = px(680.);
const RAIL_W: Pixels = px(216.);
const READING: Pixels = px(15.);

// A field without a frame, whose text starts where the rest of the column does.
pub(super) fn plain(field: Textarea) -> Div {
    div().mx(px(-10.)).my(px(-8.)).child(field.appearance(false))
}

fn add_button(id: &'static str, label: &'static str, icon: &str, c: &Colors) -> Stateful<Div> {
    let (over, strong) = (c.list_hover, c.fg_strong);
    div()
        .id(id)
        .debug_selector(move || id.into())
        .flex()
        .items_center()
        .gap(tokens::SPACE_6)
        .h(px(30.))
        .px(tokens::SPACE_8)
        .rounded(tokens::R_CONTROL)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .cursor_pointer()
        .hover(move |d| d.bg(over).text_color(strong))
        .child(kit::icon(icon, px(16.), c.fg_muted))
        .child(label)
}

impl TaskPage {
    fn head_el(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let title = match &self.seen.card {
            None => "New task",
            Some(card) if card.title.is_empty() => "Untitled",
            Some(card) => card.title.as_str(),
        };
        let step = |id: &'static str, icon: &str, tip: &'static str, by: i32, on: bool| {
            if !on {
                return kit::icon_button_off(id, tip, icon, c);
            }
            kit::icon_button(id, tip, icon, c)
                .debug_selector(move || id.into())
                .tip(tip)
                .on_click(cx.listener(move |_, _, _, cx| cx.emit(TaskEvent::Step(by))))
        };
        let (at, n) = self.seen.place.unwrap_or_default();
        let steps = [
            step("task-next", "arrow-down", "Next", 1, at < n),
            step("task-previous", "arrow-up", "Previous", -1, at > 1),
        ];
        let root = if self.seen.on_projects { "Projects" } else { "Board" };
        let root = kit::crumb("task-board", root, c).on_click(cx.listener(|_, _, _, cx| cx.emit(TaskEvent::Root)));
        let next = || kit::icon("chevron-right", px(14.), c.fg_muted).flex_none();
        let project = self.seen.from.as_ref().map(|name| {
            kit::crumb("task-from", name.clone(), c)
                .on_click(cx.listener(|_, _, _, cx| cx.emit(TaskEvent::Close)))
                .into_any_element()
        });
        let parent = self.seen.parent.as_ref().map(|card| {
            let id = card.id.clone();
            kit::crumb("task-parent", titled(card), c)
                .on_click(cx.listener(move |_, _, _, cx| cx.emit(TaskEvent::Open(id.clone()))))
                .into_any_element()
        });
        let above = project.into_iter().chain(parent);
        div()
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
            .children(above.flat_map(|el| [next().into_any_element(), el]))
            .child(next())
            .child(div().flex_1().min_w_0().truncate().child(title.to_owned()))
            .children(
                self.seen
                    .place
                    .map(|(at, n)| div().flex_none().text_color(c.fg_muted).child(format!("{at} / {n}"))),
            )
            .children((!self.is_new()).then_some(steps).into_iter().flatten())
    }

    fn written(&self, field: &str) -> String {
        let card = self.seen.card.as_ref();
        card.map_or_else(String::new, |card| written(&card.row, field, now_ms()))
    }

    fn title_el(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let row = self.seen.card.as_ref().map_or("", |card| &card.title);
        let from = self.written("title");
        let changed = self.title.line(
            "task-title-line",
            row,
            &from,
            cx.listener(|p, pick, window, cx| p.settle(true, *pick, window, cx)),
            c,
            cx,
        );
        div()
            .debug_selector(|| "task-title".into())
            .capture_action(cx.listener(|p, _: &Enter, window, cx| {
                cx.stop_propagation();
                p.title_done(window, cx);
            }))
            .mb(tokens::SPACE_12)
            .child(plain(
                Textarea::new(&self.title.input)
                    .text_size(px(24.))
                    .line_height(px(31.))
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(c.fg_strong),
            ))
            .children(changed)
    }

    fn body_el(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let row = self.seen.card.as_ref().map_or("", |card| text(&card.row, "text"));
        let from = self.written("text");
        let changed = self.body.line(
            "task-text-line",
            row,
            &from,
            cx.listener(|p, pick, window, cx| p.settle(false, *pick, window, cx)),
            c,
            cx,
        );
        let body = self.body.input.clone();
        let n = body.read(cx).pieces.len();
        let pieces: Vec<AnyElement> = (0..n)
            .map(|i| {
                let kind = match &body.read(cx).pieces[i] {
                    Piece::Text { input, .. } => {
                        let field = Textarea::new(input).text_size(READING).line_height(px(24.)).on_paste({
                            let me = cx.entity().downgrade();
                            move |item, window, cx| me.update(cx, |p, cx| p.paste(item, window, cx)).unwrap_or_default()
                        });
                        return plain(field).into_any_element();
                    }
                    Piece::Link(part) => part.kind.clone(),
                };
                match kind {
                    PartKind::Sketch { slug, screen, .. } => {
                        self.sketch_el(i, &(slug, screen), c, cx).into_any_element()
                    }
                    PartKind::Image { name, path } => self.image_el(i, &name, &path, c, cx),
                    PartKind::Text => div().into_any_element(),
                }
            })
            .collect();
        div().children(pieces).children(changed)
    }

    // What the description can get. A task with a sketch has the rest in the sketch's own menu, and still takes images by
    // paste and drop.
    fn adds_el(&self, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let body = self.body.input.read(cx);
        if body.links().any(|(_, kind)| matches!(kind, PartKind::Sketch { .. })) {
            return None;
        }
        Some(
            div()
                .flex()
                .gap(tokens::SPACE_8)
                .mt(tokens::SPACE_12)
                .ml(px(-8.))
                .child(
                    add_button("task-link", "Link a sketch", "sketch", c)
                        .on_click(cx.listener(|p, _, window, cx| p.choose_sketch(None, window, cx))),
                )
                .child(
                    add_button("task-draw", "Draw one", "edit", c)
                        .on_click(cx.listener(|p, _, window, cx| p.open_first(window, cx))),
                )
                .child(
                    add_button("task-image", "Add image", "file-media", c)
                        .on_click(cx.listener(|p, _, window, cx| p.choose_images(window, cx))),
                ),
        )
    }

    fn create_el(&self, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let button = if !self.is_new() {
            return None;
        } else if self.waits_for(cx).is_some() {
            kit::primary_off("task-create", "Create task", "", c)
        } else {
            kit::primary("task-create", "Create task", "", c)
                .debug_selector(|| "task-create".into())
                .on_click(cx.listener(|_, _, _, cx| cx.emit(TaskEvent::Create)))
        };
        Some(div().flex().mt(tokens::SPACE_24).child(button.h(px(30.))))
    }

    fn rail_el(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let entry = |label: &str, on: bool, event: fn(&str) -> TaskEvent| {
            let (me, value) = (cx.entity().downgrade(), label.to_owned());
            Entry::toggle(label.to_owned(), on, move |_, cx| {
                let _ = me.update(cx, |_, cx| cx.emit(event(&value)));
            })
        };
        let status = COLUMNS.into_iter().map(|col| {
            let me = cx.entity().downgrade();
            let (icon, color) = mark_of(col, c);
            Entry::toggle(column_label(col), col == self.seen.column, move |_, cx| {
                let _ = me.update(cx, |_, cx| cx.emit(TaskEvent::Column(col)));
            })
            .mark(icon, color)
        });
        let chosen = self.seen.project.as_deref();
        // One that was just named has no other task yet.
        let named = self.seen.project.iter().filter(|p| !self.seen.projects.contains(p));
        let projects = named.chain(&self.seen.projects).map(|p| {
            // The chosen one again takes the task out of it.
            if chosen == Some(p.as_str()) {
                entry(p, true, |_| TaskEvent::Project(None)).mark("project-empty", c.fg_muted)
            } else {
                entry(p, false, |p| TaskEvent::Project(Some(p.to_owned()))).mark("project-empty", c.fg_muted)
            }
        });
        let me = cx.entity().downgrade();
        let new = Entry::new("New project", "", move |window, cx| {
            let _ = me.update(cx, |p, cx| p.name_project(window, cx));
        })
        .mark("add", c.fg_muted);
        let part = |label: &'static str, value: AnyElement| {
            div()
                .mb(tokens::SPACE_24)
                .child(
                    div()
                        .ml(tokens::SPACE_8)
                        .mb(tokens::SPACE_4)
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child(label),
                )
                .child(value)
        };
        let status = menu::value("task-status", RAIL_W, status.collect(), "", c.fg_muted);
        let project = if let Some((input, _)) = &self.naming {
            kit::field(c)
                .debug_selector(|| "task-new-project".into())
                .child(Input::new(input).appearance(false))
                .into_any_element()
        } else {
            let entries = projects.chain([new.apart()]).collect();
            menu::value("task-project", RAIL_W, entries, "Add to a project", c.fg_muted).into_any_element()
        };
        // A subtask is in the project of its task.
        let own = self.seen.parent.is_none();
        if self.narrow {
            return div()
                .flex()
                .flex_wrap()
                .ml(-tokens::SPACE_8)
                .mb(tokens::SPACE_16)
                .child(status)
                .children(own.then_some(project));
        }
        div()
            .flex_none()
            .w(RAIL_W)
            .pt(tokens::SPACE_4)
            .child(part("Status", status.into_any_element()))
            .children(own.then(|| part("Project", project)))
    }

    // The list of designs over the page.
    fn picker_el(&self, c: &Colors) -> Option<Div> {
        let list = self.picking()?.clone();
        Some(
            div()
                .occlude()
                .absolute()
                .inset_0()
                .flex()
                .items_start()
                .justify_center()
                .pt(px(80.))
                .px(tokens::SPACE_24)
                .bg(c.surf_bg.opacity(0.6))
                .child(list),
        )
    }
}

impl Render for TaskPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        self.follow_larger(window, cx);
        cx.defer_in(window, |p, window, cx| {
            p.want_pictures(window, cx);
            p.follow_failures(window, cx);
        });
        if let Some(larger) = self.larger_el(&c, cx) {
            return larger.into_any_element();
        }
        let note = self.note.clone().map(|text| kit::error_line(text, &c).px_0());
        let adding = (self.adding > 0).then(|| kit::note_line("Adding…", &c).px_0());
        let over = c.list_hover;
        let narrow = self.narrow;
        let article = div()
            .flex_1()
            .min_w_0()
            .max_w(TEXT_W)
            .child(self.title_el(&c, cx))
            .children(narrow.then(|| self.rail_el(&c, cx)))
            .child(self.body_el(&c, cx))
            .children(adding)
            .children(note)
            .children(self.adds_el(&c, cx))
            .children(self.first_el(&c, cx))
            .children(self.subtasks_el(&c, cx))
            .children(self.create_el(&c, cx));
        let page = div()
            .id("task-scroll")
            .debug_selector(|| "board-task".into())
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .restrict_scroll_to_axis()
            .track_scroll(&self.scroll)
            .drag_over::<ExternalPaths>(move |d, _, _, _| d.bg(over))
            .on_drop(cx.listener(|p, files: &ExternalPaths, window, cx| {
                p.add_paths(files.paths().to_vec(), window, cx);
            }))
            .child(
                div()
                    .flex()
                    .items_start()
                    .gap(px(56.))
                    .pt(if narrow { tokens::SPACE_24 } else { px(48.) })
                    .pl(if narrow { tokens::SPACE_24 } else { px(72.) })
                    .pr(if narrow {
                        tokens::SPACE_24
                    } else {
                        tokens::SPACE_24 + tokens::SPACE_16
                    })
                    .pb(px(72.))
                    .child(article)
                    .children((!narrow).then(|| self.rail_el(&c, cx))),
            );
        div()
            .relative()
            .flex()
            .flex_col()
            .size_full()
            .bg(c.surf_bg)
            .child(self.head_el(&c, cx))
            .child(page)
            .children(self.picker_el(&c))
            .into_any_element()
    }
}
