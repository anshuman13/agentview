use std::collections::BTreeMap;
use std::ops::Range;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::diff::inline_rows;
use crate::net::NOT_CONNECTED;
use crate::protocol::{DangerPart, PendingQuestion, PendingRequest};

// What was picked and written on one question. Something else counts once it has words. The phone has the same in
// PendingLogic.kt (`shared/fixtures/ask-replies.json`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Reply {
    pub picked: Vec<String>,
    pub other: bool,
    pub typed: String,
}

impl Reply {
    // Where several answers are allowed a pick is taken back by another click, else it is the only one.
    pub fn pick(&mut self, label: &str, several: bool) {
        if !several {
            self.picked = vec![label.to_owned()];
            self.other = false;
        } else if let Some(i) = self.picked.iter().position(|l| l == label) {
            self.picked.remove(i);
        } else {
            self.picked.push(label.to_owned());
        }
    }

    pub fn pick_other(&mut self, several: bool) {
        if several {
            self.other = !self.other;
        } else {
            self.picked.clear();
            self.other = true;
        }
    }

    // The picked labels in the order they stand in, then the words. None while the question has no answer.
    pub fn text(&self, question: &PendingQuestion) -> Option<String> {
        let own = self.other || question.options.is_empty();
        let typed = self.typed.trim();
        if own && typed.is_empty() {
            return None;
        }
        let labels = question.options.iter().map(|o| o.label.as_str());
        let picked = labels.filter(|l| self.picked.iter().any(|p| p == l));
        let all: Vec<&str> = picked.chain(own.then_some(typed)).collect();
        (!all.is_empty()).then(|| all.join(", "))
    }
}

// The answer message's map (question text to its answer), once every question has one.
pub fn answers(questions: &[PendingQuestion], replies: &[Reply]) -> Option<BTreeMap<String, String>> {
    let answer = |(i, q): (usize, &PendingQuestion)| Some((q.question.clone(), replies.get(i)?.text(q)?));
    questions.iter().enumerate().map(answer).collect()
}

// What the replies of a request are kept under: its id and its questions.
pub fn reply_key(request: &PendingRequest) -> String {
    let mut key = request.id().to_owned();
    if let PendingRequest::Question { questions, .. } = request {
        for q in questions {
            key.push('\n');
            key.push_str(&q.question);
        }
    }
    key
}

// Why an answer did not arrive (phone `notSent`).
pub fn not_sent(why: &str) -> String {
    let why = if why == NOT_CONNECTED {
        "There is no connection"
    } else {
        why.trim_end_matches('.')
    };
    format!("Your answer is kept, but not sent. {why}.")
}

// What you answered to a permission or a plan, beside its Undo (`shared/fixtures/answer-line.json`, phone `decidedLine`).
pub fn decided_line(tool: &str, title: &str, allow: bool, always: bool) -> String {
    match (tool, allow) {
        ("ExitPlanMode", true) => "Plan approved".into(),
        ("ExitPlanMode", false) => "Plan sent back".into(),
        (_, true) if always => format!("Always allowed: {title}"),
        (_, true) => format!("Allowed: {title}"),
        (_, false) => format!("Denied: {title}"),
    }
}

pub fn answered_line<'a>(answers: impl IntoIterator<Item = &'a str>) -> String {
    let all: Vec<&str> = answers.into_iter().collect();
    format!("Answered: {}", all.join(", "))
}

// What a permission request asks to do: the whole command or plan, else each input with its name.
pub fn asked(tool: &str, input: &Value) -> String {
    let main = match tool {
        "Bash" => input.get("command"),
        "ExitPlanMode" => input.get("plan"),
        _ => None,
    };
    if let Some(text) = main.and_then(Value::as_str) {
        return text.to_owned();
    }
    let rows = input.as_object().into_iter().flatten().filter_map(|(k, v)| {
        let text = match v {
            Value::Null => return None,
            Value::String(s) if s.is_empty() => return None,
            Value::String(s) => s.clone(),
            v => serde_json::to_string_pretty(v).unwrap_or_default(),
        };
        let gap = if text.contains('\n') { "\n" } else { " " };
        Some(format!("{k}:{gap}{text}"))
    });
    rows.collect::<Vec<_>>().join("\n")
}

