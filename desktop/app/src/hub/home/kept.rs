// What Home remembers on this Mac: what was put off, the meetings you joined and the name of Mordin's Mac.
use std::collections::HashMap;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::time::day_start;

const FILE: &str = "gpui-home.json";
const DAY: i64 = 24 * 3_600_000;

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Kept {
    // Until when, by the key of what waits.
    pub away: HashMap<String, i64>,
    // When, by the meeting's key.
    pub joined: HashMap<String, i64>,
    // The times Plan your day gave today's tasks, by their keys.
    planned: HashMap<String, i64>,
    // The times the plan before gave, which Undo or a time that could not be saved leaves a task at.
    planned_was: HashMap<String, i64>,
    // The times of those that got an hour in place of their whole length.
    hours: HashMap<String, i64>,
    hours_was: HashMap<String, i64>,
    pub mac: String,
    // The day you started, so its brief is over.
    pub started: i64,
    #[serde(skip)]
    path: PathBuf,
}

impl Kept {
    pub fn open(dir: &std::path::Path) -> Self {
        let path = dir.join(FILE);
        let read = std::fs::read_to_string(&path).ok();
        let kept: Self = read.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        Self { path, ..kept }
    }

    // Whether a task has the time Plan your day gave it.
    pub fn has_planned(&self, k: &str, at: i64) -> bool {
        [&self.planned, &self.planned_was].iter().any(|m| m.get(k) == Some(&at))
    }

    // Whether it got an hour there in place of its whole length.
    pub fn has_hour(&self, k: &str, at: i64) -> bool {
        [&self.hours, &self.hours_was].iter().any(|m| m.get(k) == Some(&at))
    }

    // `had` are the times the tasks have until the new ones are saved.
    pub fn put_planned(&mut self, had: &HashMap<String, i64>, new: HashMap<String, i64>) {
        let was = had.iter().filter(|(k, at)| self.has_planned(k, **at));
        self.planned_was = was.map(|(k, at)| (k.clone(), *at)).collect();
        self.planned = new;
    }

    pub fn put_hours(&mut self, had: &HashMap<String, i64>, new: HashMap<String, i64>) {
        let was = had.iter().filter(|(k, at)| self.has_hour(k, **at));
        self.hours_was = was.map(|(k, at)| (k.clone(), *at)).collect();
        self.hours.extend(new);
    }

    pub fn save(&mut self, now: i64) {
        self.away.retain(|_, until| *until > now);
        self.joined.retain(|_, at| now - *at < DAY);
        for times in [
            &mut self.planned,
            &mut self.planned_was,
            &mut self.hours,
            &mut self.hours_was,
        ] {
            times.retain(|_, at| *at >= day_start(now));
        }
        let done = serde_json::to_string(self).map(|body| std::fs::write(&self.path, body));
        if !matches!(done, Ok(Ok(()))) {
            log::warn!("what Home put off is not kept");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn times(of: &[(&str, i64)]) -> HashMap<String, i64> {
        of.iter().map(|(k, at)| ((*k).to_owned(), *at)).collect()
    }

    #[test]
    fn the_plan_before_still_counts_after_undo() {
        let mut kept = Kept::default();
        kept.put_planned(&times(&[("a", 1), ("b", 2)]), times(&[("a", 10), ("b", 20)]));
        kept.put_hours(&times(&[("a", 1)]), times(&[("a", 10)]));
        assert!(!kept.has_planned("a", 1) && !kept.has_hour("a", 1));
        // Every task is taken out, or gets another time.
        kept.put_planned(&times(&[("a", 10), ("b", 20)]), HashMap::new());
        kept.put_hours(&times(&[("a", 10)]), times(&[("a", 11)]));
        assert!(kept.has_planned("a", 10) && kept.has_planned("b", 20) && kept.has_hour("a", 10));
        assert!(!kept.has_planned("a", 30));
    }
}
