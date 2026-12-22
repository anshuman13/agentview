// The transcript's rows: runs of steps folded to a line, open steps with a state dot on a rail, Claude's text at reading
// size, user bubbles on the right and the working line under a turn.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::text::{TextView, TextViewState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::fold::{Fold, duration};
use super::{Row, Transcript};
use crate::protocol::{ChatEvent, ClientMessage, Sending};
use crate::shell::RunInTerminal;
use crate::theme::{Colors, icons, tokens};
use crate::workspace::terminal::rules::runs_in_terminal;

// A timeline line's height (--h-tree + --space-8) and the dot's size.
const LINE_H: Pixels = px(30.);
const DOT: f32 = 7.;

pub fn icon(name: &str, size: Pixels, color: Hsla) -> Svg {
    svg().path(icons::path(name)).size(size).flex_none().text_color(color)
}

// A 20px icon button as web's `.ib`.
pub fn icon_button(id: impl Into<ElementId>, name: &str, color: Hsla, c: &Colors) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .size(px(20.))
        .rounded(tokens::R_CONTROL)
        .cursor_pointer()
        .hover(|d| d.bg(c.list_hover))
        .child(icon(name, px(16.), color))
}

pub fn markdown(id: &str, text: &str) -> TextView {
    dressed(TextView::markdown(
        ElementId::Name(id.to_owned().into()),
        text.to_owned(),
    ))
}

fn dressed(text: TextView) -> TextView {
    text.selectable(true).code_block_actions(|block, _, _| {
        let run = block.lang().is_some_and(|l| runs_in_terminal(&l));
        let cmd = block.code().trim().to_owned();
        div().when(run, |d| {
            d.child(
                Button::new("run")
                    .label("Run")
                    .ghost()
                    .xsmall()
                    .on_click(move |_, window, cx| {
                        window.dispatch_action(Box::new(RunInTerminal { cmd: cmd.clone() }), cx);
                    }),
            )
        })
    })
}

// The rail and dot every step draws in its 19px gutter.
fn gutter(row: &Row, dot: Hsla, c: &Colors) -> impl Iterator<Item = AnyElement> {
    let center = f32::from(LINE_H) / 2.;
    let rail = div().absolute().left(px((DOT - 1.) / 2.)).w(px(1.)).bg(c.border);
    let rail = match (row.first, row.last) {
        (true, true) => None,
        (true, false) => Some(rail.top(px(center)).bottom_0()),
        (false, true) => Some(rail.top_0().h(px(center))),
        (false, false) => Some(rail.top_0().bottom_0()),
    };
    let dot = div()
        .absolute()
        .left_0()
        .top(px(center - DOT / 2.))
        .size(px(DOT))
        .rounded_full()
        .bg(dot);
    rail.into_iter()
        .map(IntoElement::into_any_element)
        .chain([dot.into_any_element()])
}

#[allow(clippy::too_many_arguments)]
pub fn step(
    this: &Entity<Transcript>,
    row: &Row,
    open: bool,
    (tool, object): (String, String),
    result: Option<&ChatEvent>,
    input: Option<String>,
    c: &Colors,
) -> AnyElement {
    let (error, detail) = match result {
        Some(ChatEvent::ToolResult { is_error, text, .. }) => (*is_error, Some(text.as_str())),
        _ => (false, None),
    };
    let dot = if error {
        c.err
    } else if result.is_none() {
        c.agent
    } else {
        c.ok
    };
    let end = if error {
        let first = detail
            .and_then(|t| t.trim().lines().next())
            .unwrap_or_default()
            .to_owned();
        div()
            .flex_none()
            .max_w(relative(0.5))
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.err)
            .child(first)
    } else {
        div()
            .flex_none()
            .text_color(c.fg_muted)
            .child(super::rows::line_count(detail.unwrap_or_default()))
    };
    let (entity, key) = (this.clone(), row.key.clone());
    let line = div()
        .id(ElementId::Name(format!("fold-{}", row.key).into()))
        .flex()
        .items_start()
        .gap(tokens::SPACE_8)
        .min_h(LINE_H)
        .line_height(LINE_H)
        .rounded(tokens::R_CONTROL)
        .cursor_pointer()
        .text_color(if error { c.err } else { c.fg_strong })
        .child(div().flex_1().min_w_0().whitespace_normal().child({
            // The muted tool name runs inline with the text, so a long line wraps under the name as on web.
            let muted = HighlightStyle {
                color: Some(c.fg_muted),
                ..Default::default()
            };
            let text = format!("{tool}\u{a0}\u{a0}{object}");
            StyledText::new(text).with_highlights([(0..tool.len(), muted)])
        }))
        .child(end)
        .child(
            div()
                .flex()
                .flex_none()
                .items_center()
                .h(LINE_H)
                .ml(-tokens::SPACE_4)
                .child(icon(
                    if open { "chevron-down" } else { "chevron-right" },
                    px(14.),
                    c.fg_muted,
                )),
        )
        .on_click(move |_, _, cx| entity.update(cx, |t, cx| t.toggle(&key, cx)));
    div()
        .relative()
        .pl(px(DOT + 12.))
        .children(gutter(row, dot, c))
        .child(line)
        .when(open, |d| {
            d.children(input.map(|i| code_block(&i, c.fg_muted, c)))
                .children(detail.filter(|t| !t.is_empty()).map(|t| code_block(t, c.fg, c)))
                .pb(tokens::SPACE_8)
        })
        .into_any_element()
}