// It is read in its chat first, where another place has Open instead of Allow (`shared/fixtures/ask-words.json`).
pub fn read_first(request: &PendingRequest) -> bool {
    matches!(request, PendingRequest::Permission { confirm_first, cant_undo, .. } if *confirm_first || cant_undo.is_some())
}

// The most of a change that stands whole on its card.
const CARD_ROWS: usize = 8;
const CARD_CHARS: usize = 1200;

// It is read whole on its own page before Allow: a long plan, a long change, one that is read first anyway, and one that
// can't be read at all (`shared/fixtures/read-page.json`, phone `ownPage`).
pub fn paged(request: &PendingRequest) -> bool {
    let PendingRequest::Permission { tool_name, input, .. } = request else {
        return false;
    };
    if tool_name == "ExitPlanMode" {
        return long_plan(&asked(tool_name, input));
    }
    if !matches!(tool_name.as_str(), "Edit" | "Write" | "MultiEdit") {
        return false;
    }
    let files = changes(tool_name, input);
    let both = files.iter().flat_map(|f| [f.old.unwrap_or_default(), f.new]);
    let chars: usize = both.map(|text| text.chars().count()).sum();
    let rows = || -> usize {
        let of = |f: &Change<'_>| inline_rows(f.old.unwrap_or(f.new), f.new).len();
        files.iter().map(of).sum()
    };
    files.is_empty() || read_first(request) || chars > CARD_CHARS || rows() > CARD_ROWS
}

const PLAN_LINES: usize = 12;
const PLAN_CHARS: usize = 800;

// More than its card shows. The phone has the same for plans in PendingLogic.kt (`shared/fixtures/plan-comments.json`).
pub fn long_plan(plan: &str) -> bool {
    let plan = plan.trim();
    plan.lines().count() > PLAN_LINES || plan.chars().count() > PLAN_CHARS
}

// The one line a card shows of a long plan: its first text, or its title when it has no other.
pub fn plan_line(plan: &str) -> String {
    let mut lines = plan.lines().map(str::trim).filter(|l| !l.is_empty());
    let title = lines.clone().next().unwrap_or_default();
    let line = lines.find(|l| !l.starts_with('#')).unwrap_or(title);
    let line = line.trim_start_matches(['#', '-', '*', '>', ' ']);
    let text = line.trim_start_matches(|ch: char| ch.is_ascii_digit());
    let text = if text.len() < line.len() {
        text.strip_prefix(". ").unwrap_or(line)
    } else {
        line
    };
    text.replace(['*', '`'], "")
}

// The plan's blocks, split at blank lines. Fenced code stays whole.
pub fn plan_paragraphs(plan: &str) -> Vec<String> {
    let (mut out, mut open, mut fence) = (Vec::new(), Vec::new(), false);
    for line in plan.lines() {
        let start = line.trim_start();
        if start.starts_with("```") || start.starts_with("~~~") {
            fence = !fence;
        }
        if fence || !line.trim().is_empty() {
            open.push(line);
        } else if !open.is_empty() {
            out.push(std::mem::take(&mut open).join("\n"));
        }
    }
    if !open.is_empty() {
        out.push(open.join("\n"));
    }
    out
}

const QUOTE: usize = 80;

