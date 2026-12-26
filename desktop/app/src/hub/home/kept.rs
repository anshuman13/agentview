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
    pub planned: HashMap<String, i64>,
    // The times of those that got an hour in place of their whole length.
    pub hours: HashMap<String, i64>,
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

    pub fn save(&mut self, now: i64) {
        self.away.retain(|_, until| *until > now);
        self.joined.retain(|_, at| now - *at < DAY);
        self.planned.retain(|_, at| *at >= day_start(now));
        self.hours.retain(|_, at| *at >= day_start(now));
        let done = serde_json::to_string(self).map(|body| std::fs::write(&self.path, body));
        if !matches!(done, Ok(Ok(()))) {
            log::warn!("what Home put off is not kept");
        }
    }
}
