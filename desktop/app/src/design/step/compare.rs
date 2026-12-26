// The end of a build with a design: a built screen beside its approved version, the differences numbered on the picture,
// and your answer. The design is the web view of view.rs; the pictures are drawn here, as wide as that page.
use gpui_kit::component::input::Input;
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use super::DesignStep;
use super::rules;
use super::view::{PAD, small, stage_centre, state_picker};
use crate::design::notes::{NOTES_H, number, state_name};
use crate::design::preview::frame_width;
use crate::protocol::{BuildDesign, DesignAct, DesignDifference, DesignScreen, DesignStage, DesignVersion};
use crate::theme::{Colors, Theme, kit, tokens};

impl DesignStep {
    // The screen on show in Compare, none in any other step.
    pub(super) fn compared(&self) -> Option<&DesignScreen> {
        let d = self.design.as_ref().filter(|d| d.step == DesignStage::Compare)?;
        rules::compared(d, &self.pick)
    }

    // The version you approved of it.
    pub(super) fn approved(&self) -> Option<(&DesignScreen, &DesignVersion)> {
        let s = self.compared()?;
        Some((s, rules::approved(s)?))
    }

    // The state on show: in Compare one the screen has, else the one you picked.
    pub(super) fn state_on(&self, s: &DesignScreen) -> String {
        let states = self.compared().map(|_| rules::built_states(s)).unwrap_or_default();
        let own = states.iter().find(|x| **x == self.state).or(states.first());
        own.unwrap_or(&self.state).clone()
    }

    // The pictures of the screen on show, each with the time of the design: a new one keeps its name.
    pub(super) fn compared_files(&self, cx: &App) -> Vec<(String, f64)> {
        let Some(s) = self.compared() else { return Vec::new() };
        let run = self.run.as_ref().and_then(|r| r.design.as_ref());
        let at = run.map_or(0., |d| d.at);
        let theme = theme(cx);
        let built = rules::built_picture(s, &self.state_on(s), theme).map(|p| p.file.clone());
        built.into_iter().chain(before(s, theme)).map(|f| (f, at)).collect()
    }

    fn takes_look(&self, s: &DesignScreen, cx: &App) -> bool {
        let running = self.store.read(cx).chats.session.running == Some(true);
        self.run.as_ref().is_some_and(|r| rules::takes_look(s, r, running))
    }

    fn accept(&mut self, cx: &mut Context<Self>) {
        let Some(screen) = self.compared().filter(|_| !self.busy).map(|s| s.id.clone()) else {
            return;
        };
        // On to the next screen that waits.
        self.act(DesignAct::Accept { screen }, cx, |s, ok, _| {
            if ok {
                s.pick = None;
            }
        })
        .detach();
    }

    fn write_back(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(s) = self.compared() else { return };
        let (id, text) = (
            s.id.clone(),
            s.back.as_ref().map(|b| b.text.clone()).unwrap_or_default(),
        );
        self.field.update(cx, |i, cx| i.set_value(text, window, cx));
        self.field.read(cx).focus_handle(cx).focus(window, cx);
        self.returns = Some(id);
        self.refused = None;
        cx.notify();
    }

    // The note stays in the field until the server has it.
    pub(super) fn send_back(&mut self, cx: &mut Context<Self>) {
        let Some(screen) = self.returns.clone().filter(|_| !self.busy) else {
            return;
        };
        let text = self.field.read(cx).value().trim().to_owned();
        if text.is_empty() && self.compared().is_none_or(needs_note) {
            self.refused = Some("Say what to change on this screen".into());
            return cx.notify();
        }
        self.act(DesignAct::Back { screen, text }, cx, |s, ok, _| {
            if ok {
                (s.pick, s.returns) = (None, None);
            }
        })
        .detach();
    }