// One message that quotes each paragraph with a comment, then the comment. Empty when there are none.
pub fn plan_feedback<'a>(notes: impl Iterator<Item = (&'a str, &'a str)>) -> String {
    let quote = |text: &str| {
        let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
        if flat.chars().count() <= QUOTE {
            return flat;
        }
        let cut: String = flat.chars().take(QUOTE).collect();
        format!("{}…", cut.trim_end())
    };
    let parts: Vec<String> = notes
        .filter(|(_, note)| !note.trim().is_empty())
        .map(|(text, note)| format!("> {}\n{}", quote(text), note.trim()))
        .collect();
    if parts.is_empty() {
        return String::new();
    }
    format!("Comments on the plan:\n\n{}", parts.join("\n\n"))
}

// Where the parts that can't be undone stand in the command, in bytes and in order. The server counts UTF-16 units
// (`shared/fixtures/cant-undo.json`).
pub fn danger(text: &str, parts: &[DangerPart]) -> Vec<Range<usize>> {
    let start = |at: usize| {
        let mut units = 0;
        let found = text.char_indices().find(|(_, ch)| {
            let here = units;
            units += ch.len_utf16();
            here >= at
        });
        found.map(|(i, _)| i)
    };
    let mut found: Vec<Range<usize>> = parts
        .iter()
        .filter_map(|p| {
            let from = start(p.at)?;
            let range = from..from + p.text.len();
            (text.get(range.clone()) == Some(p.text.as_str())).then_some(range)
        })
        .collect();
    found.sort_by_key(|r| r.start);
    found.dedup_by(|next, before| next.start < before.end);
    found
}

// After Deny the box asks why, until a request comes up that was not open yet (`shared/fixtures/ask-why.json`, phone
// `asksWhy`). `known` has the ids of those that were, None when nothing was denied.
pub fn asks_why(known: Option<&[String]>, open: &[&str]) -> bool {
    known.is_some_and(|known| open.iter().all(|id| known.iter().any(|k| k == id)))
}

// What an edit or a new file would write in one file.
#[derive(Debug, PartialEq, Eq)]
pub struct Change<'a> {
    pub path: &'a str,
    // What happens to the file itself, "New", "Deleted" or "Moved to" with the place, else empty.
    pub mark: &'static str,
    pub to: &'a str,
    // The text it replaces, and whether everywhere in the file; Write has none.
    pub old: Option<&'a str>,
    pub all: bool,
    pub new: &'a str,
}

// The changes a request asks for, one per edit; empty when it is not an edit, or one of them cannot be read. An edit without
// a path, as an older server sends, is of the request's (`shared/fixtures/edit-files.json`, phone `editFiles`).
pub fn changes<'a>(tool: &str, input: &'a Value) -> Vec<Change<'a>> {
    let first = input.get("file_path").and_then(Value::as_str).unwrap_or_default();
    let one = |edit: &'a Value| {
        let text = |k: &str| edit.get(k).and_then(Value::as_str);
        let path = text("file_path").unwrap_or(first);
        let (old, new) = match tool {
            "Write" => (None, text("content")?),
            _ => (Some(text("old_string")?), text("new_string")?),
        };
        let to = text("move_path").unwrap_or_default();
        let mark = match text("kind") {
            Some("add") => "New",
            Some("delete") => "Deleted",
            _ if !to.is_empty() => "Moved to",
            _ => "",
        };
        let all = edit.get("replace_all").and_then(Value::as_bool) == Some(true);
        (!path.is_empty()).then_some(Change {
            path,
            mark,
            to,
            old,
            all,
            new,
        })
    };
    let read = match tool {
        "Edit" | "Write" => one(input).map(|c| vec![c]),
        "MultiEdit" => input
            .get("edits")
            .and_then(Value::as_array)
            .and_then(|edits| edits.iter().map(one).collect()),
        _ => None,
    };
    read.unwrap_or_default()
}

