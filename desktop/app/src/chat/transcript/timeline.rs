// The transcript's rows: runs of steps folded to a line, open steps with a state dot on a rail, Claude's text at reading
// size, user bubbles on the right and the working line under a turn.
use std::rc::Rc;
use std::sync::LazyLock;

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::text::{TextView, TextViewState, TextViewStyle};
use gpui_kit::component::{ElementExt, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;
use regex::Regex;

use super::fold::{Fold, denied, duration};
use super::found::Reveal;
use super::marked::behind;
use super::rows::{PlanStep, reason};
use crate::chat::composer::file_rules::{mark_name, sent_files};
use crate::chat::running::now::Now;
use crate::chat::work::AllWork;
use crate::chat::{Row, Transcript};
use crate::protocol::{ChatEvent, Sending};
use crate::shell::RunInTerminal;
use crate::store::{ShowFile, Store};
use crate::theme::kit::Tip as _;
use crate::theme::menu::{self, Entry};
use crate::theme::{Colors, file_icon, icons, keys, kit, tokens};
use crate::workspace::terminal::rules::runs_in_terminal;

// A timeline line's height (--h-tree + --space-8) and the dot's size.
pub(super) const LINE_H: Pixels = px(30.);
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
    let plain = TextViewStyle::default().inline_code(HighlightStyle {
        background_color: Some(transparent_black()),
        ..Default::default()
    });
    text.style(plain).selectable(true).code_block_actions(|block, _, _| {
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
    output: Option<Div>,
    mark: Option<&FocusHandle>,
    c: &Colors,
) -> AnyElement {
    let (error, detail, cut) = match result {
        Some(ChatEvent::ToolResult {
            is_error, text, cut, ..
        }) => (*is_error, Some(text.as_str()), *cut),
        _ => (false, None, false),
    };
    let refused = error && detail.is_some_and(denied);
    let error = error && !refused;
    let dot = if error {
        c.err
    } else if refused {
        c.fg_muted
    } else if result.is_none() {
        c.agent
    } else {
        c.ok
    };
    let end = if error || refused {
        let text = detail.unwrap_or_default().trim();
        let first = |t: &str| t.lines().next().unwrap_or_default().to_owned();
        let first = match reason(text) {
            Some(why) => format!("Denied: {}", first(why)),
            None if text.starts_with("User denied this action") => "Denied".into(),
            None => first(text),
        };
        div()
            .flex_none()
            .max_w(relative(0.5))
            .truncate()
            .text_size(tokens::TEXT_SMALL)
            .text_color(if refused { c.fg_muted } else { c.err })
            .child(first)
    } else {
        div()
            .flex_none()
            .text_color(c.fg_muted)
            // The first part's lines are not how many there are.
            .children((!cut).then(|| super::rows::line_count(detail.unwrap_or_default())))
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
        .children(behind(mark, c))
        // One line whatever the text: the opened row has all of it.
        .child(div().flex_1().min_w_0().truncate().child({
            let muted = HighlightStyle {
                color: Some(c.fg_muted),
                ..Default::default()
            };
            let text = format!("{tool}\u{a0}\u{a0}{}", object.replace('\n', " "));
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
                .children(output)
                .pb(tokens::SPACE_8)
        })
        .into_any_element()
}

// A run of steps as one line in words; open, the tasks the turn finished show under it and then its rows.
pub fn fold(this: &Entity<Transcript>, key: &str, fold: &Fold, mark: Option<&FocusHandle>, c: &Colors) -> AnyElement {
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
                .children(behind(mark, c))
                .child(div().flex_none().child(fold.words.clone()))
                .when(fold.failed > 0, |d| {
                    d.child(part(format!("{} failed", fold.failed), c.err))
                })
                .when(!time.is_empty(), |d| d.child(part(time, c.fg_muted)))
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

// What the last turn finished, under its reply, and the way to the rest.
pub fn finished(titles: &[String], work: &Entity<AllWork>, c: &Colors) -> Div {
    let (work, hover) = (work.clone(), c.fg_strong);
    div()
        .mx(tokens::SPACE_16)
        .mt(tokens::SPACE_4)
        .mb(tokens::SPACE_12)
        .pt(tokens::SPACE_12)
        .border_t_1()
        .border_color(c.border)
        .children(titles.iter().map(|title| {
            div()
                .flex()
                .items_start()
                .gap(tokens::SPACE_8)
                .py(px(5.))
                .line_height(px(18.))
                .text_color(c.fg)
                .child(div().flex_none().pt(px(1.)).child(icon("sign-ready", px(16.), c.ok)))
                .child(div().flex_1().min_w_0().child(title.clone()))
        }))
        .child(
            div()
                .id("all-work")
                .debug_selector(|| "all-work".into())
                .flex()
                .items_center()
                .min_h(LINE_H)
                .text_color(c.fg_muted)
                .cursor_pointer()
                .hover(move |d| d.text_color(hover))
                .child("All work")
                .on_click(move |_, window, cx| work.update(cx, |w, cx| w.show(window, cx))),
        )
}

// A proposed plan: its title and what you said to it; open (`text`), the plan under it.
pub fn plan(
    this: &Entity<Transcript>,
    key: &str,
    step: &PlanStep,
    text: Option<&Entity<TextViewState>>,
    mark: Option<&FocusHandle>,
    c: &Colors,
) -> AnyElement {
    let said = step.note.map(|note| match step.reason {
        Some(why) => format!("· {note}: {}", why.replace('\n', " ")),
        None => format!("· {note}"),
    });
    let (entity, id) = (this.clone(), key.to_owned());
    let line = div()
        .id(ElementId::Name(format!("plan-{key}").into()))
        .flex()
        .items_center()
        .gap(tokens::SPACE_4)
        .min_h(LINE_H)
        .cursor_pointer()
        .text_color(c.fg_muted)
        .hover(|d| d.text_color(c.fg_strong))
        .children(behind(mark, c))
        .child(div().flex_none().child(step.verb))
        .child(
            div()
                .min_w_0()
                .truncate()
                .text_color(c.fg_strong)
                .child(step.object.clone()),
        )
        .children(said.map(|s| div().flex_none().max_w(relative(0.5)).truncate().child(s)))
        .child(icon(
            if text.is_some() {
                "chevron-down"
            } else {
                "chevron-right"
            },
            px(14.),
            c.fg_muted,
        ))
        .on_click(move |_, _, cx| entity.update(cx, |t, cx| t.toggle(&id, cx)));
    let why = step.reason.filter(|_| text.is_some());
    div()
        .child(line)
        .children(why.map(|why| div().pb(tokens::SPACE_8).text_color(c.fg).child(why.to_owned())))
        .children(text.map(|text| {
            div()
                .mb(tokens::SPACE_8)
                .px(tokens::SPACE_12)
                .rounded(tokens::R_CARD)
                .border_1()
                .border_color(c.border_card)
                .child(note(text, c))
        }))
        .into_any_element()
}

// The path and line of a file the chat opened.
pub fn file_of(event: &ChatEvent) -> Option<(&str, Option<usize>)> {
    let ChatEvent::ToolUse { input, .. } = event else {
        return None;
    };
    let line = input.get("line").and_then(|l| l.as_u64()).map(|l| l as usize);
    Some((input.get("path")?.as_str()?, line))
}

// A file the chat opened: its name and folder, and a click opens it again.
pub fn file(
    store: &Entity<Store>,
    key: &str,
    (path, line): (&str, Option<usize>),
    cwd: &str,
    mark: Option<&FocusHandle>,
    c: &Colors,
) -> AnyElement {
    let shown = path.strip_prefix(cwd).and_then(|p| p.strip_prefix('/')).unwrap_or(path);
    let (folder, name) = shown.rsplit_once('/').unwrap_or(("", shown));
    let (store, path) = (store.clone(), path.to_owned());
    let row = kit::row(ElementId::Name(format!("file-{key}").into()), c)
        .child(icon("file", px(16.), c.fg_muted))
        .child(kit::lines(name.to_owned(), Some(folder.to_owned()), c))
        .child(kit::meta("Open", c.accent))
        .on_click(move |_, _, cx| {
            let path = path.clone();
            store.update(cx, |_, cx| cx.emit(ShowFile { path, line }));
        });
    let row = match mark {
        Some(keys) => keys::at(row, Some(keys), c),
        None => row,
    };
    kit::list(vec![row.into_any_element()], px(0.), c).into_any_element()
}

// Claude's text in a turn. The turn's reply reads the same.
pub fn note(state: &Entity<TextViewState>, c: &Colors) -> Div {
    div().py(tokens::SPACE_8).child(
        div()
            .text_size(tokens::TEXT_READING)
            .line_height(px(22.))
            .text_color(c.fg)
            .child(dressed(TextView::new(state))),
    )
}

pub struct Said<'a> {
    pub id: &'a str,
    pub text: &'a str,
    pub at: i64,
}

// A reply's Copy, menu and time lie in the gap under it, so they take no line: on hover, while Copy has the keys (`keys`), and
// always when `shows`.
pub fn reply(
    said: &Said,
    state: &Entity<TextViewState>,
    more: Option<Rc<Vec<Entry>>>,
    shows: bool,
    keys: &FocusHandle,
    c: &Colors,
) -> AnyElement {
    const GROUP: &str = "reply";
    let Said { id, text, at } = *said;
    let copy = text.to_owned();
    let menu_key = format!("reply-{id}");
    note(state, c)
        .relative()
        .group(GROUP)
        .pb(tokens::SPACE_24)
        .child(
            div()
                .absolute()
                .bottom_0()
                .left(-tokens::SPACE_2)
                .flex()
                .items_center()
                .gap(tokens::SPACE_4)
                .when(!shows, |d| d.opacity(0.).group_hover(GROUP, |s| s.opacity(1.)))
                .child(
                    icon_button(ElementId::Name(format!("copy-{id}").into()), "copy", c.fg_muted, c)
                        .track_focus(&keys.clone().tab_index(0).tab_stop(true))
                        .focus(|d| d.bg(c.list_hover))
                        // A click leaves the keys where they are.
                        .on_mouse_down(MouseButton::Left, |_, window, _| window.prevent_default())
                        .tip("Copy")
                        .on_click(move |_, _, cx| cx.write_to_clipboard(ClipboardItem::new_string(copy.clone()))),
                )
                .children(more.map(|entries| menu::button_on(&menu_key, true, entries)))
                .child(
                    div()
                        .text_size(tokens::TEXT_META)
                        .text_color(c.fg_muted)
                        .child(crate::time::stamp(at, jiff::Timestamp::now().as_millisecond())),
                ),
        )
        .into_any_element()
}

static FILE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[(?:Image|File): ([^\]\n]+)\]").expect("pattern"));

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Piece<'a> {
    Text(&'a str),
    // The path of an attached file.
    File(&'a str),
}

// A prompt cut at its "[File: path]" and "[Image: path]" marks: each line with one is a block of pieces, the lines between stay one text.
pub fn blocks(text: &str) -> Vec<Vec<Piece<'_>>> {
    let plain = |t| vec![Piece::Text(t)];
    let mut out = Vec::new();
    // Where the lines without a mark begin that are not in a block yet, and where the next line begins.
    let (mut from, mut next) = (0, 0);
    for line in text.split_inclusive('\n') {
        let start = next;
        next += line.len();
        if !FILE.is_match(line) {
            continue;
        }
        if from < start {
            let before = &text[from..start];
            out.push(plain(before.strip_suffix('\n').unwrap_or(before)));
        }
        from = next;
        let mut pieces = Vec::new();
        let mut end = 0;
        for m in FILE.captures_iter(line) {
            let (Some(mark), Some(path)) = (m.get(0), m.get(1)) else {
                continue;
            };
            pieces.push(Piece::Text(line[end..mark.start()].trim()));
            pieces.push(Piece::File(path.as_str()));
            end = mark.end();
        }
        pieces.push(Piece::Text(line[end..].trim()));
        pieces.retain(|p| *p != Piece::Text(""));
        out.push(pieces);
    }
    if from < text.len() || out.is_empty() {
        out.push(plain(&text[from..]));
    }
    out
}

// An attached file in a prompt: its icon and name, the whole path in the tooltip.
fn attached(id: String, path: &str) -> Stateful<Div> {
    let name = mark_name(path);
    div()
        .id(ElementId::Name(id.into()))
        .flex()
        .items_center()
        .gap(tokens::SPACE_4)
        .min_w_0()
        .max_w_full()
        .child(file_icon::icon(&name, false, false))
        .child(div().min_w_0().truncate().child(name))
        .tip(path.to_owned())
}

// A text with the line a search found, which stands out and comes into view once.
fn lined(text: &str, line: &str, reveal: &Reveal, c: &Colors) -> Option<Div> {
    let at = text.find(line)?;
    let start = text[..at].rfind('\n').map_or(0, |i| i + 1);
    let end = at + line.len();
    let end = text[end..].find('\n').map_or(text.len(), |i| end + i);
    let part = |t: &str| (!t.is_empty()).then(|| div().child(t.to_owned()));
    let mark = HighlightStyle {
        background_color: Some(c.selection),
        ..Default::default()
    };
    let shown = StyledText::new(text[start..end].to_owned());
    let reveal = reveal.clone();
    let shown = div()
        .child(shown.with_highlights([(at - start..at - start + line.len(), mark)]))
        .on_prepaint(move |b, window, _| {
            if reveal.take() {
                window.request_autoscroll(b);
            }
        });
    let before = text[..start].strip_suffix('\n').unwrap_or_default();
    let after = text[end..].strip_prefix('\n').unwrap_or_default();
    let lines = div().whitespace_normal().children(part(before)).child(shown);
    Some(lines.children(part(after)))
}

fn block(at: usize, pieces: &[Piece<'_>], line: Option<(&str, &Reveal)>, c: &Colors) -> Div {
    if let [Piece::Text(text)] = pieces {
        if let Some(lined) = line.and_then(|(line, reveal)| lined(text, line, reveal, c)) {
            return lined;
        }
        return div().whitespace_normal().child((*text).to_owned());
    }
    let pieces = pieces.iter().enumerate().map(|(i, piece)| match piece {
        Piece::Text(text) => div()
            .min_w_0()
            .whitespace_normal()
            .child((*text).to_owned())
            .into_any_element(),
        Piece::File(path) => attached(format!("attached-{at}-{i}"), path).into_any_element(),
    });
    div()
        .flex()
        .flex_wrap()
        .items_center()
        .gap_x(tokens::SPACE_6)
        .children(pieces)
}

// A prompt, muted until the server has it. `already_read` says Remove came too late.
pub fn user(text: &str, already_read: bool, sending: Sending, line: Option<(&str, &Reveal)>, c: &Colors) -> AnyElement {
    let said = match sending {
        Sending::Late => Some("Sending…"),
        _ => already_read.then_some("Already read"),
    };
    let (words, files) = sent_files(text);
    // The found line ends with the marks when it is the last one.
    let line = line
        .map(|(l, reveal)| (sent_files(l).0, reveal))
        .filter(|(l, _)| !l.is_empty());
    let words = if words.is_empty() && files.is_some() {
        Vec::new()
    } else {
        blocks(words)
    };
    let files = files.map(|(said, names)| {
        div()
            .id("sent-files")
            .text_color(c.fg_muted)
            .child(said)
            .tip(names.join("\n"))
    });
    let bubble = div()
        .flex()
        .flex_col()
        .max_w(relative(0.8))
        .px(tokens::SPACE_16)
        .py(px(10.))
        .rounded(px(12.))
        .bg(c.field)
        .text_size(tokens::TEXT_READING)
        .line_height(px(22.))
        .when(sending != Sending::Taken, |d| d.text_color(c.fg_muted))
        .children(words.iter().enumerate().map(|(i, b)| block(i, b, line, c)))
        .children(files)
        .children(said.map(|s| div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(s)));
    div()
        .flex()
        .justify_end()
        .py(tokens::SPACE_12)
        .child(bubble)
        .into_any_element()
}

// Over the first message of a day.
pub fn day_line(day: &str, c: &Colors) -> Div {
    div()
        .pt(tokens::SPACE_4)
        .pb(tokens::SPACE_12)
        .text_center()
        .text_size(tokens::TEXT_META)
        .text_color(c.fg_muted)
        .child(day.to_owned())
}

// The last line of a chat that works: what it does now, and for how long.
pub fn working(line: Now, c: &Colors) -> AnyElement {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .min_h(LINE_H)
        .text_color(c.fg_muted)
        .child(icon("sign-work", px(16.), c.needs))
        .child(div().flex_1().min_w_0().child(line.text))
        .child(div().flex_none().child(line.time))
        .into_any_element()
}

// Under a reply you stopped.
pub fn stopped(c: &Colors) -> AnyElement {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .min_h(LINE_H)
        .text_color(c.fg_muted)
        .child(icon("sign-ended", px(16.), c.fg_muted))
        .child("You stopped it here")
        .into_any_element()
}

// How long a turn has worked.
pub fn meter(ms: i64) -> String {
    let s = (ms.max(0) + 500) / 1000;
    if s < 60 {
        format!("{s}s")
    } else if s < 3600 {
        format!("{}m {}s", s / 60, s % 60)
    } else {
        format!("{}h {}m", s / 3600, (s % 3600) / 60)
    }
}

pub fn code_block(text: &str, color: Hsla, c: &Colors) -> AnyElement {
    let text = match text.char_indices().nth(crate::chat::DETAIL_MAX) {
        Some((i, _)) => format!("{}…", &text[..i]),
        None => text.to_owned(),
    };
    code_box(color, c).child(text).into_any_element()
}

pub(in crate::chat) fn code_box(color: Hsla, c: &Colors) -> Div {
    div()
        .mt(tokens::SPACE_4)
        .p(tokens::SPACE_8)
        .rounded(tokens::R_CARD)
        .border_1()
        .border_color(c.border_card)
        .bg(c.surf_bg)
        .font_family(tokens::FONT_CODE)
        .text_size(tokens::TEXT_SMALL)
        .line_height(px(18.))
        .text_color(color)
}
