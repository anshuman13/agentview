// A question or permission request with its answer buttons and one field: what you type is the answer, or the reason
// that goes with Deny and Keep planning. The open chat shows its own requests so, and the running line a child's.
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::{Disableable, Selectable, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::pending::{Picks, answers, asked, pick, sends_on_click};
use super::timeline;
use crate::protocol::{ClientMessage, PendingQuestion, PendingRequest};
use crate::store::Store;
use crate::theme::{Colors, Theme, tokens};

pub struct AskCard {
    store: Entity<Store>,
    // The chat that asks.
    chat: String,
    request: PendingRequest,
    // Options picked per question.
    picks: Picks,
    // One per question, or the one for a permission's reason.
    fields: Vec<Entity<InputState>>,
    // An answer is on its way, and why the last one did not arrive.
    sent: bool,
    failed: Option<String>,
    _subs: Vec<Subscription>,
}

impl AskCard {
    fn new(
        store: Entity<Store>,
        chat: String,
        request: PendingRequest,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let (count, hint) = match &request {
            PendingRequest::Question { questions, .. } => (questions.len(), "Or type your answer"),
            PendingRequest::Permission { tool_name, .. } if tool_name == "ExitPlanMode" => {
                (1, "What to change, sent with Keep planning")
            }
            PendingRequest::Permission { .. } => (1, "Why not, or what to do instead, sent with Deny"),
        };
        let fields: Vec<_> = (0..count)
            .map(|_| cx.new(|cx| InputState::new(window, cx).placeholder(hint)))
            .collect();
        let subs = fields
            .iter()
            .map(|f| {
                cx.subscribe(f, |a: &mut Self, _, e: &InputEvent, cx| match e {
                    InputEvent::Change => cx.notify(),
                    InputEvent::PressEnter { .. } => a.entered(cx),
                    _ => {}
                })
            })
            .collect();
        Self {
            store,
            chat,
            request,
            picks: Picks::new(),
            fields,
            sent: false,
            failed: None,
            _subs: subs,
        }
    }

    fn typed(&self, cx: &App) -> Vec<String> {
        let text = |f: &Entity<InputState>| f.read(cx).value().trim().to_owned();
        self.fields.iter().map(text).collect()
    }

    // Enter in a field sends what it says; an empty reason is no answer.
    fn entered(&mut self, cx: &mut Context<Self>) {
        match &self.request {
            PendingRequest::Question { .. } => self.submit(cx),
            PendingRequest::Permission { .. } if self.typed(cx).iter().any(|t| !t.is_empty()) => {
                self.decide(false, false, cx);
            }
            PendingRequest::Permission { .. } => {}
        }
    }

    fn decide(&mut self, allow: bool, always: bool, cx: &mut Context<Self>) {
        let note = self.typed(cx).pop().filter(|t| !allow && !t.is_empty());
        let id = self.request.id().to_owned();
        self.send(
            ClientMessage::Permission {
                id,
                allow,
                always,
                note,
            },
            cx,
        );
    }

    fn choose(&mut self, q: usize, label: &str, cx: &mut Context<Self>) {
        let PendingRequest::Question { id, questions } = &self.request else {
            return;
        };
        pick(&mut self.picks, questions, q, label);
        if sends_on_click(questions) {
            let answers = [(questions[q].question.clone(), label.to_owned())].into();
            let msg = ClientMessage::Answer {
                id: id.clone(),
                answers,
            };
            self.send(msg, cx);
        }
        cx.notify();
    }

    fn submit(&mut self, cx: &mut Context<Self>) {
        let PendingRequest::Question { id, questions } = &self.request else {
            return;
        };
        if let Some(answers) = answers(questions, &self.picks, &self.typed(cx)) {
            let id = id.clone();
            self.send(ClientMessage::Answer { id, answers }, cx);
        }
    }

    fn send(&mut self, msg: ClientMessage, cx: &mut Context<Self>) {
        if std::mem::replace(&mut self.sent, true) {
            return;
        }
        self.failed = None;
        let reply = self.store.update(cx, |s, cx| s.tell_chat(self.chat.clone(), msg, cx));
        cx.spawn(async move |this, cx| {
            if let Err(e) = reply.await {
                let _ = this.update(cx, |a, cx| {
                    a.sent = false;
                    a.failed = Some(format!("Not sent: {e}"));
                    cx.notify();
                });
            }
        })
        .detach();
        cx.notify();
    }

    fn permission(&self, req: &PendingRequest, c: &Colors, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let PendingRequest::Permission {
            id,
            title,
            detail,
            can_always_allow,
            tool_name,
            input,
            ..
        } = req
        else {
            return Vec::new();
        };
        let plan = tool_name == "ExitPlanMode";
        let text = asked(tool_name, input);
        let body = (!text.is_empty()).then(|| {
            div()
                .id(ElementId::Name(format!("asked-{id}").into()))
                .max_h(px(240.))
                .overflow_y_scroll()
                .p(tokens::SPACE_8)
                .rounded(tokens::R_CARD)
                .border_1()
                .border_color(c.border_card)
                .bg(c.surf_bg)
                .text_color(c.fg)
                .child(if plan {
                    timeline::markdown(&format!("plan-{id}"), &text).into_any_element()
                } else {
                    div()
                        .font_family(tokens::FONT_CODE)
                        .text_size(tokens::TEXT_SMALL)
                        .line_height(px(18.))
                        .child(text)
                        .into_any_element()
                })
        });
        let button = |label: &'static str, allow: bool, always: bool| {
            let name = format!("{label}-{id}");
            Button::new(ElementId::Name(name.into()))
                .label(label)
                .debug_selector(|| format!("ask-{label}"))
                .when(allow && !always, |b| b.primary())
                .on_click(cx.listener(move |a, _, _, cx| a.decide(allow, always, cx)))
        };
        let buttons = div()
            .flex()
            .flex_none()
            .gap(tokens::SPACE_8)
            .child(button(if plan { "Approve" } else { "Allow" }, true, false))
            .when(*can_always_allow && !plan, |d| {
                d.child(button("Always allow", true, true))
            })
            .child(button(if plan { "Keep planning" } else { "Deny" }, false, false));
        let foot = div()
            .flex()
            .flex_wrap()
            .items_center()
            .gap(tokens::SPACE_8)
            .child(buttons)
            .children(self.fields.first().map(field));
        let mut out = vec![div().text_color(c.fg_strong).child(title.clone()).into_any_element()];
        out.extend(body.map(IntoElement::into_any_element));
        out.extend(detail.clone().map(|d| super::note(d, c.fg_muted)));
        out.push(foot.into_any_element());
        out
    }

    fn question(&self, q: usize, question: &PendingQuestion, c: &Colors, cx: &mut Context<Self>) -> Div {
        let id = self.request.id();
        let options = question.options.iter().map(|o| {
            let on = self.picks.get(&q).is_some_and(|p| p.contains(&o.label));
            let label = o.label.clone();
            Button::new(ElementId::Name(format!("{id}-{q}-{}", o.label).into()))
                .label(o.label.clone())
                .debug_selector(|| format!("ask-{}", o.label))
                // Selected, so the hover colours do not hide the pick.
                .selected(on)
                .when(on, |b| {
                    b.bg(c.list_selected).border_color(c.accent).text_color(c.accent)
                })
                .when(!o.description.is_empty(), |b| b.tooltip(o.description.clone()))
                .on_click(cx.listener(move |a, _, _, cx| a.choose(q, &label, cx)))
        });
        let options: Vec<_> = options.collect();
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_6)
            .child(div().text_color(c.fg_strong).child(question.question.clone()))
            .child(div().flex().flex_wrap().gap(tokens::SPACE_6).children(options))
            .child(div().flex().children(self.fields.get(q).map(field)))
    }

    fn questions(&self, questions: &[PendingQuestion], c: &Colors, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let typed = self.typed(cx);
        let once = sends_on_click(questions) && typed.iter().all(String::is_empty);
        let ready = answers(questions, &self.picks, &typed).is_some();
        let label = if questions.len() == 1 {
            "Send answer"
        } else {
            "Send answers"
        };
        let mut out: Vec<AnyElement> = questions
            .iter()
            .enumerate()
            .map(|(q, question)| self.question(q, question, c, cx).into_any_element())
            .collect();
        if !once {
            let button = Button::new(ElementId::Name(format!("submit-{}", self.request.id()).into()))
                // The kit draws a disabled label too faint to read in dark.
                .map(|b| match ready {
                    true => b.label(label),
                    false => b.child(div().text_color(c.fg_muted).child(label)),
                })
                .debug_selector(|| "ask-send".into())
                .primary()
                .disabled(!ready)
                .on_click(cx.listener(|a, _, _, cx| a.submit(cx)));
            out.push(div().flex().child(button).into_any_element());
        }
        out
    }
}

