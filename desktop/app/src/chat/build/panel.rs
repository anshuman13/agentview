// The list: what needs you, every task somebody works on, then Next by lane and Done. No tooltip in it: one would cover
// the rows beside it, so a title takes the lines it needs.
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::menu::{DropdownMenu, PopupMenuItem};
use gpui_kit::component::{Disableable, Icon, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Build;
use super::helpers::most;
use super::rules::{self, Act, DONE_SHOWN, Notice, Stand};
use super::task::muted;
use crate::protocol::{BuildFlow, FlowState, FlowTask};
use crate::shell::frames;
use crate::theme::{Colors, Theme, icons, kit, tokens};

// Where a row's text starts: its padding, the mark and the gap.
const INSET: Pixels = px(26.);

impl Render for Build {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("build", cx);
        self.moving = self.moving(cx);
        let c = Theme::of(cx).c;
        let failed = self.failed.clone().map(|why| {
            let retry = kit::button("build-retry", "Retry", &c).on_click(cx.listener(|b, _, _, cx| b.load(cx)));
            div()
                .flex_none()
                .p(tokens::SPACE_8)
                .child(kit::failed(why, Some(retry), &c))
        });
        let refused = self.refused.clone().map(|why| {
            div()
                .flex_none()
                .px(px(14.))
                .py(tokens::SPACE_8)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.err)
                .child(why)
        });
        let shown = self.task.as_ref().and_then(|s| Some((s, self.task_of(s.n)?)));
        // A question stays in view while a task's page is open.
        let asks = shown.as_ref().filter(|_| self.asking()).map(|_| {
            div()
                .flex_none()
                .p(tokens::SPACE_6)
                .border_b_1()
                .border_color(c.border)
                .children(self.cards(cx))
        });
        let body = match (shown, &self.flow) {
            (Some((s, t)), _) => Some(self.task_page(s, t, &c, cx).into_any_element()),
            (None, Some(flow)) => Some(self.list(flow, &c, cx).into_any_element()),
            (None, None) => None,
        };
        div()
            .flex()
            .flex_col()
            .size_full()
            .bg(c.surf_bg)
            .text_color(c.fg)
            .text_size(tokens::TEXT_BODY)
            .line_height(px(20.))
            .when(!self.instead, |d| d.border_l_1().border_color(c.border))
            .child(self.header(&c, cx))
            .children(failed)
            .children(refused)
            .children(asks)
            .children(body)
    }
}

