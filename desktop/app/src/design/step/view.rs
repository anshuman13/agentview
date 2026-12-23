// How the design beside the chat draws: the steps on top, the screens' tabs, the bar with the versions and states, the
// design with the notes pinned on it, and the foot. The web view covers what GPUI draws there, so the field for a note
// stands under the design and every menu hides the page while it is open.
use gpui_kit::component::input::{Escape, Input};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::DesignStep;
use super::rules::{self, Body};
use crate::protocol::{BuildDesign, DesignScreen, DesignStage, DesignVersion};
use crate::shell::frames;
use crate::theme::kit::Tip as _;
use crate::theme::{Colors, Theme, kit, tokens};

const HEAD_H: Pixels = px(48.);
pub(super) const PAD: Pixels = px(22.);
// The notes under the design scroll past this height.
pub(super) const NOTES_H: Pixels = px(132.);

impl Render for DesignStep {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("design", cx);
        // A menu takes the keys while it is open.
        self.covered = window.context_stack().iter().any(|k| k.contains("PopupMenu"));
        let page = self.page_now(cx);
        let stale = match &page {
            Some(_) => !self.shows || page != self.held || self.pins_now() != self.pins,
            None => self.shows,
        };
        if stale {
            cx.defer_in(window, |s, window, cx| s.sync(window, cx));
        }
        // Compare has a picture for each theme.
        if self.on_show()
            && self
                .compared_files(cx)
                .iter()
                .any(|(f, _)| !self.pictures.contains_key(f))
        {
            cx.defer_in(window, |s, _, cx| s.changed(cx));
        }
        let c = Theme::of(cx).c;
        let root = div()
            .id("design-step")
            .debug_selector(|| "design-step".into())
            .flex()
            .flex_col()
            .size_full()
            .bg(c.surf_bg)
            .text_color(c.fg)
            .text_size(tokens::TEXT_BODY)
            .on_action(cx.listener(|s, _: &Escape, _, cx| s.drop_draft(cx)))
            .when(!self.instead, |d| d.border_l_1().border_color(c.border));
        let failed = self.failed.clone().map(|why| {
            let retry = kit::button("design-retry", "Retry", &c).on_click(cx.listener(|s, _, _, cx| s.load(cx)));
            div()
                .flex_none()
                .p(tokens::SPACE_12)
                .child(kit::failed(why, Some(retry), &c))
        });
        let Some(d) = self.design.clone() else {
            return root.child(self.head(None, &c, cx)).children(failed);
        };
        let root = root.child(self.head(Some(&d), &c, cx)).children(failed);
        match self.body() {
            Some(Body::Choose) => root.child(self.choice(&d, &c, cx)),
            Some(Body::Compare) => root.children(self.compare(&d, &c, cx)),
            body => {
                let screen = rules::screen(&d, &self.pick).cloned();
                let tabs = d.screens.iter().filter(|s| s.designed);
                let tabs = tabs.map(|s| (s, s.approved.is_some()));
                root.child(self.tabs(tabs, screen.as_ref(), &c, cx))
                    .children(screen.as_ref().map(|s| self.bar(&d, s, &c, cx)))
                    .child(self.stage(body, screen.as_ref(), &c, cx))
                    .children(self.notes(&c, cx))
                    .child(self.foot(&d, screen.as_ref(), &c, cx))
            }
        }
    }
}

pub(super) fn small(text: impl Into<SharedString>, color: Hsla) -> Div {
    div().text_size(tokens::TEXT_SMALL).text_color(color).child(text.into())
}

pub(super) fn state_picker(states: &[String], now: &str, c: &Colors, cx: &Context<DesignStep>) -> Div {
    let items = states.iter().map(|state| {
        let to = state.clone();
        kit::seg_item(
            SharedString::from(format!("design-state-{state}")),
            state_name(state),
            *state == now,
            c,
        )
        .debug_selector(|| format!("design-state-{state}"))
        .on_click(cx.listener(move |s, _, _, cx| s.set_state(to.clone(), cx)))
    });
    kit::segmented(items, c)
}

// The number of a note or a difference.
pub(super) fn number(n: usize, c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .size(px(20.))
        .rounded_full()
        .bg(c.accent)
        .text_color(c.surf_bg)
        .text_size(tokens::TEXT_META)
        .font_weight(FontWeight::SEMIBOLD)
        .child(n.to_string())
}

pub(super) fn state_name(state: &str) -> &'static str {
    match state {
        "empty" => "Empty",
        "loading" => "Loading",
        "failed" => "Failed",
        _ => "Filled",
    }
}

