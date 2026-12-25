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

// `place` puts a chat that waits on you before the others of its project, with the chat that started it.
pub fn groups<'a, K: Ord>(chats: &[&'a SavedSession], place: impl Fn(&str) -> K) -> Vec<Group<'a>> {
    let top: Vec<&SavedSession> = chats.iter().copied().filter(|c| c.parent_id.is_none()).collect();
    let shown = |id: &str| top.iter().any(|c| c.session_id == id);
    let mut out: Vec<Group> = Vec::new();
    let mut ordered = top.clone();
    ordered.sort_by(|a, b| b.last_modified.total_cmp(&a.last_modified));
    for c in &ordered {
        if c.spawned_by.as_deref().is_some_and(shown) {
            continue;
        }
        let mut under: Vec<&SavedSession> = ordered
            .iter()
            .copied()
            .filter(|u| u.spawned_by.as_deref() == Some(c.session_id.as_str()))
            .collect();
        under.sort_by_key(|u| place(&u.session_id));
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
    for g in &mut out {
        g.rows.sort_by_key(|r| {
            let own = place(&r.chat.session_id);
            match r.under.first() {
                Some(u) => own.min(place(&u.session_id)),
                None => own,
            }
        });
    }
    out
}

// Whether another chat in the list started this one, so Delete takes only this one. Ask it of all saved chats, not of
// those a search shows: without that the server deletes the chat that started it too.
pub fn started(chat: &SavedSession, saved: &[SavedSession]) -> bool {
    let by = chat.spawned_by.as_deref();
    by.is_some_and(|by| saved.iter().any(|s| s.session_id == by))
}

// Delete takes a chat and those it started, so none of them may run or wait on you. Of all saved chats, as `started`.
pub fn deletable(chat: &SavedSession, saved: &[SavedSession], busy: impl Fn(&str) -> bool) -> bool {
    let id = chat.session_id.as_str();
    let with = |s: &&SavedSession| s.spawned_by.as_deref() == Some(id);
    !busy(id) && (started(chat, saved) || !saved.iter().filter(with).any(|s| busy(&s.session_id)))
}

// The started chats shown under a row: all of them when it is unfolded, else those at work or waiting on you.
pub fn under<'a>(row: &Row<'a>, unfolded: &[String], busy: impl Fn(&str) -> bool) -> Vec<&'a SavedSession> {
    let open = unfolded.contains(&row.chat.session_id);
    let rows = row.under.iter().copied();
    rows.filter(|u| open || busy(&u.session_id)).collect()
}

// The session ids of the rows shown, top to bottom: those of open groups, with the started chats shown under a row.
pub fn listed(
    groups: &[Group],
    open: impl Fn(&Group) -> bool,
    unfolded: &[String],
    busy: impl Fn(&str) -> bool,
) -> Vec<String> {
    let rows = groups.iter().filter(|g| open(g)).flat_map(|g| &g.rows);
    rows.flat_map(|r| std::iter::once(r.chat).chain(under(r, unfolded, &busy)))
        .map(|c| c.session_id.clone())
        .collect()
}

// The listed session a chat's session belongs to. A build clears its chat for each task, so its later sessions have the
// first one as their parent, and only the first is a row.
pub fn root<'a>(saved: &'a [SavedSession], session: &'a str) -> &'a str {
    let mut id = session;
    for _ in 0..8 {
        match saved
            .iter()
            .find(|s| s.session_id == id)
            .and_then(|s| s.parent_id.as_deref())
        {
            Some(parent) => id = parent,
            None => break,
        }
    }
    id
}

pub fn inside(path: &str, dir: &str) -> bool {
    path == dir || path.strip_prefix(dir).is_some_and(|r| r.starts_with('/'))
}

// A group with no open chat and nothing for two days starts folded.
pub fn idle(busy: bool, last: f64, now: f64) -> bool {
    !busy && now - last > 2.0 * 86_400_000.0
}