impl Build {
    fn header(&self, c: &Colors, cx: &Context<Self>) -> Div {
        let bar = div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_4)
            .h(px(40.))
            .pl(px(14.))
            .pr(tokens::SPACE_8)
            .border_b_1()
            .border_color(c.border);
        let title = |text: &'static str| {
            div()
                .flex_none()
                .font_weight(FontWeight::MEDIUM)
                .text_color(c.fg_strong)
                .child(text)
        };
        let back = |to: &'static str| {
            let hover = c.list_hover;
            div()
                .id("build-back")
                .debug_selector(|| "build-back".into())
                .flex()
                .flex_none()
                .items_center()
                .ml(-tokens::SPACE_6)
                .pr(tokens::SPACE_6)
                .rounded(tokens::R_CONTROL)
                .cursor_pointer()
                .hover(move |d| d.bg(hover))
                .child(kit::icon("arrow-left", px(16.), c.fg_muted))
                .child(title(to))
        };
        let close = (!self.instead).then(|| {
            icon_button("build-close", "close", "Close the build list")
                .on_click(cx.listener(|b, _, _, cx| b.toggle(cx)))
        });
        if self.task.is_some() {
            return bar
                .child(back("Build").on_click(cx.listener(|b, _, _, cx| {
                    b.task = None;
                    cx.notify();
                })))
                .child(div().flex_1())
                .children(self.stop_button(cx))
                .children(close);
        }
        let chat = self
            .instead
            .then(|| back("Chat").on_click(cx.listener(|b, _, _, cx| b.toggle(cx))));
        let on = self.run.as_ref().zip(self.flow.as_ref());
        let state = on.map_or("Build", |(r, f)| rules::state(r, f, self.asking()).word());
        // Beside Resume there is no room for the time.
        let tally = on.map(|(r, f)| match rules::by_you(r) {
            true if !self.instead => format!("· {} of {}", f.merged, f.total),
            _ => format!("· {} of {} · {}", f.merged, f.total, self.took_time()),
        });
        let spec = self.run.as_ref().filter(|r| r.spec.is_some()).map(|_| {
            Button::new("build-spec")
                .label("Spec")
                .debug_selector(|| "build-spec".into())
                .xsmall()
                .on_click(cx.listener(|b, _, _, cx| b.open_spec(cx)))
        });
        bar.children(chat)
            .child(title(state))
            .child(muted(tally.unwrap_or_default(), c).flex_1().min_w_0().truncate())
            .children(spec)
            .children(self.pause(cx))
            .children(self.menu(cx))
            .children(close)
    }

    // Pause while the build runs, and Resume in its place once you paused it.
    fn pause(&self, cx: &Context<Self>) -> Option<Button> {
        let run = self.run.as_ref()?;
        let (label, op) = match run.state.as_str() {
            _ if rules::by_you(run) => ("Resume", "resume"),
            "running" => ("Pause", "pause"),
            _ => return None,
        };
        let button = Button::new("build-pause")
            .label(label)
            .debug_selector(|| "build-pause".into())
            .xsmall()
            .when(op == "resume" && !run.pausing, |b| b.primary())
            .disabled(self.acting)
            .on_click(cx.listener(move |b, _, _, cx| b.control(op, cx)));
        Some(button)
    }

    // How many helpers the next tasks may use; none once the build is done.
    fn menu(&self, cx: &Context<Self>) -> Option<impl IntoElement + use<>> {
        let me = cx.entity().downgrade();
        let helpers = self.helpers(cx)?;
        let menu = icon_button("build-more", "ellipsis", "More").dropdown_menu_with_anchor(
            Anchor::TopRight,
            move |m, _, _| {
                let item = |label: SharedString, f: fn(&mut Build, u32, &mut Context<Build>), n: u32| {
                    let me = me.clone();
                    PopupMenuItem::new(label).on_click(move |_, _, cx| {
                        let _ = me.update(cx, |b, cx| f(b, n, cx));
                    })
                };
                (0..=most(helpers)).fold(m.label("Helpers"), |m, n| {
                    let label = if n == 0 { "None".into() } else { n.to_string().into() };
                    m.item(item(label, |b, n, cx| b.pick_helpers(n, cx), n).checked(n == helpers))
                })
            },
        );
        Some(menu)
    }

    fn list(&self, flow: &BuildFlow, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let l = rules::lists(flow);
        let asks = self.asking();
        let run = self.run.as_ref();
        // The first line has Resume for your own pause, so this only says what finishes first.
        let yours = run.is_some_and(rules::by_you);
        let stand = run.map(|r| rules::state(r, flow, asks));
        let notice = run
            .and_then(|r| rules::notice(r, flow, asks))
            .and_then(|n| match stand {
                Some(Stand::Pausing(1..)) => Some(Notice { act: None, ..n }),
                _ => (!yours).then_some(n),
            });
        let phase = run.and_then(rules::phase);
        let told = notice.as_ref().is_some_and(|n| n.needs);
        let mut out: Vec<AnyElement> = Vec::new();
        out.extend(notice.map(|n| self.notice(n, c, cx).into_any_element()));

        if asks || !l.needs.is_empty() {
            out.push(label(format!("Needs you · {}", l.needs.len().max(1)), c).into_any_element());
            // The notice says why; a question does not say which agent asks it.
            let why = |t: &FlowTask| match (asks, told) {
                (true, _) => "Build asks".into(),
                (false, true) => String::new(),
                _ => t.why.clone().unwrap_or_default(),
            };
            out.extend(
                l.needs
                    .iter()
                    .map(|t| self.row(t, why(t), String::new(), c, cx).into_any_element()),
            );
            if l.needs.is_empty() {
                let row = body(None, "Build asks", String::new(), String::new(), c);
                out.push(line(mark_ask(c), row).into_any_element());
            }
            out.extend(self.cards(cx).into_iter().map(IntoElement::into_any_element));
        }

        let working = rules::working(&l) + usize::from(phase.is_some());
        if working > 0 || !l.active.is_empty() {
            let name = match working {
                0 => format!("Started · {}", l.active.len()),
                n => format!("Working · {n}"),
            };
            out.push(label(name, c).into_any_element());
        }
        out.extend(phase.map(|p| {
            let row = body(None, p, "Main agent".into(), String::new(), c);
            line(dot(c.agent), row).into_any_element()
        }));
        for t in &l.active {
            let on = t.state == FlowState::Working;
            let latest = self.latest(t, cx).filter(|_| on);
            let time = if on { self.worked(t, cx) } else { String::new() };
            let text = rules::line(t, latest.as_deref(), self.running());
            out.push(self.row(t, text, time, c, cx).into_any_element());
        }

        let count = l.next.iter().map(|(_, ts)| ts.len()).sum();
        if self.section("Next", count, !asks, &mut out, c, cx) {
            for (at, (lane, ts)) in l.next.iter().enumerate() {
                if !lane.is_empty() {
                    let name = muted((*lane).to_owned(), c).flex_none().pl(INSET).pr(tokens::SPACE_8);
                    out.push(name.pt(tokens::SPACE_6).into_any_element());
                }
                let key = format!("lane-{at}");
                let most = if self.is_unfolded(&key, false) {
                    ts.len()
                } else {
                    rules::lane_shown(ts.len())
                };
                self.some(ts, most, key, &mut out, c, cx);
            }
        }
        if self.section("Set aside", l.aside.len(), true, &mut out, c, cx) {
            self.some(&l.aside, l.aside.len(), String::new(), &mut out, c, cx);
        }
        let over = run.is_some_and(|r| r.state == "done");
        if self.section("Done", l.done.len(), over, &mut out, c, cx) {
            let most = if self.is_unfolded("done-all", false) {
                l.done.len()
            } else {
                rules::shown(l.done.len(), DONE_SHOWN)
            };
            self.some(&l.done, most, "done-all".into(), &mut out, c, cx);
        }
        div()
            .id("build-list")
            .flex()
            .flex_col()
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .track_scroll(&self.scroll)
            .px(tokens::SPACE_6)
            .pb(tokens::SPACE_12)
            .children(out)
    }

    // What the build asks, to answer here.
    fn cards(&self, cx: &App) -> Vec<Div> {
        let cards = self.host.upgrade().map(|h| h.read(cx).cards()).unwrap_or_default();
        cards
            .into_iter()
            .map(|card| div().flex_none().px(tokens::SPACE_8).py(tokens::SPACE_4).child(card))
            .collect()
    }

    fn is_unfolded(&self, key: &str, unless: bool) -> bool {
        self.folds.get(key).copied().unwrap_or(unless)
    }

    // A label that folds the rows under it; true when they show.
    fn section(
        &self,
        name: &'static str,
        n: usize,
        opens: bool,
        out: &mut Vec<AnyElement>,
        c: &Colors,
        cx: &Context<Self>,
    ) -> bool {
        if n == 0 {
            return false;
        }
        let open = self.is_unfolded(name, opens);
        let strong = c.fg_strong;
        let chevron = if open { "chevron-down" } else { "chevron-right" };
        let head = heading(c)
            .id(name)
            .debug_selector(|| format!("build-{}", name.to_lowercase().replace(' ', "-")))
            .flex()
            .items_center()
            .gap(tokens::SPACE_4)
            .cursor_pointer()
            .hover(move |d| d.text_color(strong))
            .on_click(cx.listener(move |b, _, _, cx| {
                b.folds.insert(name.into(), !open);
                cx.notify();
            }));
        out.push(
            head.child(kit::icon(chevron, px(12.), c.fg_muted))
                .child(format!("{name} · {n}"))
                .into_any_element(),
        );
        open
    }

    // The first `most` of the tasks, then how many more there are, which a click shows.
    fn some(
        &self,
        ts: &[&FlowTask],
        most: usize,
        key: String,
        out: &mut Vec<AnyElement>,
        c: &Colors,
        cx: &Context<Self>,
    ) {
        for t in &ts[..most] {
            let text = rules::line(t, None, self.running());
            out.push(self.row(t, text, String::new(), c, cx).into_any_element());
        }
        if ts.len() == most {
            return;
        }
        let (hover, strong) = (c.card_hover, c.fg_strong);
        out.push(
            muted(format!("{} more", ts.len() - most), c)
                .id(ElementId::Name(format!("build-more-{key}").into()))
                .debug_selector(|| format!("build-more-{key}"))
                .flex_none()
                .pl(INSET)
                .py(tokens::SPACE_4)
                .rounded(tokens::R_CONTROL)
                .cursor_pointer()
                .hover(move |d| d.bg(hover).text_color(strong))
                .on_click(cx.listener(move |b, _, _, cx| {
                    b.folds.insert(key.clone(), true);
                    cx.notify();
                }))
                .into_any_element(),
        );
    }

    fn row(&self, t: &FlowTask, text: String, time: String, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let mark = match t.state {
            _ if t.needs => mark_ask(c),
            FlowState::Working => dot(c.agent),
            FlowState::Merged => icon_mark("check", c.ok),
            FlowState::Blocked => icon_mark("circle-slash", c.fg_muted),
            FlowState::Started | FlowState::Built | FlowState::Waiting => {
                div().size(px(7.)).rounded_full().border_1().border_color(c.fg_muted)
            }
        };
        let (n, hover) = (t.n, c.card_hover);
        let quiet = matches!(t.state, FlowState::Merged | FlowState::Waiting | FlowState::Blocked) && !t.needs;
        line(mark, body(Some(n), &t.text, text, time, c))
            .when(quiet, |d| d.text_color(c.fg_muted))
            .id(("build-task", n as usize))
            .debug_selector(|| format!("build-task-{n}"))
            .cursor_pointer()
            .hover(move |d| d.bg(hover))
            .on_click(cx.listener(move |b, _, _, cx| b.show_task(n, cx)))
    }

    // One state of the whole build, with its one main action.
    fn notice(&self, n: Notice, c: &Colors, cx: &Context<Self>) -> Div {
        let act = n.act.map(|act| {
            let label = match act {
                Act::Resume(label) => label,
                Act::Design => "Show design",
                Act::Review => "Review changes",
            };
            Button::new("build-act")
                .label(label)
                .debug_selector(|| "build-act".into())
                .small()
                .when(n.primary, |b| b.primary())
                .disabled(self.acting)
                .on_click(cx.listener(move |b, _, _, cx| b.act(act, cx)))
        });
        let start = n.start.then(|| {
            Button::new("build-design")
                .label("Start design")
                .debug_selector(|| "build-design".into())
                .small()
                .disabled(self.acting)
                .on_click(cx.listener(|b, _, _, cx| b.start_design(cx)))
        });
        div()
            .flex()
            .flex_col()
            .flex_none()
            .px(tokens::SPACE_8)
            .pt(tokens::SPACE_12)
            .pb(tokens::SPACE_4)
            .child(
                div()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(n.title),
            )
            .children((!n.sub.is_empty()).then(|| muted(n.sub, c)))
            .children(act.map(|act| {
                div()
                    .flex()
                    .gap(tokens::SPACE_8)
                    .mt(tokens::SPACE_8)
                    .flex_wrap()
                    .child(act)
                    .children(start)
            }))
    }
}

