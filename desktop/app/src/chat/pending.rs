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

// A single question with a single answer goes out on its first click.
pub fn sends_on_click(questions: &[PendingQuestion]) -> bool {
    matches!(questions, [q] if !q.multi_select)
}
