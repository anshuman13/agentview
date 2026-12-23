use std::collections::{BTreeMap, HashMap};

use serde_json::Value;

use crate::protocol::PendingQuestion;

// Options picked per question index of one pending question request.
pub type Picks = HashMap<usize, Vec<String>>;

// Picks `label` for question `q`: a multi-select question toggles it, any other question takes only it.
pub fn pick(picks: &mut Picks, questions: &[PendingQuestion], q: usize, label: &str) {
    let multi = questions.get(q).is_some_and(|x| x.multi_select);
    let held = picks.entry(q).or_default();
    if !multi {
        *held = vec![label.to_owned()];
    } else if let Some(i) = held.iter().position(|l| l == label) {
        held.remove(i);
    } else {
        held.push(label.to_owned());
    }
}

// The answer message's map (question text to its answer), once every question has one: the picked labels joined by ", ",
// or what was typed. Several picks keep what was typed beside them; it replaces a single pick.
pub fn answers(questions: &[PendingQuestion], picks: &Picks, typed: &[String]) -> Option<BTreeMap<String, String>> {
    questions
        .iter()
        .enumerate()
        .map(|(i, q)| {
            let text = typed.get(i).filter(|t| !t.is_empty());
            let held = picks.get(&i).filter(|_| q.multi_select || text.is_none());
            let all: Vec<&str> = held.into_iter().flatten().chain(text).map(String::as_str).collect();
            (!all.is_empty()).then(|| (q.question.clone(), all.join(", ")))
        })
        .collect()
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

// What an edit or a new file would write.
#[derive(Debug, PartialEq, Eq)]
pub struct Change<'a> {
    pub path: &'a str,
    // The text it replaces, and whether everywhere in the file; a new file has none.
    pub old: Option<&'a str>,
    pub all: bool,
    pub new: &'a str,
}

pub fn change<'a>(tool: &str, input: &'a Value) -> Option<Change<'a>> {
    let text = |k: &str| input.get(k).and_then(Value::as_str);
    let path = text("file_path").filter(|p| !p.is_empty())?;
    let (old, new) = match tool {
        "Edit" => (Some(text("old_string")?), text("new_string")?),
        "Write" => (None, text("content")?),
        _ => return None,
    };
    let all = input.get("replace_all").and_then(Value::as_bool) == Some(true);
    Some(Change { path, old, all, new })
}

// A single question with a single answer goes out on its first click.
pub fn sends_on_click(questions: &[PendingQuestion]) -> bool {
    matches!(questions, [q] if !q.multi_select)
}

// The header, the line of the running turn and a little of the chat stay over a plan's card.
const OVER: f32 = 144.;
// The chat box with nothing typed and the status bar, under the card.
const UNDER: f32 = 150.;
const LEAST: f32 = 48.;

// The most of a plan its card can show, in a window of height `window`: `top` and `height` are the card's, `shown` is what
// it shows of the plan now. The card stands on the box, so it grows upwards. When the box or a line grew and the card is too
// high up, it gets smaller again.
pub fn plan_room(window: f32, top: f32, height: f32, shown: f32) -> f32 {
    let most = window - OVER - UNDER - (height - shown);
    (shown + top - OVER).min(most).max(LEAST)
}

#[cfg(test)]
mod tests {
    use super::*;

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
