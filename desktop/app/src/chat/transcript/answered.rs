// What you said to a step: that you denied it, or your answers to its questions. Both stay in sight, outside the folds.
// The phone's `Answered.kt` runs the same cases (`shared/fixtures/answered.json`).
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::Value;

use super::marked::behind;
use super::rows::{PLAN_TOOL, reason};
use super::timeline::{LINE_H, code_block, icon};
use crate::chat::Transcript;
use crate::chat::running::now::step_now;
use crate::protocol::ChatEvent;
use crate::theme::{Colors, tokens};

const YOU_DENIED: [&str; 3] = [
    "The user doesn't want to proceed",
    "User denied this action",
    "The user declined",
];
const QUESTIONS: &str = "AskUserQuestion";

// "You denied bun add text-sender", or None for a step you did not deny.
pub fn denied_words(call: &ChatEvent, result: Option<&ChatEvent>, cwd: &str) -> Option<String> {
    let ChatEvent::ToolUse { name, input, doing, .. } = call else {
        return None;
    };
    let Some(ChatEvent::ToolResult {
        is_error: true, text, ..
    }) = result
    else {
        return None;
    };
    let said = text.trim();
    if name == QUESTIONS || name == PLAN_TOOL || !YOU_DENIED.iter().any(|d| said.starts_with(d)) {
        return None;
    }
    let command = input.get("command").and_then(Value::as_str).unwrap_or_default();
    let what = if name == "Bash" && !command.trim().is_empty() {
        command.to_owned()
    } else {
        let now = step_now(name, input, doing.as_deref(), cwd);
        let first = now.chars().next().map(|c| c.to_lowercase().to_string());
        first.map_or(String::new(), |f| f + now.split_at(now.ceil_char_boundary(1)).1)
    };
    let words: Vec<&str> = what.split_whitespace().collect();
    Some(format!("You denied {}", words.join(" ")))
}

// The questions of a step with your answers, read from `"question"="answer"` in its result, which has them in any order.
pub fn answers_of(call: &ChatEvent, result: Option<&ChatEvent>) -> Vec<(String, String)> {
    let (
        ChatEvent::ToolUse { name, input, .. },
        Some(ChatEvent::ToolResult {
            is_error: false, text, ..
        }),
    ) = (call, result)
    else {
        return Vec::new();
    };
    if name != QUESTIONS {
        return Vec::new();
    }
    let questions = input.get("questions").and_then(Value::as_array);
    let found: Vec<(&str, usize, usize)> = questions
        .into_iter()
        .flatten()
        .filter_map(|q| q.get("question")?.as_str().filter(|q| !q.is_empty()))
        .filter_map(|q| {
            let opens = format!("\"{q}\"=\"");
            let at = text.find(&opens)?;
            Some((q, at, at + opens.len()))
        })
        .collect();
    let one = |(q, at, start): &(&str, usize, usize)| {
        let next = found.iter().map(|f| f.1).filter(|next| next > at).min();
        let rest = text.get(*start..next.unwrap_or(text.len())).unwrap_or_default();
        let end = ["\" selected preview:", "\" user notes:", "\". You can now"]
            .iter()
            .filter_map(|e| rest.find(e))
            .min();
        let end = end.or_else(|| rest.rfind('"')).unwrap_or(rest.len());
        ((*q).to_owned(), rest[..end].to_owned())
    };
    found.iter().map(one).collect()
}

// The step you denied, with what you wrote to it; open, what it was.
pub fn denied(
    this: &Entity<Transcript>,
    key: &str,
    (words, result): (String, Option<&ChatEvent>),
    input: Option<String>,
    mark: Option<&FocusHandle>,
    c: &Colors,
) -> AnyElement {
    let why = result.and_then(|r| match r {
        ChatEvent::ToolResult { text, .. } => reason(text),
        _ => None,
    });
    let (entity, id) = (this.clone(), key.to_owned());
    let line = div()
        .id(ElementId::Name(format!("denied-{key}").into()))
        .flex()
        .items_center()
        .gap(tokens::SPACE_4)
        .min_h(LINE_H)
        .cursor_pointer()
        .text_color(c.fg_muted)
        .hover(|d| d.text_color(c.fg_strong))
        .children(behind(mark, c))
        .child(div().min_w_0().truncate().child(words))
        .children(why.map(|why| {
            let why = format!("· {}", why.replace('\n', " "));
            div().flex_none().max_w(relative(0.5)).truncate().child(why)
        }))
        .child(icon(
            if input.is_some() {
                "chevron-down"
            } else {
                "chevron-right"
            },
            tokens::ICON,
            c.fg_muted,
        ))
        .on_click(move |_, _, cx| entity.update(cx, |t, cx| t.toggle(&id, cx)));
    div()
        .child(line)
        .children(input.map(|i| div().pb(tokens::SPACE_8).child(code_block(&i, c.fg_muted, c))))
        .into_any_element()
}

pub fn answers(all: Vec<(String, String)>, c: &Colors) -> AnyElement {
    div()
        .my(tokens::SPACE_8)
        .flex()
        .flex_col()
        .gap(tokens::SPACE_12)
        .p(tokens::SPACE_12)
        .rounded(tokens::R_CARD)
        .border_1()
        .border_color(c.border_card)
        .children(all.into_iter().map(|(question, answer)| {
            div()
                .child(div().text_color(c.fg_muted).child(question))
                .child(div().text_color(c.fg).child(answer))
        }))
        .into_any_element()
}

#[cfg(test)]
mod tests {
    use core::prelude::v1::test;

    use super::*;
    use serde_json::json;

    fn step(tool: &Value, input: &Value, text: &Value, error: bool) -> [ChatEvent; 2] {
        let call = json!({ "id": "t", "kind": "tool_use", "name": tool, "input": input, "at": 1 });
        let result =
            json!({ "id": "r", "kind": "tool_result", "toolUseId": "t", "text": text, "isError": error, "at": 2 });
        [call, result].map(|e| serde_json::from_value(e).unwrap())
    }

    #[test]
    fn answered_cases() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/answered.json");
        let all: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in all["denied"].as_array().unwrap() {
            let [call, result] = step(&c["tool"], &c["input"], &c["result"], true);
            let words = denied_words(&call, Some(&result), "/r");
            assert_eq!(words.as_deref(), c["words"].as_str(), "{}", c["name"]);
        }
        for c in all["answers"].as_array().unwrap() {
            let [call, result] = step(&json!(QUESTIONS), &c["input"], &c["result"], false);
            assert_eq!(json!(answers_of(&call, Some(&result))), c["answers"], "{}", c["name"]);
        }
    }
}
