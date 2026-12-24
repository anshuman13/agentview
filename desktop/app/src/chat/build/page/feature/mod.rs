// The page of a feature that is built: the page of its plan, with what it asks you first and how far each task is.
// rules.rs says what each row reads and when it can be paused.
mod rules;

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::pictures::{self, Labelled};
use super::plan::{looks, open_row, section, small};
use super::{BuildPage, Side};
use crate::protocol::{BuildAct, BuildPart, BuildScreen, BuildView};
use crate::theme::{Colors, Theme, kit, tokens};
pub(super) use rules::feature_steps;
use rules::{Hold, Mark, WorkRow};

const ROW: Pixels = px(44.);
const MARK: Pixels = px(16.);
const STATUS_W: Pixels = px(160.);

// The feature of a build that has only one, whose page the build opens on. A build that ended has its result.
pub(super) fn alone(view: &BuildView) -> Option<&BuildPart> {
    rules::only_feature(view).filter(|_| view.result.is_none())
}

fn mark(mark: Mark, c: &Colors) -> Svg {
    let (name, tone) = match mark {
        Mark::Waiting => ("status-backlog", c.fg_muted),
        Mark::Working => ("status-progress", c.needs),
        Mark::NeedsYou => ("question", c.needs),
        Mark::NotBuilt => ("circle-slash", c.fg_muted),
        Mark::Done => ("pass-filled", c.ok),
    };
    kit::icon(name, MARK, tone)
}

// One that is not built or drawn yet shows the screen as it was.
fn screen_name(s: &BuildScreen) -> String {
    if s.real.is_none() && s.drawing.is_none() {
        format!("{} today", s.name)
    } else {
        s.name.clone()
    }
}

// How many states its picture is drawn in. A real one shows a single state.
fn states(s: &BuildScreen, picture: &Labelled) -> usize {
    let drawn = s.drawing.as_ref().filter(|_| picture.label == "Drawing");
    drawn.map_or(1, |d| d.states.len())
}

impl BuildPage {
    // The feature whose page is open: the only one, or the part you opened.
    pub(super) fn feature_on<'a>(&self, view: &'a BuildView) -> Option<&'a BuildPart> {
        alone(view).or_else(|| {
            let (_, open) = self.part_on()?;
            view.parts.iter().find(|p| p.id == open.id)
        })
    }

    pub(super) fn feature_body(
        &self,
        view: &BuildView,
        part: &BuildPart,
        c: &Colors,
        cx: &Context<Self>,
    ) -> AnyElement {
        // The plan tells more of it than the build.
        let plan = self.plan_on();
        let text = plan.map_or_else(|| part.text.clone(), |p| p.goal.clone());
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .child(Self::page_top(&view.sum.title, text, c))
            .children(self.question_panel(view, false, c, cx))
            .children(self.built_looks(view, part, c, cx))
            .child(self.work_table(view, part, c, cx))
            .children(plan.and_then(|p| self.behaviour(p, c, cx)))
            .into_any_element()
    }

    // The real screens in place of the drawings as they come. One opens the first task that changes it.
    fn built_looks(&self, view: &BuildView, part: &BuildPart, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let dark = Theme::of(cx).dark;
        let own = view.screens.iter().filter(|s| part.screens.contains(&s.id));
        let mut all: Vec<_> = own
            .filter_map(|s| Some((s, pictures::latest(view, s, "filled", dark)?)))
            .collect();
        all.sort_by_key(|(_, p)| p.shot.phone);
        if all.is_empty() {
            return None;
        }
        let phones = all.iter().filter(|(_, p)| p.shot.phone).count();
        let app = self.look_app(all.len(), phones);
        let shown = all
            .iter()
            .filter(|(_, p)| app.is_none_or(|phone| p.shot.phone == phone));
        let shown = shown.map(|(s, p)| {
            let fit = self.look_fit(&p.shot);
            let picture = self.framed(&s.id, &p.shot, (screen_name(s), states(s, p)), fit, c, cx);
            match s.tasks.first().copied() {
                Some(n) => picture.on_click(cx.listener(move |p, _, _, cx| p.open_task(n, cx))),
                None => picture.cursor_default(),
            }
        });
        let tabs = app.map(|phone| Self::app_tabs(phone, c, cx));
        Some(section("How it looks", tabs, c).child(looks(shown)))
    }

    fn work_table(&self, view: &BuildView, part: &BuildPart, c: &Colors, cx: &Context<Self>) -> Div {
        let asks: Vec<u32> = self.asks_on(view, cx).iter().filter_map(|q| q.ask.task).collect();
        let head = div()
            .flex()
            .gap(tokens::SPACE_12)
            .child(small("Name", c.fg_muted).flex_1())
            .child(small("Status", c.fg_muted).flex_none().w(STATUS_W));
        let rows = rules::work_rows(view, part, &asks);
        let rows = rows.iter().map(|row| self.work_row(view, row, c, cx));
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .child(head)
            .child(div().flex().flex_col().children(rows))
    }

    // It opens what its agent does. The check has no agent.
    fn work_row(&self, view: &BuildView, row: &WorkRow, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let n = row.n;
        let check = view.steps.iter().any(|s| s.n == n && s.kind == "check");
        let status = div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_8)
            .w(STATUS_W)
            .whitespace_nowrap()
            .child(mark(row.mark, c))
            .child(row.status());
        let name = kit::cut(row.name.clone())
            .flex_1()
            .min_w_0()
            .font_weight(FontWeight::MEDIUM)
            .text_color(c.fg_strong);
        let el = if check {
            kit::still_row(("build-row", n)).mx(-kit::ROW_PAD)
        } else {
            open_row(("build-row", n), c).on_click(cx.listener(move |p, _, _, cx| {
                if p.log_task() == Some(n) {
                    p.close_side(cx);
                } else {
                    p.open_task(n, cx);
                }
            }))
        };
        el.debug_selector(move || format!("build-row-{n}"))
            .h(ROW)
            .when(self.side == Some(Side::Task(n)), |d| d.bg(c.list_selected))
            .child(name)
            .child(status)
    }

    // Pause and Resume of the feature. No button while a question stands on its page.
    pub(super) fn hold_button(
        &self,
        view: &BuildView,
        part: &BuildPart,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Option<Stateful<Div>> {
        let hold = rules::hold(view, part, !self.asks_on(view, cx).is_empty())?;
        let feature = Some(part.id.clone());
        let (id, label, act) = match hold {
            Hold::Pause => ("build-page-pause", "Pause", BuildAct::Pause { now: false, feature }),
            Hold::Resume => ("build-page-resume", "Resume", BuildAct::Resume { feature }),
        };
        let button = kit::button(id, label, c)
            .debug_selector(move || id.into())
            .on_click(cx.listener(move |p, _, _, cx| p.tell(act.clone(), cx)));
        Some(button)
    }
}
