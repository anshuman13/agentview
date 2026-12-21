use crate::protocol::LiveChat;

// A row's busy state from `live`, as web's `chatState` without the read marks.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RowState {
    Needs,
    Failed,
    Running,
}

pub fn row_state(c: &LiveChat) -> Option<RowState> {
    if c.pending > 0 {
        Some(RowState::Needs)
    } else if c.failed {
        Some(RowState::Failed)
    } else if c.running && !c.stalled {
        Some(RowState::Running)
    } else {
        None
    }
}

// The chat Up (-1) or Down (1) from `current`; from none Down takes the first and Up the last, the ends stay put.
pub fn step<'a>(ids: &[&'a str], current: Option<&str>, delta: i32) -> Option<&'a str> {
    let last = ids.len().checked_sub(1)?;
    let i = match current.and_then(|c| ids.iter().position(|id| *id == c)) {
        Some(i) if delta < 0 => i.saturating_sub(1),
        Some(i) => (i + 1).min(last),
        None if delta < 0 => last,
        None => 0,
    };
    Some(ids[i])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn live(json: &str) -> LiveChat {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn state_follows_web_order() {
        let s = |j| row_state(&live(j));
        assert_eq!(
            s(r#"{"id":"a","pending":1,"failed":true,"running":true}"#),
            Some(RowState::Needs)
        );
        assert_eq!(s(r#"{"id":"a","failed":true,"running":true}"#), Some(RowState::Failed));
        assert_eq!(s(r#"{"id":"a","running":true}"#), Some(RowState::Running));
        assert_eq!(s(r#"{"id":"a","running":true,"stalled":true}"#), None);
        assert_eq!(s(r#"{"id":"a"}"#), None);
    }

    #[test]
    fn step_moves_and_clamps() {
        let ids = ["a", "b", "c"];
        assert_eq!(step(&ids, None, 1), Some("a"));
        assert_eq!(step(&ids, None, -1), Some("c"));
        assert_eq!(step(&ids, Some("gone"), 1), Some("a"));
        assert_eq!(step(&ids, Some("b"), 1), Some("c"));
        assert_eq!(step(&ids, Some("b"), -1), Some("a"));
        assert_eq!(step(&ids, Some("c"), 1), Some("c"));
        assert_eq!(step(&ids, Some("a"), -1), Some("a"));
        assert_eq!(step(&[], None, 1), None);
    }
}