    pub(super) fn compare(&self, d: &BuildDesign, c: &Colors, cx: &Context<Self>) -> Vec<AnyElement> {
        let Some(s) = self.compared() else {
            let none = kit::empty("This build has no screens to compare", c);
            return vec![div().p(PAD).child(none).into_any_element()];
        };
        let state = self.state_on(s);
        let states = rules::built_states(s);
        let bar = (states.len() > 1).then(|| {
            div()
                .flex()
                .flex_none()
                .items_center()
                .justify_end()
                .h(tokens::H_BAR)
                .px(tokens::SPACE_16)
                .border_b_1()
                .border_color(c.border)
                .child(state_picker(&states, &state, c, cx))
        });
        let side = |label: String, body: Div| {
            div()
                .flex()
                .flex_col()
                .flex_1()
                .min_w_0()
                .h_full()
                .gap(tokens::SPACE_8)
                .child(small(label, c.fg_strong).flex_none().font_weight(FontWeight::MEDIUM))
                .child(div().flex_1().min_h_0().child(body))
        };
        let sides = div()
            .flex()
            .flex_1()
            .min_h_0()
            .gap(tokens::SPACE_16)
            .p(PAD)
            .bg(c.surf_panel)
            .child(side(rules::designed_label(s), self.designed_side(s, c, cx)))
            .child(side("Built".into(), self.built_side(s, &state, c, cx)));
        let tabs = self.tabs(d.screens.iter().map(|s| (s, s.accepted)), Some(s), c, cx);
        [
            Some(tabs.into_any_element()),
            bar.map(IntoElement::into_any_element),
            Some(sides.into_any_element()),
            self.found(s, &state, c, cx).map(IntoElement::into_any_element),
            self.back_field(c, cx).map(IntoElement::into_any_element),
            Some(self.compare_foot(d, s, c, cx).into_any_element()),
        ]
        .into_iter()
        .flatten()
        .collect()
    }

    fn designed_side(&self, s: &DesignScreen, c: &Colors, cx: &Context<Self>) -> Div {
        if let Some(v) = rules::approved(s) {
            let got = self.page.as_ref().filter(|r| r.is(&v.file, v.at));
            return match (&v.problem, got.and_then(|r| r.got.as_ref())) {
                (Some(why), _) => reason(why.clone(), c),
                (None, Some(Ok(_))) => div().size_full().child(self.preview.clone()),
                (None, Some(Err(why))) => {
                    let retry =
                        kit::button("design-read", "Retry", c).on_click(cx.listener(|s, _, _, cx| s.read_again(cx)));
                    div().child(kit::failed(format!("Could not load the design: {why}"), Some(retry), c))
                }
                (None, None) => reason("Loading…", c),
            };
        }
        match before(s, theme(cx)) {
            Some(file) => self.picture(&file, s, Vec::new(), c, cx),
            None if s.undesigned => reason("This screen was built without a design", c),
            None => reason("There is no picture from before the build", c),
        }
    }

    fn built_side(&self, s: &DesignScreen, state: &str, c: &Colors, cx: &Context<Self>) -> Div {
        let Some(b) = &s.built else {
            let running = self.running();
            return reason(
                if running {
                    "An agent takes a picture of it and compares it"
                } else {
                    "The built screen is not compared yet"
                },
                c,
            );
        };
        let Some(p) = rules::built_picture(s, state, theme(cx)) else {
            let why = b.problem.clone().filter(|p| !p.is_empty());
            return reason(why.unwrap_or_else(|| "There is no picture of this state".into()), c);
        };
        let all = b.differences.iter().enumerate().filter(|(_, x)| x.state == state);
        self.picture(&p.file, s, all.map(|(i, x)| (i + 1, x)).collect(), c, cx)
    }

