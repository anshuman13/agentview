// A task in place of the list: what its helper did and does, with Stop helper, or the commits of a finished one.
use gpui_kit::component::button::Button;
use gpui_kit::component::{Disableable, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::rules::{self, Work};
use super::{Build, Shown, agent_event};
use crate::chat::head;
use crate::chat::transcript::timeline;
use crate::protocol::{ClientMessage, FlowState, FlowTask, TaskCommit};
use crate::store::Changed;
use crate::theme::{Colors, kit, tokens};

// The rows of work drawn at first, and with each click on Show earlier.
const PAGE: usize = 60;
// So close to its end the work follows new rows.
const NEAR_END: Pixels = px(24.);

impl Build {
    pub(super) fn show_task(&mut self, n: u32, cx: &mut Context<Self>) {
        self.task = Some(Shown {
            n,
            helper: self.helper_of(n, cx),
            work: Vec::new(),
            most: PAGE,
            open: Default::default(),
            scroll: ScrollHandle::new(),
        });
        self.read_work(cx);
        if let Some(s) = self.task.as_ref().filter(|s| s.helper.is_some()) {
            s.scroll.scroll_to_bottom();
        }
        cx.notify();
    }

    // The helper on the task, or the last one of this run whose name said so.
    pub(super) fn helper_of(&self, n: u32, cx: &App) -> Option<String> {
        let t = self.task_of(n)?;
        if t.state == FlowState::Waiting || t.agent.is_some() && t.agent_id.is_none() {
            return None;
        }
        let from = self.run.as_ref()?.started_at;
        t.agent_id.clone().or_else(|| {
            let chats = &self.store.read(cx).chats;
            agent_event(chats, |a| {
                a.started_at >= from && rules::names_task(&a.description, Some(n))
            })
            .map(|a| a.tool_use_id.clone())
        })
    }

    pub(super) fn read_work(&mut self, cx: &mut Context<Self>) {
        let Some(helper) = self.task.as_ref().map(|s| s.helper.clone()) else {
            return;
        };
        let chats = &self.store.read(cx).chats;
        let work = helper.as_ref().map_or_else(Vec::new, |id| {
            let live = self.agent(id, cx).is_some();
            rules::work(
                &chats.events,
                id,
                live,
                chats.session.cwd.as_deref().unwrap_or_default(),
            )
        });
        let Some(s) = self.task.as_mut().filter(|s| s.work != work) else {
            return;
        };
        if s.scroll.max_offset().y + s.scroll.offset().y <= NEAR_END {
            s.scroll.scroll_to_bottom();
        }
        s.work = work;
        cx.notify();
    }

    // The work is read again when one of its helper's events is new, or an older page came in.
    pub(super) fn follow_work(&mut self, changed: &Changed, cx: &mut Context<Self>) {
        let Some(helper) = self.task.as_ref().and_then(|s| s.helper.as_deref()) else {
            return;
        };
        let chats = &self.store.read(cx).chats;
        let its = |id: &String| {
            chats.get(id).is_some_and(|e| {
                rules::parent(e) == Some(helper)
                    || matches!(e, crate::protocol::ChatEvent::Agent(a) if a.tool_use_id == helper)
            })
        };
        if changed.all || changed.events.iter().chain(&changed.grown).any(its) {
            self.read_work(cx);
        }
    }

    // The shown helper while it can be stopped. One of a group stops with the group.
    pub(super) fn stops(&self, cx: &App) -> Option<String> {
        let id = self.task.as_ref()?.helper.clone()?;
        let session = &self.store.read(cx).chats.session;
        let alone = self.agent(&id, cx)?.group.is_none();
        (alone && head::can(session, "stopTask")).then_some(id)
    }

    fn stop(&mut self, helper: String, cx: &mut Context<Self>) {
        let Some(chat) = self.key.as_ref().map(|k| k.chat.clone()) else {
            return;
        };
        self.stopping = Some(helper.clone());
        let msg = ClientMessage::StopTask { tool_use_id: helper };
        self.tell(chat, msg, cx, |b| b.stopping = None);
    }

    pub(super) fn stop_button(&self, cx: &Context<Self>) -> Option<Button> {
        let id = self.stops(cx)?;
        let busy = self.stopping.as_ref() == Some(&id);
        Some(
            Button::new("build-stop")
                .label(if busy { "Stopping…" } else { "Stop helper" })
                .debug_selector(|| "build-stop".into())
                .small()
                .disabled(busy)
                .on_click(cx.listener(move |b, _, _, cx| b.stop(id.clone(), cx))),
        )
    }

    pub(super) fn task_page(&self, shown: &Shown, t: &FlowTask, c: &Colors, cx: &Context<Self>) -> Div {
        let meta = match t.state {
            FlowState::Working => {
                let agent = t.agent.clone().unwrap_or_default();
                [agent, self.worked(t, cx)]
                    .into_iter()
                    .filter(|p| !p.is_empty())
                    .collect::<Vec<_>>()
                    .join(" · ")
            }
            FlowState::Waiting => "Not started".into(),
            _ => rules::line(t, None, self.running()),
        };
        let head = div()
            .flex()
            .flex_col()
            .flex_none()
            .px(px(14.))
            .pt(tokens::SPACE_12)
            .pb(tokens::SPACE_4)
            .child(
                div()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(format!("{} {}", t.n, t.text)),
            )
            .children((!meta.is_empty()).then(|| muted(meta, c)))
            .children(t.round.as_ref().map(|r| muted(r.replace(": ", ", "), c)));
        let body = div()
            .id("build-task")
            .flex()
            .flex_col()
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .track_scroll(&shown.scroll)
            .px(px(14.))
            .py(tokens::SPACE_8);
        let body = match t.state {
            FlowState::Merged => body.children(t.commits.iter().map(|k| self.commit(k, c, cx))),
            FlowState::Working if t.agent_id.is_none() => body.child(muted("The main agent works in the chat.", c)),
            _ => body.children(self.work_rows(shown, t, c, cx)),
        };
        div().flex().flex_col().flex_1().min_h_0().child(head).child(body)
    }

    fn commit(&self, k: &TaskCommit, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let hash = k.hash.clone();
        let hover = c.card_hover;
        div()
            .id(ElementId::Name(format!("build-commit-{}", k.hash).into()))
            .debug_selector(|| format!("build-commit-{}", k.hash))
            .flex()
            .flex_none()
            .items_start()
            .gap(tokens::SPACE_8)
            .mx(-tokens::SPACE_8)
            .px(tokens::SPACE_8)
            .py(tokens::SPACE_4)
            .rounded(tokens::R_CONTROL)
            .cursor_pointer()
            .hover(move |d| d.bg(hover))
            .on_click(cx.listener(move |b, _, _, cx| {
                let (from, to) = (format!("{hash}^"), hash.clone());
                b.store.update(cx, |s, cx| s.show_range(from, to, cx));
            }))
            .child(div().flex_1().min_w_0().child(k.subject.clone()))
            .child(
                div()
                    .flex_none()
                    .font_family(tokens::FONT_CODE)
                    .text_size(tokens::TEXT_META)
                    .text_color(c.fg_muted)
                    .child(k.hash.chars().take(7).collect::<String>()),
            )
    }

    fn work_rows(&self, s: &Shown, t: &FlowTask, c: &Colors, cx: &Context<Self>) -> Vec<AnyElement> {
        let Some(helper) = &s.helper else { return Vec::new() };
        let chats = &self.store.read(cx).chats;
        let began = agent_event(chats, |a| a.tool_use_id == *helper).map(|a| a.started_at);
        let held = chats.events.first().map(crate::protocol::ChatEvent::at);
        let unloaded = chats.earlier > 0 && began.zip(held).is_none_or(|(began, held)| held > began);
        let from = s.work.len().saturating_sub(s.most);
        let mut out = Vec::new();
        if from > 0 || unloaded {
            out.push(
                kit::more_link("build-earlier", "Show earlier", c)
                    .on_click(cx.listener(move |b, _, _, cx| {
                        if let Some(s) = &mut b.task {
                            s.most += PAGE;
                        }
                        if from == 0 {
                            b.store.update(cx, |s, cx| s.load_earlier(cx));
                        }
                        cx.notify();
                    }))
                    .into_any_element(),
            );
        }
        out.extend(s.work[from..].iter().map(|w| {
            match w {
                Work::Text { key, text } => div()
                    .flex_none()
                    .py(tokens::SPACE_4)
                    .child(timeline::markdown(&format!("build-{key}"), text))
                    .into_any_element(),
                Work::Steps {
                    key,
                    words,
                    failed,
                    steps,
                } => self.steps(key, words, *failed, steps, s.open.contains(key), c, cx),
            }
        }));
        let live = self.agent(helper, cx).is_some();
        let now = self.latest(t, cx).filter(|n| live && !n.is_empty());
        out.extend(now.map(|n| {
            div()
                .flex_none()
                .py(tokens::SPACE_4)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.agent)
                .child(n)
                .into_any_element()
        }));
        if out.is_empty() {
            out.push(muted("Nothing to show yet", c).into_any_element());
        }
        out
    }

    #[allow(clippy::too_many_arguments)]
    fn steps(
        &self,
        key: &str,
        words: &str,
        failed: usize,
        steps: &[String],
        open: bool,
        c: &Colors,
        cx: &Context<Self>,
    ) -> AnyElement {
        let (id, strong) = (key.to_owned(), c.fg_strong);
        let head = div()
            .id(ElementId::Name(format!("build-{key}").into()))
            .flex()
            .items_center()
            .gap(tokens::SPACE_4)
            .ml(px(-3.))
            .py(tokens::SPACE_4)
            .cursor_pointer()
            .hover(move |d| d.text_color(strong))
            .on_click(cx.listener(move |b, _, _, cx| {
                if let Some(s) = &mut b.task
                    && !s.open.remove(&id)
                {
                    s.open.insert(id.clone());
                }
                cx.notify();
            }))
            .child(kit::icon(
                if open { "chevron-down" } else { "chevron-right" },
                px(14.),
                c.fg_muted,
            ))
            .child(div().min_w_0().child(words.to_owned()))
            .when(failed > 0, |d| {
                d.child(div().flex_none().text_color(c.err).child(format!("· {failed} failed")))
            });
        let rows = steps.iter().filter(|_| open).map(|s| {
            div()
                .pl(px(18.))
                .py(tokens::SPACE_2)
                .child(div().line_clamp(2).text_ellipsis().child(s.clone()))
        });
        div()
            .flex()
            .flex_col()
            .flex_none()
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg_muted)
            .child(head)
            .children(rows)
            .into_any_element()
    }
}

pub(super) fn muted(text: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(text.into())
}