// A run of steps as one line in words; open, the tasks the turn finished show under it and then its rows.
pub fn fold(this: &Entity<Transcript>, key: &str, fold: &Fold, doing: Option<String>, c: &Colors) -> AnyElement {
    let part = |text: String, color: Hsla| div().flex_none().text_color(color).child(format!("· {text}"));
    let time = duration(fold.ms);
    let (entity, id) = (this.clone(), key.to_owned());
    div()
        .child(
            div()
                .id(ElementId::Name(format!("fold-{key}").into()))
                .flex()
                .items_center()
                .gap(tokens::SPACE_4)
                .min_h(LINE_H)
                .cursor_pointer()
                .text_color(c.fg_muted)
                .hover(|d| d.text_color(c.fg_strong))
                .child(div().flex_none().child(fold.words.clone()))
                .when(fold.failed > 0, |d| {
                    d.child(part(format!("{} failed", fold.failed), c.err))
                })
                .when(!time.is_empty(), |d| d.child(part(time, c.fg_muted)))
                .children(doing.map(|t| div().min_w_0().truncate().child(format!("· {t}"))))
                .child(icon(
                    if fold.open { "chevron-down" } else { "chevron-right" },
                    px(14.),
                    c.fg_muted,
                ))
                .on_click(move |_, _, cx| entity.update(cx, |t, cx| t.toggle_fold(&id, cx))),
        )
        .when(fold.open, |d| {
            d.children(fold.done.iter().map(|title| {
                div()
                    .flex()
                    .items_start()
                    .gap(tokens::SPACE_6)
                    .pb(tokens::SPACE_4)
                    .line_height(px(18.))
                    .text_color(c.fg_muted)
                    .child(div().pt(px(2.)).child(icon("check", px(14.), c.ok)))
                    .child(div().flex_1().min_w_0().child(title.clone()))
            }))
        })
        .into_any_element()
}

// Claude's text in a turn. The turn's reply reads the same, with its copy button and time under it.
pub fn note(state: &Entity<TextViewState>) -> Div {
    div().py(tokens::SPACE_8).child(
        div()
            .text_size(tokens::TEXT_READING)
            .line_height(px(21.))
            .child(dressed(TextView::new(state))),
    )
}

pub fn reply(id: &str, state: &Entity<TextViewState>, text: &str, at: i64, c: &Colors) -> AnyElement {
    let copy = text.to_owned();
    note(state)
        .pb(tokens::SPACE_24)
        .child(
            div()
                .flex()
                .items_center()
                .justify_between()
                .mt(tokens::SPACE_4)
                .ml(-tokens::SPACE_6)
                .child(
                    icon_button(ElementId::Name(format!("copy-{id}").into()), "copy", c.fg_muted, c)
                        .on_click(move |_, _, cx| cx.write_to_clipboard(ClipboardItem::new_string(copy.clone()))),
                )
                .child(
                    div()
                        .text_size(tokens::TEXT_META)
                        .text_color(c.fg_muted)
                        .child(clock(at)),
                ),
        )
        .into_any_element()
}

