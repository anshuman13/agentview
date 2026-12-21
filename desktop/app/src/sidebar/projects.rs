// The Sessions view's Projects list: saved top-level chats grouped by folder, newest group first, with chats a chat
// started folded under it.
use crate::net::SavedSession;

pub struct Group<'a> {
    pub name: &'a str,
    pub cwd: &'a str,
    pub rows: Vec<Row<'a>>,
}

pub struct Row<'a> {
    pub chat: &'a SavedSession,
    pub under: Vec<&'a SavedSession>,
}

pub fn groups(chats: &[SavedSession]) -> Vec<Group<'_>> {
    let top: Vec<&SavedSession> = chats.iter().filter(|c| c.parent_id.is_none()).collect();
    let shown = |id: &str| top.iter().any(|c| c.session_id == id);
    let mut out: Vec<Group> = Vec::new();
    let mut ordered = top.clone();
    ordered.sort_by(|a, b| b.last_modified.total_cmp(&a.last_modified));
    for c in &ordered {
        if c.spawned_by.as_deref().is_some_and(shown) {
            continue;
        }
        let under = ordered
            .iter()
            .copied()
            .filter(|u| u.spawned_by.as_deref() == Some(c.session_id.as_str()))
            .collect();
        let row = Row { chat: c, under };
        match out.iter_mut().find(|g| g.cwd == c.cwd) {
            Some(g) => g.rows.push(row),
            None => out.push(Group {
                name: c.cwd.rsplit('/').next().unwrap_or(&c.cwd),
                cwd: &c.cwd,
                rows: vec![row],
            }),
        }
    }
    out
}

// "now", "5m", "4h", "6d", "1w" from milliseconds ago.
pub fn ago(ms: f64) -> String {
    let m = (ms / 60_000.0).floor().max(0.0) as u64;
    match m {
        0 => "now".into(),
        1..60 => format!("{m}m"),
        60..1440 => format!("{}h", m / 60),
        1440..10080 => format!("{}d", m / 1440),
        _ => format!("{}w", m / 10080),
    }
}

#[cfg(test)]
mod tests {
    use super::{ago, groups};
    use crate::net::SavedSession;

    fn s(id: &str, cwd: &str, at: f64, by: Option<&str>) -> SavedSession {
        SavedSession {
            session_id: id.into(),
            title: id.into(),
            cwd: cwd.into(),
            last_modified: at,
            parent_id: None,
            spawned_by: by.map(Into::into),
        }
    }

    #[test]
    fn groups_by_folder_newest_first_and_folds_started_chats() {
        let all = [
            s("a", "/w/x", 1.0, None),
            s("b", "/w/y", 3.0, None),
            s("c", "/w/x", 2.0, Some("a")),
        ];
        let g = groups(&all);
        assert_eq!(g.iter().map(|g| g.name).collect::<Vec<_>>(), ["y", "x"]);
        assert_eq!(g[1].rows.len(), 1);
        assert_eq!(g[1].rows[0].under[0].session_id, "c");
    }

    #[test]
    fn ago_steps() {
        assert_eq!(ago(30_000.0), "now");
        assert_eq!(ago(4.0 * 3_600_000.0), "4h");
        assert_eq!(ago(6.0 * 86_400_000.0), "6d");
        assert_eq!(ago(8.0 * 86_400_000.0), "1w");
    }
}