fn icon_button(id: &'static str, icon: &str, name: &'static str) -> Button {
    Button::new(id)
        .icon(Icon::empty().path(icons::path(icon)))
        .ghost()
        .small()
        .accessibility_label(name)
        .debug_selector(|| id.into())
}

fn heading(c: &Colors) -> Div {
    div()
        .flex_none()
        .px(tokens::SPACE_8)
        .pt(tokens::SPACE_12)
        .pb(tokens::SPACE_2)
        .text_size(tokens::TEXT_SMALL)
        .font_weight(FontWeight::MEDIUM)
        .text_color(c.fg_muted)
}

fn label(text: String, c: &Colors) -> Div {
    heading(c).child(text)
}

pub(super) fn dot(color: Hsla) -> Div {
    div().size(px(7.)).rounded_full().bg(color)
}

pub(super) fn mark_ask(c: &Colors) -> Div {
    div()
        .text_size(tokens::TEXT_SMALL)
        .font_weight(FontWeight::MEDIUM)
        .text_color(c.needs)
        .child("?")
}

fn icon_mark(name: &str, color: Hsla) -> Div {
    div().child(kit::icon(name, px(12.), color))
}

fn line(mark: Div, body: Div) -> Div {
    let mark = div()
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .w(px(10.))
        .h(px(20.))
        .child(mark);
    div()
        .flex()
        .flex_none()
        .items_start()
        .gap(tokens::SPACE_8)
        .px(tokens::SPACE_8)
        .py(px(5.))
        .rounded(tokens::R_CONTROL)
        .child(mark)
        .child(body)
}

// A numbered title, what is said about it, and a time on the right.
fn body(n: Option<u32>, title: &str, text: String, time: String, c: &Colors) -> Div {
    let number = n.map(|n| format!("{n} ")).unwrap_or_default();
    let muted_number = HighlightStyle {
        color: Some(c.fg_muted),
        ..Default::default()
    };
    let title = StyledText::new(format!("{number}{title}")).with_highlights([(0..number.len(), muted_number)]);
    let words = div()
        .flex()
        .flex_col()
        .flex_1()
        .min_w_0()
        .child(div().child(title))
        .children((!text.is_empty()).then(|| muted(text, c).line_height(px(17.)).truncate()));
    div()
        .flex()
        .flex_1()
        .min_w_0()
        .gap(tokens::SPACE_8)
        .child(words)
        .children((!time.is_empty()).then(|| muted(time, c).flex_none()))
}