// What the page of a change is called: its file, also when the change can't be read, or how many files it has
// (`shared/fixtures/read-page.json`, phone `changeName`).
pub fn change_name(tool: &str, input: &Value) -> String {
    let path = |edit: &Value| -> Option<String> {
        let path = edit.get("file_path").and_then(Value::as_str);
        path.filter(|p| !p.is_empty()).map(str::to_owned)
    };
    let mut paths: Vec<String> = match tool {
        "MultiEdit" => {
            let edits = input.get("edits").and_then(Value::as_array);
            let each = edits.into_iter().flatten().filter(|e| e.is_object());
            each.filter_map(|e| path(e).or_else(|| path(input))).collect()
        }
        _ => path(input).into_iter().collect(),
    };
    paths.sort();
    paths.dedup();
    match &paths[..] {
        [] => "Change".into(),
        [one] => one.rsplit('/').next().unwrap_or(one).to_owned(),
        more => format!("{} files", more.len()),
    }
}

// The quiet line under a request: how many wait behind it. Empty when none does.
pub fn more_after(more: usize) -> String {
    match more {
        0 => String::new(),
        1 => "One more after this".into(),
        n => format!("{n} more after this"),
    }
}

// A single question with a single answer goes out on its first click.
pub fn sends_on_click(questions: &[PendingQuestion]) -> bool {
    matches!(questions, [q] if !q.multi_select && !q.options.is_empty())
}

// The header, the line of the running turn and a little of the chat stay over the card of a long text.
const OVER: f32 = 144.;
// The chat box with nothing typed and the status bar, under the card.
const UNDER: f32 = 150.;
const LEAST: f32 = 48.;

