use std::collections::HashMap;
use std::ops::Range;

use crate::protocol::ChatEvent;

// One transcript row: the event it shows, the tool result joined to a tool call, and a version that changes when
// the row must be measured again.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Row {
    pub key: String,
    pub event: usize,
    pub result: Option<usize>,
    pub ver: u64,
}

// The rows for the held events: subagent events and tool results stay out (a result joins its call's row).
pub fn rows(events: &[ChatEvent]) -> Vec<Row> {
    let mut results = HashMap::new();
    for (i, e) in events.iter().enumerate() {
        if let ChatEvent::ToolResult { tool_use_id, .. } = e {
            results.insert(tool_use_id.as_str(), i);
        }
    }
    let mut out = Vec::new();
    for (i, e) in events.iter().enumerate() {
        let (ver, result) = match e {
            ChatEvent::Assistant { parent: Some(_), .. }
            | ChatEvent::ToolUse { parent: Some(_), .. }
            | ChatEvent::ToolResult { .. }
            | ChatEvent::Other => continue,
            ChatEvent::Agent(a) if a.parent.is_some() => continue,
            ChatEvent::Assistant { text, streaming, .. } => {
                if text.is_empty() && !streaming {
                    continue;
                }
                (((text.len() as u64) << 1) | u64::from(*streaming), None)
            }
            ChatEvent::ToolUse { id, .. } => {
                let result = results.get(id.as_str()).copied();
                let error = result.is_some_and(|r| matches!(events[r], ChatEvent::ToolResult { is_error: true, .. }));
                (u64::from(result.is_some()) | (u64::from(error) << 1), result)
            }
            ChatEvent::User { queued, .. } => (u64::from(*queued), None),
            ChatEvent::Blocked { allowed, .. } => (u64::from(*allowed), None),
            // Each Keep or Undo decides a hunk or file and changes the card's height.
            ChatEvent::Review { files, result, .. } => {
                let decided = files
                    .iter()
                    .map(|f| f.hunks.iter().filter(|h| h.state.is_some()).count() + usize::from(f.state.is_some()))
                    .sum::<usize>();
                (((decided as u64) << 1) | u64::from(result.is_some()), None)
            }
            ChatEvent::Agent(a) => (u64::from(a.ended_at.is_some()), None),
            _ => (0, None),
        };
        let Some(key) = e.id() else { continue };
        out.push(Row {
            key: key.to_owned(),
            event: i,
            result,
            ver,
        });
    }
    out
}

// The list splices, applied in order, that turn `old` rows into `new`; None when the lists share no run of rows
// and the list starts over.
pub fn plan(old: &[Row], new: &[Row]) -> Option<Vec<(Range<usize>, usize)>> {
    let (first_old, first_new) = (old.first()?, new.first()?);
    let (a, b) = match old.iter().position(|r| r.key == first_new.key) {
        Some(a) => (a, 0),
        None => (0, new.iter().position(|r| r.key == first_old.key)?),
    };
    let overlap = (old.len() - a).min(new.len() - b);
    if (0..overlap).any(|i| old[a + i].key != new[b + i].key) {
        return None;
    }
    let mut ops = Vec::new();
    if a > 0 {
        ops.push((0..a, 0));
    }
    if b > 0 {
        ops.push((0..0, b));
    }
    for i in 0..overlap {
        if old[a + i].ver != new[b + i].ver {
            ops.push((b + i..b + i + 1, 1));
        }
    }
    let (held, kept) = (b + old.len() - a, b + overlap);
    if held > kept {
        ops.push((kept..held, 0));
    }
    if new.len() > kept {
        ops.push((kept..kept, new.len() - kept));
    }
    Some(ops)
}