impl DesignStep {
    fn head(&self, d: Option<&BuildDesign>, c: &Colors, cx: &Context<Self>) -> Div {
        let title = d.map_or_else(|| "Design".to_owned(), |d| d.title.clone());
        let at = d.map_or(0, |d| rules::order(d.step));
        let steps = rules::STEPS.iter().enumerate().map(|(i, (_, name))| {
            let (on, done) = (i == at, i < at);
            div()
                .flex()
                .flex_none()
                .items_center()
                .gap(tokens::SPACE_4)
                .h(px(26.))
                .px(tokens::SPACE_8)
                .rounded(tokens::R_CONTROL)
                .text_size(tokens::TEXT_SMALL)
                .text_color(if on { c.fg_strong } else { c.fg_muted })
                .when(on, |s| s.bg(c.list_selected).font_weight(FontWeight::MEDIUM))
                .children(done.then(|| kit::icon("check", px(14.), c.ok)))
                .child(if done {
                    (*name).to_owned()
                } else {
                    format!("{} {name}", i + 1)
                })
        });
        let close = cx.listener(|s, _: &ClickEvent, _, cx| s.open(false, cx));
        let (back, close) = if self.instead {
            let back = kit::icon_button("design-back", "arrow-left", c).tip("Back to the chat");
            (Some(back.on_click(close)), None)
        } else {
            let shut = kit::icon_button("design-close", "close", c).tip("Close the design");
            (None, Some(shut.on_click(close)))
        };
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_8)
            .h(HEAD_H)
            .px(tokens::SPACE_16)
            .border_b_1()
            .border_color(c.border)
            .children(back)
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(title),
            )
            .child(div().flex().flex_none().gap(tokens::SPACE_2).children(steps))
            .children(close)
    }

    // The screens, each with whether it has your yes.
    pub(super) fn tabs<'a>(
        &self,
        screens: impl Iterator<Item = (&'a DesignScreen, bool)>,
        on: Option<&DesignScreen>,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Stateful<Div> {
        let tabs = screens.map(|(s, yes)| {
            let (id, hover) = (s.id.clone(), c.fg_strong);
            let picked = on.is_some_and(|o| o.id == s.id);
            div()
                .id(SharedString::from(format!("design-tab-{id}")))
                .debug_selector(|| format!("design-tab-{id}"))
                .flex()
                .flex_none()
                .items_center()
                .gap(tokens::SPACE_4)
                .h(px(40.))
                .border_b_2()
                .border_color(if picked { c.fg_strong } else { transparent_black() })
                .text_size(tokens::TEXT_SMALL)
                .text_color(if picked { c.fg_strong } else { c.fg_muted })
                .when(picked, |t| t.font_weight(FontWeight::MEDIUM))
                .cursor_pointer()
                .hover(move |t| t.text_color(hover))
                .children(yes.then(|| kit::icon("check", px(14.), c.ok)))
                .child(s.name.clone())
                .on_click(cx.listener(move |s, _, _, cx| s.show_screen(&id, cx)))
        });
        div()
            .id("design-tabs")
            .flex()
            .flex_none()
            .gap(tokens::SPACE_16)
            .px(tokens::SPACE_16)
            .border_b_1()
            .border_color(c.border)
            .overflow_x_scroll()
            .children(tabs)
    }

    // The versions, with the one being drawn, and the states of the version on show.
    fn bar(&self, d: &BuildDesign, s: &DesignScreen, c: &Colors, cx: &Context<Self>) -> Div {
        let on = self.version().map(|(_, v)| v.version);
        let mut versions: Vec<Stateful<Div>> = s
            .versions
            .iter()
            .map(|v| {
                let (n, id) = (v.version, s.id.clone());
                kit::seg_item(("design-version", n as usize), format!("v{n}"), on == Some(n), c)
                    .debug_selector(|| format!("design-version-{n}"))
                    .on_click(cx.listener(move |s, _, _, cx| s.show(id.clone(), n, cx)))
            })
            .collect();
        let known = |n: u32| s.versions.iter().any(|v| v.version == n);
        if let Some(n) = rules::drawn(d, s).filter(|n| !known(*n)) {
            versions.push(
                kit::seg_item(("design-version", n as usize), format!("v{n}"), on.is_none(), c)
                    .debug_selector(|| format!("design-version-{n}"))
                    .on_click(cx.listener(move |s, _, _, cx| s.show_drawn(n, cx))),
            );
        }
        let states = self.version().filter(|(_, v)| v.problem.is_none()).map(|(_, v)| {
            let now = rules::state(v, &self.state);
            state_picker(&v.states, &now, c, cx)
        });
        div()
            .flex()
            .flex_none()
            .items_center()
            .justify_between()
            .gap(tokens::SPACE_8)
            .min_h(HEAD_H)
            .px(tokens::SPACE_16)
            .border_b_1()
            .border_color(c.border)
            .child(
                div()
                    .flex()
                    .min_w_0()
                    .items_center()
                    .gap(tokens::SPACE_12)
                    .children((!versions.is_empty()).then(|| kit::segmented(versions, c)))
                    .children(self.note().map(|n| small(n, c.fg_muted).truncate())),
            )
            .children(states)
    }

    // The design itself, or what is there instead of it.
    fn stage(&self, body: Option<Body>, screen: Option<&DesignScreen>, c: &Colors, cx: &Context<Self>) -> Div {
        let stage = div().flex_1().min_h_0().p(PAD).bg(c.surf_panel);
        let centre = |said: Div| {
            stage_centre(
                said.flex()
                    .flex_col()
                    .items_center()
                    .gap(tokens::SPACE_12)
                    .max_w(px(420.)),
            )
        };
        let title = |text: String| {
            div()
                .text_center()
                .font_weight(FontWeight::MEDIUM)
                .text_color(c.fg_strong)
                .child(text)
        };
        let said = match body {
            Some(Body::Drawing(n)) => centre(
                div().child(title(format!("Drawing version {n}"))).child(
                    kit::button("design-stop", "Stop", c)
                        .debug_selector(|| "design-stop".into())
                        .on_click(cx.listener(|s, _, _, cx| s.stop(cx))),
                ),
            ),
            Some(Body::Unfinished(n)) => {
                let why = self.run.as_ref().map(|r| r.why.clone()).unwrap_or_default();
                centre(
                    div()
                        .child(title(format!("Version {n} is not finished")))
                        .children((!why.is_empty()).then(|| small(why, c.fg_muted).text_center()))
                        .child(self.again(c, cx)),
                )
            }
            Some(Body::Version(v)) => match (&v.problem, self.page.as_ref().and_then(|r| r.got.as_ref())) {
                (Some(why), _) => centre(div().child(title(why.clone())).children(self.others(screen, &v, c, cx))),
                (None, Some(Err(why))) => {
                    let retry =
                        kit::button("design-read", "Retry", c).on_click(cx.listener(|s, _, _, cx| s.read_again(cx)));
                    return stage.child(kit::failed(format!("Could not load the design: {why}"), Some(retry), c));
                }
                (None, Some(Ok(_))) => return stage.child(self.design_el(c, cx)),
                (None, None) => return stage.child(kit::empty("Loading…", c)),
            },
            _ => centre(div().child(small("No version yet", c.fg_muted))),
        };
        stage.child(said)
    }

    pub(super) fn again(&self, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        kit::button("design-again", "Try again", c)
            .debug_selector(|| "design-again".into())
            .when(self.busy, |b| b.opacity(0.5))
            .on_click(cx.listener(|s, _, _, cx| s.try_again(cx)))
    }

    // The versions that can be shown in place of one that cannot.
    fn others(
        &self,
        screen: Option<&DesignScreen>,
        gone: &DesignVersion,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Option<Div> {
        let s = screen?;
        let fine = s
            .versions
            .iter()
            .filter(|v| v.version != gone.version && v.problem.is_none());
        let buttons: Vec<Stateful<Div>> = fine
            .map(|v| {
                let (n, id) = (v.version, s.id.clone());
                kit::button(("design-other", n as usize), format!("Show version {n}"), c)
                    .on_click(cx.listener(move |s, _, _, cx| s.show(id.clone(), n, cx)))
            })
            .collect();
        (!buttons.is_empty()).then(|| div().flex().flex_wrap().gap(tokens::SPACE_8).children(buttons))
    }

    // The page, with the picture of the reference on its left while they are compared.
    fn design_el(&self, c: &Colors, cx: &Context<Self>) -> Div {
        let page = div().flex_1().min_w_0().h_full().child(self.preview.clone());
        let reference = self.version().filter(|_| self.compares);
        let reference = reference.and_then(|(s, _)| {
            let picture = self.picture(s.picture.as_ref()?, s, Vec::new(), c, cx);
            Some(div().flex_1().min_w_0().h_full().child(picture))
        });
        div()
            .flex()
            .size_full()
            .gap(tokens::SPACE_16)
            .children(reference)
            .child(page)
    }

    // The notes of this version that were not sent, and the field for the one being written.
    fn notes(&self, c: &Colors, cx: &Context<Self>) -> Option<Stateful<Div>> {
        let (s, v) = self.version().filter(|(_, v)| v.problem.is_none())?;
        let own = rules::notes(s, v.version);
        if own.is_empty() && self.draft.is_none() {
            return None;
        }
        let field = |n: usize| {
            div()
                .flex()
                .flex_none()
                .items_center()
                .gap(tokens::SPACE_8)
                .debug_selector(|| "design-note-field".into())
                .child(number(n, c))
                .child(
                    kit::field(c)
                        .flex_1()
                        .h(px(30.))
                        .child(div().flex_1().child(Input::new(&self.field).appearance(false))),
                )
                .child(
                    kit::action("design-note-keep", "Pin note", "check", c)
                        .on_click(cx.listener(|s, _, _, cx| s.keep_note(cx))),
                )
                .child(
                    kit::action("design-note-cancel", "Cancel", "close", c)
                        .on_click(cx.listener(|s, _, _, cx| s.drop_draft(cx))),
                )
        };
        let writes = self.draft.as_ref();
        let rows = own.iter().enumerate().map(|(i, note)| {
            if writes.is_some_and(|d| d.at == Some(i)) {
                return field(i + 1).into_any_element();
            }
            let other = (note.state != rules::state(v, &self.state)).then(|| state_name(&note.state));
            let (hover, strong) = (c.card_hover, c.fg);
            div()
                .id(("design-note", i))
                .debug_selector(|| format!("design-note-{i}"))
                .flex()
                .flex_none()
                .items_center()
                .gap(tokens::SPACE_8)
                .min_h(px(30.))
                .rounded(tokens::R_CONTROL)
                .cursor_pointer()
                .hover(move |d| d.bg(hover))
                .child(number(i + 1, c))
                .child(small(note.text.clone(), strong).flex_1().min_w_0().truncate())
                .children(other.map(|name| small(name, c.fg_muted).flex_none()))
                .child(
                    kit::icon_button(("design-note-remove", i), "close", c)
                        .tip("Remove this note")
                        .on_click(cx.listener(move |s, _, _, cx| {
                            cx.stop_propagation();
                            s.remove_note(i, cx);
                        })),
                )
                .on_click(cx.listener(move |s, _, window, cx| s.edit_note(i, window, cx)))
                .into_any_element()
        });
        let rows: Vec<AnyElement> = rows.collect();
        let new = writes.filter(|d| d.at.is_none()).map(|_| field(own.len() + 1));
        Some(
            div()
                .id("design-notes")
                .flex()
                .flex_col()
                .flex_none()
                .max_h(NOTES_H)
                .overflow_y_scroll()
                .gap(tokens::SPACE_4)
                .px(tokens::SPACE_16)
                .py(tokens::SPACE_8)
                .border_t_1()
                .border_color(c.border)
                // The new one first, so it is in view.
                .children(new)
                .children(rows),
        )
    }

    fn foot(&self, d: &BuildDesign, screen: Option<&DesignScreen>, c: &Colors, cx: &Context<Self>) -> Div {
        let reference = screen.and_then(|s| s.picture.as_ref().and(s.reference.as_ref()));
        let shown = self.version();
        let compare = reference.filter(|_| shown.is_some()).map(|r| {
            let label = if self.compares {
                format!("Hide {}", r.name)
            } else {
                format!("Compare with {}", r.name)
            };
            kit::button("design-compare", label, c)
                .debug_selector(|| "design-compare".into())
                .on_click(cx.listener(|s, _, _, cx| {
                    s.compares = !s.compares;
                    s.changed(cx);
                }))
        });
        let approve = shown.filter(|_| d.step == DesignStage::Design).map(|(s, v)| {
            if s.approved == Some(v.version) {
                return kit::primary_off("design-approve", "Approved", "check", c);
            }
            let label = format!("Approve {}", s.name);
            if self.approvable().is_none() {
                return kit::primary_off("design-approve", label, "check", c);
            }
            kit::primary("design-approve", label, "check", c).on_click(cx.listener(|s, _, _, cx| s.approve(cx)))
        });
        let stuck = self.run.as_ref().filter(|r| rules::is_stuck(d, r));
        let undone = !self.running() && self.note().is_some();
        let again = (stuck.is_some() || undone).then(|| self.again(c, cx));
        let (says, tone) = match (&self.refused, stuck) {
            (Some(why), _) => (why.clone(), c.err),
            (None, Some(run)) => (run.why.clone(), c.fg),
            (None, None) => (rules::foot(d, self.running(), &self.pick), c.fg_muted),
        };
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_8)
            .min_h(px(52.))
            .px(tokens::SPACE_16)
            .py(tokens::SPACE_8)
            .border_t_1()
            .border_color(c.border)
            .child(small(says, tone).flex_1().min_w_0())
            .children(again)
            .children(compare)
            .children(approve.map(|b| b.debug_selector(|| "design-approve".into())))
    }
}

pub(super) fn stage_centre(said: Div) -> Div {
    div().flex().size_full().items_center().justify_center().child(said)
}
