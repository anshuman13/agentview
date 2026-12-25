// The days of a chat: a line stands over the first message of each, yours or a reply, but not over today's when all of the
// chat is of today. As `dayDividers` on the phone (`shared/fixtures/day-lines.json`).
use std::collections::HashMap;

use super::rows::Row;
use crate::protocol::ChatEvent;
use crate::time::{day_start, whole_day};

pub fn days(rows: &[Row], events: &[ChatEvent], now: i64) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let mut held = None;
    for row in rows {
        let (ChatEvent::User { at, .. } | ChatEvent::Assistant { at, .. }) = events[row.event] else {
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

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use serde_json::{Value, json};

    use super::*;
    use crate::chat::transcript::rows::rows;

    #[test]
    fn a_line_stands_over_the_first_message_of_a_day() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/day-lines.json");
        let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in cases {
            let events: Vec<ChatEvent> = serde_json::from_value(c["events"].clone()).unwrap();
            let got = days(
                &rows(&events, false, &HashSet::new()),
                &events,
                c["now"].as_i64().unwrap(),
            );
            assert_eq!(json!(got), c["expected"], "{}", c["name"]);
        }
    }
}
