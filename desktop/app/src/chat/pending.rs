use std::collections::{BTreeMap, HashMap};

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

// The answer message's map (question text to the picked labels, joined by ", "), once every question has a pick.
pub fn answers(questions: &[PendingQuestion], picks: &Picks) -> Option<BTreeMap<String, String>> {
    questions
        .iter()
        .enumerate()
        .map(|(i, q)| {
            let held = picks.get(&i).filter(|p| !p.is_empty())?;
            Some((q.question.clone(), held.join(", ")))
        })
        .collect()
}

// A single question with a single answer goes out on its first click.
pub fn sends_on_click(questions: &[PendingQuestion]) -> bool {
    matches!(questions, [q] if !q.multi_select)
}