fn field(input: &Entity<InputState>) -> Div {
    div().flex_1().min_w(px(220.)).child(Input::new(input).small())
}

impl Render for AskCard {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let body = match self.request.clone() {
            PendingRequest::Question { questions, .. } => self.questions(&questions, &c, cx),
            req @ PendingRequest::Permission { .. } => self.permission(&req, &c, cx),
        };
        div()
            .flex()
            .flex_col()
            .w_full()
            .gap(tokens::SPACE_8)
            .p(tokens::SPACE_12)
            .rounded(tokens::R_DIALOG)
            .bg(c.surf_panel)
            .border_1()
            .border_color(c.border_strong)
            .text_size(tokens::TEXT_BODY)
            .children(body)
            .children(self.failed.clone().map(|e| super::note(e, c.err)))
    }
}

// The cards of the requests that are open, each kept with what was typed in it until its request is answered.
#[derive(Default)]
pub struct Asks(Vec<(Entity<AskCard>, Subscription)>);

impl Asks {
    // Follows the requests, each with the chat that asks. A card that changes draws `cx`'s view again.
    pub fn keep<T: 'static>(
        &mut self,
        wanted: Vec<(String, PendingRequest)>,
        store: &Entity<Store>,
        window: &mut Window,
        cx: &mut Context<T>,
    ) {
        self.0
            .retain(|(card, _)| wanted.iter().any(|w| w.1 == card.read(cx).request));
        for (at, (chat, request)) in wanted.into_iter().enumerate() {
            if self.0.get(at).is_some_and(|c| c.0.read(cx).request == request) {
                continue;
            }
            let held = self.0.iter().position(|c| c.0.read(cx).request == request);
            let card = held.map(|i| self.0.remove(i)).unwrap_or_else(|| {
                let card = cx.new(|cx| AskCard::new(store.clone(), chat, request, window, cx));
                let sub = cx.observe(&card, |_, _, cx| cx.notify());
                (card, sub)
            });
            self.0.insert(at, card);
        }
    }

    pub fn cards(&self) -> impl Iterator<Item = Entity<AskCard>> {
        self.0.iter().map(|c| c.0.clone())
    }

    pub fn of(&self, request: &PendingRequest, cx: &App) -> Option<Entity<AskCard>> {
        self.cards().find(|c| c.read(cx).request == *request)
    }
}