// The time a binned chat has left before the server deletes it after a week: days from a day, else hours.
pub fn bin_left(deleted_at: f64, now: f64) -> String {
    let h = ((deleted_at + 7.0 * 86_400_000.0 - now) / 3_600_000.0).round().max(1.0) as i64;
    if h >= 24 {
        format!("{}d left", (h as f64 / 24.0).round())
    } else {
        format!("{h}h left")
    }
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
    use super::{ago, deletable, groups, listed, root, started};
    use crate::net::SavedSession;

    fn s(id: &str, cwd: &str, at: f64, by: Option<&str>) -> SavedSession {
        SavedSession {
            session_id: id.into(),
            title: id.into(),
            cwd: cwd.into(),
            last_modified: at,
            spawned_by: by.map(Into::into),
            ..SavedSession::default()
        }
    }

    #[test]
    fn groups_by_folder_newest_first_and_folds_started_chats() {
        let all = [
            s("a", "/w/x", 1.0, None),
            s("b", "/w/y", 3.0, None),
            s("c", "/w/x", 2.0, Some("a")),
        ];
        let g = groups(&all.iter().collect::<Vec<_>>(), |_| false);
        assert_eq!(g.iter().map(|g| g.name).collect::<Vec<_>>(), ["y", "x"]);
        assert_eq!(g[1].rows.len(), 1);
        assert_eq!(g[1].rows[0].under[0].session_id, "c");
    }

    #[test]
    fn a_chat_that_needs_you_stands_first_in_its_project() {
        let all = [
            s("old", "/w/x", 1.0, None),
            s("new", "/w/x", 5.0, None),
            s("mid", "/w/x", 3.0, None),
            s("other", "/w/y", 9.0, None),
            s("task", "/w/x", 2.0, Some("old")),
            s("later", "/w/x", 4.0, Some("old")),
        ];
        let order = |needs: &'static str| {
            listed(
                &groups(&all.iter().collect::<Vec<_>>(), |id| id != needs),
                |_| true,
                &["old".into()],
                |_| false,
            )
        };
        assert_eq!(order("none"), ["other", "new", "mid", "old", "later", "task"]);
        assert_eq!(order("mid"), ["other", "mid", "new", "old", "later", "task"]);
        assert_eq!(order("task"), ["other", "old", "task", "later", "new", "mid"]);
    }

    #[test]
    fn listed_follows_the_folds() {
        let all = [
            s("a", "/w/x", 1.0, None),
            s("b", "/w/y", 3.0, None),
            s("c", "/w/x", 2.0, Some("a")),
        ];
        let g = groups(&all.iter().collect::<Vec<_>>(), |_| false);
        assert_eq!(listed(&g, |_| true, &[], |_| false), ["b", "a"]);
        assert_eq!(listed(&g, |_| true, &["a".into()], |_| false), ["b", "a", "c"]);
        assert_eq!(listed(&g, |g| g.name == "x", &[], |_| false), ["a"]);
        assert_eq!(listed(&g, |_| true, &[], |id| id == "c"), ["b", "a", "c"]);
    }

    #[test]
    fn a_chat_is_deleted_only_at_rest_with_those_it_started() {
        let all = [
            s("chat", "/w/x", 1.0, None),
            s("build", "/w/x", 2.0, Some("chat")),
            s("alone", "/w/y", 3.0, Some("gone")),
        ];
        let can = |at_work: &'static str| all.each_ref().map(|c| deletable(c, &all, |id| id == at_work));
        assert_eq!(can("none"), [true, true, true]);
        assert_eq!(can("build"), [false, false, true]);
        assert_eq!(can("chat"), [false, true, true]);
        assert_eq!(all.each_ref().map(|c| started(c, &all)), [false, true, false]);
    }

    #[test]
    fn a_later_build_session_belongs_to_the_first() {
        let mut later = s("later", "/w/x", 2.0, None);
        later.parent_id = Some("first".into());
        let all = [s("first", "/w/x", 1.0, Some("a")), later];
        assert_eq!(root(&all, "later"), "first");
        assert_eq!(root(&all, "first"), "first");
        assert_eq!(root(&all, "unsaved"), "unsaved");
    }

    #[test]
    fn ago_steps() {
        assert_eq!(ago(30_000.0), "now");
        assert_eq!(ago(4.0 * 3_600_000.0), "4h");
        assert_eq!(ago(6.0 * 86_400_000.0), "6d");
        assert_eq!(ago(8.0 * 86_400_000.0), "1w");
    }
}
