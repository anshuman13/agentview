// Ports of the web rules the store runs; the shared fixtures in `tests.rs` keep them in step with web and Android.
use crate::protocol::ChatEvent;
use std::collections::{HashMap, HashSet};

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

// The byte index after the first `units` UTF-16 units; a cut inside a surrogate pair moves past the pair.
fn byte_at_utf16(s: &str, units: usize) -> usize {
    let mut seen = 0;
    for (i, c) in s.char_indices() {
        if seen >= units {
            return i;
        }
        seen += c.len_utf16();
    }
    s.len()
}

// shared/protocol.ts appendTo: `text` starts at `offset` (UTF-16 units) of the held text; only the part past the held
// text is added. None when the event is not assistant text, the offset is past the held text, or nothing is new.
pub fn append_to(ev: &ChatEvent, offset: usize, text: &str) -> Option<ChatEvent> {
    let ChatEvent::Assistant { text: held, .. } = ev else {
        return None;
    };
    let held_len = utf16_len(held);
    if offset > held_len {
        return None;
    }
    let add = &text[byte_at_utf16(text, held_len - offset)..];
    if add.is_empty() {
        return None;
    }
    let mut next = ev.clone();
    if let ChatEvent::Assistant { text, .. } = &mut next {
        text.push_str(add);
    }
    Some(next)
}

// web pageEvents mergeTail: held older events are kept before a fresh tail when the tail starts on a held event at
// the same place.
pub fn merge_tail(held: &[ChatEvent], held_earlier: u64, tail: Vec<ChatEvent>, earlier: u64) -> (Vec<ChatEvent>, u64) {
    let at = tail
        .first()
        .and_then(|first| held.iter().position(|e| e.id() == first.id()));
    let kept = match at {
        Some(at) if held_earlier + at as u64 == earlier => &held[..at],
        _ => &[],
    };
    let earlier = earlier.saturating_sub(kept.len() as u64);
    (kept.iter().cloned().chain(tail).collect(), earlier)
}

// web pageEvents trimHeld: past `max` held events only the last `keep` stay; the dropped ones count as earlier.
pub fn trim_held(events: &mut Vec<ChatEvent>, earlier: &mut u64, max: usize, keep: usize) {
    if events.len() <= max || keep >= events.len() {
        return;
    }
    let drop = events.len() - keep;
    events.drain(..drop);
    *earlier += drop as u64;
}

// shared/util heldOrder: keys not held first in their given order, then held keys in their held order.
pub fn held_order(held: &[String], keys: &[String]) -> Vec<String> {
    let slot: HashMap<&str, usize> = held.iter().enumerate().map(|(i, k)| (k.as_str(), i)).collect();
    let mut old: Vec<&String> = keys.iter().filter(|k| slot.contains_key(k.as_str())).collect();
    old.sort_by_key(|k| slot[k.as_str()]);
    keys.iter()
        .filter(|k| !slot.contains_key(k.as_str()))
        .chain(old)
        .cloned()
        .collect()
}

// shared/util withNew: keys that appeared since put first, once.
pub fn with_new(held: &mut Vec<String>, keys: &[String]) {
    let known: HashSet<&String> = held.iter().collect();
    let added: Vec<String> = keys.iter().filter(|k| !known.contains(k)).cloned().collect();
    if !added.is_empty() {
        held.splice(0..0, added);
    }
}

#[derive(Debug, Clone, serde::Deserialize)]
pub struct SeenMark {
    pub id: String,
    pub value: i64,
    pub at: i64,
    pub sent: bool,
}

// The server's seen times with each local mark applied that its POST has not confirmed, or that was made once the
// load began (the server's answer may predate it). Value 0 is Mark as unread (`shared/chat/seen.ts`).
pub fn merge_seen(server: &HashMap<String, i64>, marks: &[SeenMark], started_at: i64) -> HashMap<String, i64> {
    let mut seen = server.clone();
    for m in marks.iter().filter(|m| !m.sent || m.at >= started_at) {
        seen.insert(m.id.clone(), m.value);
    }
    seen
}