// The most of a text its card can show, in a window of height `window`: `top` and `height` are the card's, `shown` is what
// it shows of the text now. The card stands on the box, so it grows upwards. When the box or a line grew and the card is too
// high up, it gets smaller again.
pub fn plan_room(window: f32, top: f32, height: f32, shown: f32) -> f32 {
    let most = window - OVER - UNDER - (height - shown);
    (shown + top - OVER).min(most).max(LEAST)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answer_line_cases() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/answer-line.json");
        let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in &cases {
            let text = |key: &str| c[key].as_str().unwrap_or_default();
            let on = |key: &str| c[key] == true;
            let line = match c["answers"].as_object() {
                Some(all) => answered_line(all.values().filter_map(Value::as_str)),
                None => decided_line(text("tool"), text("title"), on("allow"), on("always")),
            };
            assert_eq!(line, text("expected"), "{}", text("name"));
        }
    }

    #[test]
    fn every_file_of_an_edit_has_its_path() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/edit-files.json");
        let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in &cases {
            let got: Vec<Value> = changes(c["tool"].as_str().unwrap(), &c["input"])
                .iter()
                .map(|f| {
                    let (path, mark, to) = (f.path, f.mark, f.to);
                    serde_json::json!({ "path": path, "mark": mark, "to": to, "old": f.old, "new": f.new, "all": f.all })
                })
                .collect();
            assert_eq!(Value::from(got), c["files"], "{}", c["name"]);
        }
    }

    #[test]
    fn a_long_change_is_read_on_its_own_page() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/read-page.json");
        let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in &cases {
            let request: PendingRequest = serde_json::from_value(c["request"].clone()).unwrap();
            assert_eq!(paged(&request), c["page"], "{}", c["name"]);
            if let Some(title) = c.get("title") {
                let input = &c["request"]["input"];
                let tool = c["request"]["toolName"].as_str().unwrap();
                assert_eq!(change_name(tool, input), *title, "{}", c["name"]);
            }
        }
    }

    #[test]
    fn a_plan_is_cut_and_commented_as_on_the_phone() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/plan-comments.json");
        let f: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in f["cards"].as_array().unwrap() {
            let plan = c["plan"].as_str().unwrap();
            assert_eq!(long_plan(plan), c["page"], "{}", c["name"]);
            assert_eq!(plan_line(plan), c["line"], "{}", c["name"]);
        }
        for c in f["paragraphs"].as_array().unwrap() {
            let got = plan_paragraphs(c["plan"].as_str().unwrap());
            assert_eq!(serde_json::json!(got), c["expected"], "{}", c["name"]);
        }
        for c in f["feedback"].as_array().unwrap() {
            let all = c["paragraphs"].as_array().unwrap().iter().filter_map(Value::as_str);
            let note = |i: usize| c["notes"][i.to_string()].as_str().unwrap_or_default();
            let got = plan_feedback(all.enumerate().map(|(i, text)| (text, note(i))));
            assert_eq!(got, c["expected"], "{}", c["name"]);
        }
    }

    #[test]
    fn a_reply_is_its_picks_in_order_and_then_the_words() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/ask-replies.json");
        let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in &cases {
            let question: PendingQuestion = serde_json::from_value(c["question"].clone()).unwrap();
            let mut reply = Reply {
                typed: c["typed"].as_str().unwrap().into(),
                ..Default::default()
            };
            for tap in c["taps"].as_array().unwrap() {
                match tap.as_str() {
                    Some(label) => reply.pick(label, question.multi_select),
                    None => reply.pick_other(question.multi_select),
                }
            }
            assert_eq!(serde_json::json!(reply.text(&question)), c["text"], "{}", c["name"]);
        }
    }

    #[test]
    fn the_box_asks_why_until_another_request_comes() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/ask-why.json");
        let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in &cases {
            let known: Option<Vec<String>> = serde_json::from_value(c["known"].clone()).unwrap();
            let open: Vec<String> = serde_json::from_value(c["open"].clone()).unwrap();
            let open: Vec<&str> = open.iter().map(String::as_str).collect();
            assert_eq!(asks_why(known.as_deref(), &open), c["asks"], "{}", c["name"]);
        }
    }

    #[test]
    fn what_cant_be_undone_is_opened_from_another_place() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/ask-words.json");
        let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in &cases {
            let request: PendingRequest = serde_json::from_value(c["request"].clone()).unwrap();
            let yes = if read_first(&request) { "Open" } else { "Allow" };
            assert_eq!(serde_json::json!([yes, "Deny"]), c["elsewhere"], "{}", c["name"]);
        }
    }

    #[test]
    fn the_part_that_cant_be_undone_is_found_in_the_command() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/cant-undo.json");
        let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in &cases {
            let command = c["command"].as_str().unwrap();
            let texts: Vec<&str> = c["parts"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(Value::as_str)
                .collect();
            let mut from = 0;
            let parts: Vec<DangerPart> = texts
                .iter()
                .enumerate()
                .map(|(i, text)| {
                    let at = c["at"][i].as_u64().map_or_else(
                        || {
                            let at = from + command[from..].find(text).unwrap();
                            from = at + text.len();
                            command[..at].encode_utf16().count()
                        },
                        |at| usize::try_from(at).unwrap(),
                    );
                    let text = (*text).to_owned();
                    DangerPart { at, text }
                })
                .collect();
            let found = danger(command, &parts);
            let got: Vec<&str> = found.into_iter().map(|r| &command[r]).collect();
            assert_eq!(got, texts, "{}", c["name"]);
        }
    }

    #[test]
    fn a_plan_fills_the_window_and_leaves_the_box_in_view() {
        // A plan of `long` in a chat with `over` above the card, `under` below it and 109 of card around it.
        let settled = |window: f32, long: f32, over: f32, under: f32| {
            let mut most = 240.;
            for _ in 0..60 {
                let shown = f32::min(long, most);
                let height = shown + 109.;
                let top = f32::max(over, window - under - height);
                most = plan_room(window, top, height, shown);
            }
            most
        };
        assert_eq!(settled(900., 1200., 104., 155.), 492.);
        assert_eq!(settled(500., 1200., 104., 155.), 92.);
        // Ten lines are typed in the box.
        assert_eq!(settled(900., 1200., 104., 335.), 312.);
        assert!(settled(900., 60., 104., 155.) >= 60.);
    }
}
