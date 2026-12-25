// The Projects of the Sessions list: saved top-level chats grouped by project, newest group first, with chats a chat
// started folded under it.
use std::cmp::Ordering;

use crate::net::{Binned, SavedSession};

// How many chats of a project show in the list. All of them are on its page.
pub const ROWS: usize = 5;

// What a chat's place in its project comes from.
#[derive(Debug, Clone, Copy)]
pub struct Stand {
    pub pinned: bool,
    pub stopped: bool,
    pub last: f64,
}

impl Stand {
    // Of a closed chat without its pin.
    pub fn saved(chat: &SavedSession) -> Self {
        Self {
            pinned: false,
            stopped: chat.failed,
            last: chat.last_modified,
        }
    }

    // Pinned first, then stopped, then the newest.
    fn order(&self, other: &Self) -> Ordering {
        let stopped = other.stopped.cmp(&self.stopped);
        other
            .pinned
            .cmp(&self.pinned)
            .then(stopped)
            .then(other.last.total_cmp(&self.last))
    }
}

pub struct Group<'a> {
    pub name: &'a str,
    pub cwd: &'a str,
    pub rows: Vec<Row<'a>>,
    // A chat in it stopped, also one that has no row here.
    pub stopped: bool,
    // Its page has more chats than the rows.
    pub more: bool,
}

pub struct Row<'a> {
    pub chat: &'a SavedSession,
    pub under: Vec<&'a SavedSession>,
    // With the chats it started: one of them stopped or was used last.
    pub stand: Stand,
}

impl Group<'_> {
    pub fn last(&self) -> f64 {
        self.rows.iter().map(|r| r.stand.last).fold(0.0, f64::max)
    }

    pub fn shorten(&mut self) {
        self.more = self.rows.len() > ROWS;
        self.rows.truncate(ROWS);
    }
}

// A folder's name.
pub fn name(cwd: &str) -> &str {
    cwd.trim_end_matches('/').rsplit('/').next().unwrap_or(cwd)
}

// `home` gives the project a folder belongs to.
pub fn groups<'a>(
    chats: &[&'a SavedSession],
    home: impl Fn(&'a str) -> &'a str,
    stand: impl Fn(&SavedSession) -> Stand,
) -> Vec<Group<'a>> {
    let top = chats.iter().copied().filter(|c| c.parent_id.is_none());
    let mut top: Vec<(Stand, &'a SavedSession)> = top.map(|c| (stand(c), c)).collect();
    top.sort_by(|(a, _), (b, _)| b.last.total_cmp(&a.last));
    let shown = |id: &str| top.iter().any(|(_, c)| c.session_id == id);
    let mut out: Vec<Group<'a>> = Vec::new();
    for (own, c) in &top {
        if c.spawned_by.as_deref().is_some_and(shown) {
            continue;
        }
        let by = |u: &&(Stand, &'a SavedSession)| u.1.spawned_by.as_deref() == Some(c.session_id.as_str());
        let mut row = Row {
            chat: c,
            under: Vec::new(),
            stand: *own,
        };
        for (its, u) in top.iter().filter(by) {
            row.under.push(u);
            row.stand.stopped |= its.stopped;
            row.stand.last = row.stand.last.max(its.last);
        }
        let cwd = home(&c.cwd);
        match out.iter_mut().find(|g| g.cwd == cwd) {
            Some(g) => g.rows.push(row),
            None => out.push(Group {
                name: name(cwd),
                cwd,
                rows: vec![row],
                stopped: false,
                more: false,
            }),
        }
    }
    for g in &mut out {
        g.stopped = g.rows.iter().any(|r| r.stand.stopped);
        g.rows.sort_by(|a, b| a.stand.order(&b.stand));
    }
    out.sort_by(|a, b| b.last().total_cmp(&a.last()));
    out
}

// Whether another chat in the list started this one, so Archive takes only this one. Ask it of all saved chats, not of
// those a search shows: without that the server archives the chat that started it too.
pub fn started(chat: &SavedSession, saved: &[SavedSession]) -> bool {
    let by = chat.spawned_by.as_deref();
    by.is_some_and(|by| saved.iter().any(|s| s.session_id == by))
}

// Archive takes a chat and those it started, so none of them may run or wait on you. Of all saved chats, as `started`.
pub fn at_rest(chat: &SavedSession, saved: &[SavedSession], busy: impl Fn(&str) -> bool) -> bool {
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

// The time a binned chat has left before the server deletes it: days from a day, else hours. Empty for one that stays.
pub fn bin_left(chat: &Binned, now: f64) -> String {
    let Some(until) = chat.until else {
        return String::new();
    };
    let h = ((until - now) / 3_600_000.0).round().max(1.0) as i64;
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
    use super::{Stand, ago, at_rest, groups, listed, root, started};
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
        let g = groups(&all.iter().collect::<Vec<_>>(), |cwd| cwd, Stand::saved);
        assert_eq!(g.iter().map(|g| g.name).collect::<Vec<_>>(), ["y", "x"]);
        assert_eq!(g[1].rows.len(), 1);
        assert_eq!(g[1].rows[0].under[0].session_id, "c");
    }

    #[test]
    fn listed_follows_the_folds() {
        let all = [
            s("a", "/w/x", 1.0, None),
            s("b", "/w/y", 3.0, None),
            s("c", "/w/x", 2.0, Some("a")),
        ];
        let g = groups(&all.iter().collect::<Vec<_>>(), |cwd| cwd, Stand::saved);
        assert_eq!(listed(&g, |_| true, &[], |_| false), ["b", "a"]);
        assert_eq!(listed(&g, |_| true, &["a".into()], |_| false), ["b", "a", "c"]);
        assert_eq!(listed(&g, |g| g.name == "x", &[], |_| false), ["a"]);
        assert_eq!(listed(&g, |_| true, &[], |id| id == "c"), ["b", "a", "c"]);
    }

    #[test]
    fn a_chat_is_archived_only_at_rest_with_those_it_started() {
        let all = [
            s("chat", "/w/x", 1.0, None),
            s("build", "/w/x", 2.0, Some("chat")),
            s("alone", "/w/y", 3.0, Some("gone")),
        ];
        let can = |at_work: &'static str| all.each_ref().map(|c| at_rest(c, &all, |id| id == at_work));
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
