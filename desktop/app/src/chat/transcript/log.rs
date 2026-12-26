// The work of another agent, or an older part of the chat, to read only: words, folds of steps and what went wrong.
use std::collections::HashSet;
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::answered::denied_words;
use super::rows::{Row, every, plain_tool, rows, said, step_label};
use super::timeline;
use crate::protocol::{ChatEvent, Sending};
use crate::theme::{Colors, kit, tokens};

// What shows of a message before Show all: the brief of a task is long.
const SHORT: usize = 400;

type On = Rc<dyn Fn(&str, &mut App)>;

pub struct Log<'a> {
    pub events: &'a [ChatEvent],
    pub cwd: &'a str,
    // It goes on, so its newest steps stay open.
    pub live: bool,
    // The keys of the open folds and long messages.
    pub open: &'a HashSet<String>,
    pub toggle: On,
    // Each step is a line of its own, never part of a fold.
    pub flat: bool,
    // Opens the page of a step, by its tool call.
    pub step: Option<On>,
}

pub fn small(text: impl Into<SharedString>, tone: Hsla) -> Div {
    div().text_size(tokens::TEXT_SMALL).text_color(tone).child(text.into())
}

// "Changed src/a.ts", on one line. The phone's `stepWords` runs the same cases (`shared/fixtures/work-words.json`).
pub fn step_words(e: &ChatEvent, result: Option<&ChatEvent>, cwd: &str) -> Option<String> {
    if let Some(denied) = denied_words(e, result, cwd) {
        return Some(denied);
    }
    let ChatEvent::ToolUse {
        name, input, summary, ..
    } = e
    else {
        return None;
    };
    let (tool, object) = step_label(name, input, summary, cwd);
    let verb = match tool.as_str() {
        // Its words say what it did already.
        "Bash" => "",
        "Edit" | "MultiEdit" | "NotebookEdit" => "Changed",
        "Write" => "Wrote",
        "Grep" => "Searched",
        "Glob" => "Listed",
        "WebFetch" => "Fetched",
        "WebSearch" => "Searched the web for",
        "Agent" | "Task" => "Delegated",
        "SendMessage" => "Messaged agent",
        "TodoWrite" => "Updated",
        "Skill" => "Loaded",
        "ToolSearch" => "Looked up",
        own if own == name && own != "Read" => return Some(format!("Used {}", plain_tool(name))),
        said => said,
    };
    Some(format!("{verb} {}", object.replace('\n', " ")).trim().to_owned())
}

impl Log<'_> {
    pub fn rows(&self, c: &Colors) -> Vec<AnyElement> {
        let rows = if self.flat {
            every(self.events)
        } else {
            rows(self.events, self.live, self.open)
        };
        rows.iter().filter_map(|r| self.row(r, c)).collect()
    }

    fn row(&self, row: &Row, c: &Colors) -> Option<AnyElement> {
        if let Some(fold) = &row.fold {
            let failed = (fold.failed > 0).then(|| {
                div()
                    .flex_none()
                    .text_color(c.err)
                    .child(format!("· {} failed", fold.failed))
            });
            let head = self
                .toggles(&row.key, c)
                .child(kit::icon(
                    if fold.open { "chevron-down" } else { "chevron-right" },
                    tokens::ICON_SMALL,
                    c.fg_muted,
                ))
                .child(div().min_w_0().child(fold.words.clone()))
                .children(failed);
            return Some(head.into_any_element());
        }
        // A step stands in under the words of a fold. On a page of steps it stands with the words.
        let inset = if self.flat { px(0.) } else { tokens::SPACE_16 };
        let line = |text: String| small(text, c.fg_muted).pl(inset);
        let event = self.events.get(row.event)?;
        Some(match event {
            ChatEvent::User { text, .. } => self.your_words(&row.key, text, c),
            ChatEvent::Assistant { text, .. } => {
                timeline::markdown(&format!("log-{}", row.key), &said(text)).into_any_element()
            }
            ChatEvent::ToolUse { id, .. } => {
                let words = step_words(event, row.result.and_then(|r| self.events.get(r)), self.cwd)?;
                match &self.step {
                    Some(open) => opens(id, words, open.clone(), c).pl(inset).into_any_element(),
                    None => line(words).into_any_element(),
                }
            }
            ChatEvent::Blocked { reason, .. } => line(format!("Blocked: {reason}")).into_any_element(),
            ChatEvent::System { text, error, .. } => {
                small(text.clone(), if *error { c.err } else { c.fg_muted }).into_any_element()
            }
            ChatEvent::Result { text, stopped, .. } => {
                let text = if *stopped { "Stopped".to_owned() } else { text.clone() };
                small(text, c.fg_muted).into_any_element()
            }
            _ => return None,
        })
    }

    // Of a long message only the start shows.
    pub fn your_words(&self, key: &str, text: &str, c: &Colors) -> AnyElement {
        let cut = text.char_indices().nth(SHORT).map(|(i, _)| i);
        let Some(cut) = cut else {
            return timeline::user(text, false, Sending::Taken, None, c);
        };
        let open = self.open.contains(key);
        let shown = if open {
            text.to_owned()
        } else {
            format!("{}…", text[..cut].trim_end())
        };
        let more = self
            .toggles(key, c)
            .justify_end()
            .child(if open { "Show less" } else { "Show all" });
        div()
            .flex()
            .flex_col()
            .child(timeline::user(&shown, false, Sending::Taken, None, c))
            .child(more)
            .into_any_element()
    }

    // A muted line that opens and closes what `key` names.
    fn toggles(&self, key: &str, c: &Colors) -> Stateful<Div> {
        let (id, toggle) = (key.to_owned(), self.toggle.clone());
        muted(format!("log-open-{key}"), c).on_click(move |_, _, cx| toggle(&id, cx))
    }
}

fn muted(id: String, c: &Colors) -> Stateful<Div> {
    let hover = c.fg_strong;
    div()
        .id(ElementId::Name(id.into()))
        .flex()
        .items_center()
        .gap(tokens::SPACE_4)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .cursor_pointer()
        .hover(move |d| d.text_color(hover))
}

fn opens(id: &str, words: String, open: On, c: &Colors) -> Stateful<Div> {
    let (name, step) = (format!("log-step-{id}"), id.to_owned());
    muted(name.clone(), c)
        .debug_selector(|| name)
        .text_size(tokens::TEXT_BODY)
        .child(div().min_w_0().truncate().child(words))
        .child(kit::icon("chevron-right", tokens::ICON_SMALL, c.fg_muted))
        .on_click(move |_, _, cx| open(&step, cx))
}
