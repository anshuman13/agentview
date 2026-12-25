// The days of a chat: a line stands over the first prompt of each, but not over today's when all of the chat is of today.
// As `dayDividers` on the phone.
use std::collections::HashMap;

use super::rows::Row;
use crate::protocol::ChatEvent;
use crate::time::{day_start, whole_day};

pub fn days(rows: &[Row], events: &[ChatEvent], now: i64) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let mut held = None;
    for row in rows {
        let ChatEvent::User { at, .. } = events[row.event] else {
            continue;
        };
        if at <= 0 {
            continue;
        }
        let day = day_start(at);
        if held != Some(day) && (held.is_some() || day != day_start(now)) {
            out.insert(row.key.clone(), whole_day(at, now));
        }
        held = Some(day);
    }
    out
}
