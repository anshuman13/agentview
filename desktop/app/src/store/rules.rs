// The rules the store runs; the shared fixtures in `tests.rs` keep them in step with Android.
use crate::protocol::{ChatEvent, Earlier};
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

// `text` starts at `offset` (UTF-16 units) of the held text; only the part past the held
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

// An older part of the chat that reached the newest events, as one list with them. None while something is between them.
// The phone's `joined` runs the same cases (`shared/fixtures/chat-part.json`).
pub fn joined(part: &Earlier, live: &[ChatEvent]) -> Option<(Vec<ChatEvent>, u64)> {
    let place: HashMap<&str, usize> = part
        .events
        .iter()
        .enumerate()
        .filter_map(|(i, e)| Some((e.id()?, i)))
        .collect();
    let meets = live
        .iter()
        .enumerate()
        .find_map(|(i, e)| Some((i, *place.get(e.id()?)?)));
    let (kept, from) = match meets {
        Some((i, at)) => (at, i),
        None if part.later > 0 => return None,
        // An event can have another id once it is saved.
        None => {
            let last = part.events.last().map_or(i64::MIN, ChatEvent::at);
            let from = live.iter().position(|e| e.at() > last).unwrap_or(live.len());
            (part.events.len(), from)
        }
    };
    let events = part.events[..kept].iter().chain(&live[from..]).cloned().collect();
    Some((events, part.earlier))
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

// Keys not held first in their given order, then held keys in their held order.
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