    // A picture as wide as the design's page beside it, from the top; a taller one scrolls.
    pub(super) fn picture(
        &self,
        file: &str,
        s: &DesignScreen,
        found: Vec<(usize, &DesignDifference)>,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Div {
        let image = match self.pictures.get(file).and_then(|r| r.got.as_ref()) {
            Some(Ok(image)) => image.clone(),
            Some(Err(why)) => {
                let name = file.to_owned();
                let retry = kit::button("design-picture-read", "Retry", c).on_click(cx.listener(move |s, _, _, cx| {
                    s.pictures.remove(&name);
                    s.changed(cx);
                }));
                return div().child(kit::failed(format!("Picture not loaded: {why}"), Some(retry), c));
            }
            None => return reason("Loading…", c),
        };
        let view = cx.entity();
        let measure = canvas(
            move |b, _, cx| {
                view.update(cx, |s, cx| {
                    if s.room != b.size {
                        s.room = b.size;
                        cx.notify();
                    }
                });
            },
            |_, (), _, _| {},
        );
        let w = frame_width(&s.app, self.room);
        let pins = found.into_iter().map(|(n, x)| {
            let at = |percent: f64| relative((percent / 100.).clamp(0., 1.) as f32);
            div()
                .absolute()
                .left(at(x.x))
                .top(at(x.y))
                .child(number(n, c).absolute().left(-tokens::SPACE_8).top(-tokens::SPACE_8))
        });
        let framed = div()
            .relative()
            .flex_none()
            .w(w)
            .child(img(image).w(w).rounded(tokens::R_CONTROL))
            .child(
                div()
                    .absolute()
                    .inset_0()
                    .rounded(tokens::R_CONTROL)
                    .border_1()
                    .border_color(c.border),
            )
            .children(pins);
        div()
            .relative()
            .size_full()
            .child(measure.absolute().size_full())
            .child(
                div()
                    .id(SharedString::from(format!("design-picture-{file}")))
                    .flex()
                    .items_start()
                    .justify_center()
                    .size_full()
                    .overflow_y_scroll()
                    .child(framed),
            )
    }

    // The differences, and why a picture is missing while another shows. One of another state leads there.
    fn found(&self, s: &DesignScreen, state: &str, c: &Colors, cx: &Context<Self>) -> Option<Stateful<Div>> {
        let b = s.built.as_ref()?;
        let shows = rules::built_picture(s, state, theme(cx)).is_some();
        let problem = b.problem.as_ref().filter(|p| shows && !p.is_empty());
        let none = b.differences.is_empty() && shows && rules::approved(s).is_some();
        let rows = b.differences.iter().enumerate().map(|(i, x)| {
            let here = x.state == state;
            let (to, hover) = (x.state.clone(), c.card_hover);
            div()
                .id(("design-difference", i))
                .debug_selector(|| format!("design-difference-{i}"))
                .flex()
                .flex_none()
                .items_center()
                .gap(tokens::SPACE_8)
                .min_h(tokens::H_LIST)
                .rounded(tokens::R_CONTROL)
                .child(number(i + 1, c))
                .child(small(x.text.clone(), c.fg).flex_1().min_w_0())
                .when(!here, |d| {
                    d.cursor_pointer()
                        .hover(move |d| d.bg(hover))
                        .child(small(state_name(&x.state), c.fg_muted).flex_none())
                        .on_click(cx.listener(move |s, _, _, cx| s.set_state(to.clone(), cx)))
                })
        });
        let rows: Vec<Stateful<Div>> = rows.collect();
        let line = |text: String| small(text, c.fg_muted).flex_none().py(tokens::SPACE_4);
        (none || !rows.is_empty() || problem.is_some()).then(|| {
            div()
                .id("design-differences")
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
                .children(rows)
                .children(none.then(|| line("No differences found".into())))
                .children(problem.map(|p| line(p.clone())))
        })
    }

    // Under the design, since the web view covers what is drawn over it.
    fn back_field(&self, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        self.returns.as_ref()?;
        Some(
            div()
                .flex()
                .flex_none()
                .items_center()
                .gap(tokens::SPACE_8)
                .px(tokens::SPACE_16)
                .py(tokens::SPACE_8)
                .border_t_1()
                .border_color(c.border)
                .child(
                    kit::field(c)
                        .flex_1()
                        .h(tokens::H_LIST)
                        .debug_selector(|| "design-back-field".into())
                        .child(div().flex_1().child(Input::new(&self.field).appearance(false))),
                )
                .child(
                    kit::button("design-back-cancel", "Cancel", c)
                        .on_click(cx.listener(|s, _, _, cx| s.drop_draft(cx))),
                )
                .child(if self.busy {
                    kit::primary_off("design-back-send", "Send back", "arrow-left", c)
                } else {
                    kit::primary("design-back-send", "Send back", "arrow-left", c)
                        .debug_selector(|| "design-back-send".into())
                        .on_click(cx.listener(|s, _, _, cx| s.send_back(cx)))
                }),
        )
    }

    fn compare_foot(&self, d: &BuildDesign, s: &DesignScreen, c: &Colors, cx: &Context<Self>) -> Div {
        let writes = self.returns.is_some();
        let stopped = self.run.as_ref().filter(|r| rules::compare_stopped(r));
        let (says, tone) = match (&self.refused, stopped, &s.back) {
            (Some(why), ..) => (why.clone(), c.err),
            (None, Some(run), _) => (run.why.clone(), c.fg),
            _ if writes && needs_note(s) => ("Say what to change on this screen".into(), c.fg_muted),
            _ if writes => ("The numbered differences go along".into(), c.fg_muted),
            (.., Some(back)) => {
                let note = if back.text.is_empty() {
                    "the differences"
                } else {
                    &back.text
                };
                let says = format!("Sent back: {note}. It is built again once every screen has an answer.");
                (says, c.fg_muted)
            }
            _ => (rules::compare_foot(d, s), c.fg_muted),
        };
        let stop = self.running().then(|| {
            kit::button("design-stop", "Stop", c)
                .debug_selector(|| "design-stop".into())
                .on_click(cx.listener(|s, _, _, cx| s.stop(cx)))
        });
        let asks = !writes && self.takes_look(s, cx);
        let back = asks.then(|| {
            kit::button("design-send-back", "Send back", c)
                .debug_selector(|| "design-send-back".into())
                .on_click(cx.listener(|s, _, window, cx| s.write_back(window, cx)))
        });
        let right = asks.then(|| {
            let right = if self.busy {
                kit::primary_off("design-accept", "Looks right", "check", c)
            } else {
                kit::primary("design-accept", "Looks right", "check", c)
                    .on_click(cx.listener(|s, _, _, cx| s.accept(cx)))
            };
            right.debug_selector(|| "design-accept".into())
        });
        let accepted = s
            .accepted
            .then(|| kit::primary_off("design-accept", "Accepted", "check", c));
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_8)
            .min_h(tokens::H_ROW_TWO)
            .px(tokens::SPACE_16)
            .py(tokens::SPACE_8)
            .border_t_1()
            .border_color(c.border)
            .child(small(says, tone).flex_1().min_w_0())
            .children(stop)
            .children(stopped.map(|_| self.again(c, cx)))
            .children(back)
            .children(right)
            .children(accepted)
    }