// A prompt, muted until the server has it; `queued` while it waits, true when it can still be taken back.
pub fn user(
    this: &Entity<Transcript>,
    id: &str,
    text: &str,
    queued: Option<bool>,
    sending: Sending,
    label: &str,
    c: &Colors,
) -> AnyElement {
    let bubble = div()
        .flex()
        .flex_col()
        .max_w(relative(0.8))
        .px(tokens::SPACE_12)
        .py(tokens::SPACE_8)
        .rounded(tokens::R_DIALOG)
        .bg(c.field)
        .text_size(tokens::TEXT_READING)
        .line_height(px(21.))
        .when(sending != Sending::Taken, |d| d.text_color(c.fg_muted))
        .child(div().whitespace_normal().child(text.to_owned()))
        .when(sending == Sending::Late, |d| {
            d.child(div().text_size(tokens::TEXT_SMALL).child("Sending…"))
        });
    let bubble = if let Some(removable) = queued {
        let act = |key: &str, label: &'static str, msg: ClientMessage| {
            let entity = this.clone();
            div()
                .id(ElementId::Name(format!("{key}-{id}").into()))
                .flex_none()
                .cursor_pointer()
                .text_color(c.fg)
                .hover(|d| d.text_color(c.fg_strong))
                .child(label)
                .on_click(move |_, _, cx| entity.update(cx, |t, cx| t.send(msg.clone(), cx)))
        };
        let id = id.to_owned();
        bubble.child(
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_6)
                .mt(tokens::SPACE_8)
                .text_size(tokens::TEXT_BODY)
                .child(icon("history", px(16.), c.fg_muted))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .text_color(c.fg_muted)
                        .child(format!("Waiting for {label}'s next step")),
                )
                .when(removable, |d| {
                    d.child(act("unqueue", "Remove", ClientMessage::Unqueue { id: id.clone() }))
                })
                .child(act("send-now", "Send now", ClientMessage::SendNow { id: id.clone() })),
        )
    } else {
        bubble
    };
    div()
        .flex()
        .justify_end()
        .py(tokens::SPACE_12)
        .child(bubble)
        .into_any_element()
}

// "Working · 9m 10s · 32k tokens" under a running turn, its dots in the timeline's dot column.
pub fn working(started: Option<i64>, tokens_out: u64, now: i64, c: &Colors) -> AnyElement {
    let meter = started.map(|s| format!("· {}", meter(now - s, tokens_out)));
    let dot = || div().size(px(4.)).rounded_full().bg(c.agent);
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_6)
        .min_h(LINE_H)
        .child(
            div()
                .flex()
                .flex_none()
                .items_center()
                .gap(px(2.))
                .w(px(DOT))
                .mr(tokens::SPACE_6)
                .child(dot())
                .child(dot())
                .child(dot()),
        )
        .child(div().ml(tokens::SPACE_4).text_color(c.fg_strong).child("Working"))
        .children(meter.map(|m| div().text_color(c.fg_muted).child(m)))
        .into_any_element()
}

// Web's `turnMeter`: elapsed time, then the streamed output tokens once there are any.
pub fn meter(ms: i64, tokens_out: u64) -> String {
    let s = (ms.max(0) + 500) / 1000;
    let time = if s < 60 {
        format!("{s}s")
    } else if s < 3600 {
        format!("{}m {}s", s / 60, s % 60)
    } else {
        format!("{}h {}m", s / 3600, (s % 3600) / 60)
    };
    match tokens_out {
        0 => time,
        n if n < 1000 => format!("{time} · {n} tokens"),
        n if n < 10_000 => format!("{time} · {:.1}k tokens", n as f64 / 1000.),
        n => format!("{time} · {}k tokens", (n as f64 / 1000.).round()),
    }
}

fn clock(at: i64) -> String {
    jiff::Timestamp::from_millisecond(at)
        .map(|t| {
            t.to_zoned(jiff::tz::TimeZone::system())
                .strftime("%-I:%M %p")
                .to_string()
        })
        .unwrap_or_default()
}

pub fn code_block(text: &str, color: Hsla, c: &Colors) -> AnyElement {
    let text = match text.char_indices().nth(super::DETAIL_MAX) {
        Some((i, _)) => format!("{}…", &text[..i]),
        None => text.to_owned(),
    };
    div()
        .mt(tokens::SPACE_4)
        .p(tokens::SPACE_8)
        .rounded(tokens::R_CONTROL)
        .bg(c.field)
        .font_family(tokens::FONT_CODE)
        .text_size(tokens::TEXT_SMALL)
        .line_height(px(18.))
        .text_color(color)
        .child(text)
        .into_any_element()
}