    pub(super) fn compare_state(&self, cx: &App) -> Option<Value> {
        let (d, s) = (self.design.as_ref()?, self.compared()?);
        let state = self.state_on(s);
        let picture = rules::built_picture(s, &state, theme(cx));
        let read = picture.and_then(|p| self.pictures.get(&p.file)?.got.as_ref());
        Some(json!({
            "screen": s.name,
            "designed": rules::designed_label(s),
            "states": rules::built_states(s),
            "state": state,
            "picture": picture.map(|p| &p.file),
            "loaded": read.map(Result::is_ok),
            "differences": s.built.as_ref().map(|b| b.differences.iter().map(|x| &x.text).collect::<Vec<_>>()),
            "problem": s.built.as_ref().and_then(|b| b.problem.as_ref()),
            "asks": self.takes_look(s, cx),
            "accepted": d.screens.iter().filter(|s| s.accepted).map(|s| &s.name).collect::<Vec<_>>(),
            "back": s.back.as_ref().map(|b| &b.text),
            "writes": self.returns.as_ref().map(|_| self.field.read(cx).value().to_string()),
        }))
    }
}

fn theme(cx: &App) -> &'static str {
    if Theme::of(cx).dark { "dark" } else { "light" }
}

// The server refuses a Send back that says nothing.
fn needs_note(s: &DesignScreen) -> bool {
    s.built.as_ref().is_none_or(|b| b.differences.is_empty())
}

fn before(s: &DesignScreen, theme: &str) -> Option<String> {
    let own = s
        .before_build
        .iter()
        .find(|p| p.theme == theme)
        .or(s.before_build.first());
    own.map(|p| p.file.clone())
}

fn reason(text: impl Into<SharedString>, c: &Colors) -> Div {
    let said = div()
        .max_w(px(360.))
        .text_center()
        .text_color(c.fg_muted)
        .child(text.into());
    stage_centre(said)
        .px(tokens::SPACE_16)
        .rounded(tokens::R_CONTROL)
        .border_1()
        .border_color(c.border)
}
