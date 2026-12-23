// The Workspace view's folders: repos with their worktrees and saved
// chats, split into Work and Personal and grouped by kind.
pub use super::projects::inside;
use crate::net::{Repo, SavedSession, Worktree};

const WEEK: f64 = 7.0 * 86_400_000.0;

pub const KINDS: [(&str, &str, &str); 8] = [
    ("new", "New", "new-folder"),
    ("web", "Web apps", "globe"),
    ("service", "Services", "server"),
    ("infra", "Infra", "layers"),
    ("data", "Data", "database"),
    ("app", "Apps", "device-mobile"),
    ("docs", "Docs", "book"),
    ("other", "Other", "repo"),
];

#[derive(Debug, Clone, PartialEq)]
pub struct Folder {
    pub cwd: String,
    pub name: String,
    pub repo: Option<Repo>,
    pub trees: Vec<Worktree>,
    pub chats: Vec<SavedSession>,
    pub last: f64,
    pub hit: bool,
}

pub fn is_default(branch: &str) -> bool {
    matches!(branch, "" | "main" | "master" | "HEAD")
}

pub fn is_personal(cwd: &str, root: &str) -> bool {
    let ask = cwd.strip_suffix("/codex-personal").unwrap_or("");
    ask.ends_with("/.mekk") || ask.ends_with("/.agentview") || (!root.is_empty() && inside(cwd, root))
}

// The chats a row stands for: top-level chats not started by another listed chat.
fn top(chats: &[SavedSession]) -> Vec<&SavedSession> {
    let ids: Vec<&str> = chats.iter().map(|c| c.session_id.as_str()).collect();
    chats
        .iter()
        .filter(|c| c.parent_id.is_none() && !c.spawned_by.as_deref().is_some_and(|p| ids.contains(&p)))
        .collect()
}

pub fn build(repos: &[Repo], trees: &[Worktree], chats: &[SavedSession]) -> Vec<Folder> {
    let mut out: Vec<Folder> = Vec::new();
    fn at<'a>(out: &'a mut Vec<Folder>, cwd: &str, repo: Option<&Repo>) -> &'a mut Folder {
        if let Some(i) = out.iter().position(|f| f.cwd == cwd) {
            return &mut out[i];
        }
        out.push(Folder {
            cwd: cwd.to_owned(),
            name: cwd
                .rsplit('/')
                .next()
                .filter(|n| !n.is_empty())
                .unwrap_or("Unknown folder")
                .to_owned(),
            repo: repo.cloned(),
            trees: vec![],
            chats: vec![],
            last: repo.map_or(0.0, |r| r.last_commit),
            hit: false,
        });
        out.last_mut().expect("pushed")
    }
    for r in repos {
        at(&mut out, &r.cwd, Some(r));
    }
    for w in trees {
        let key = if w.repo.is_empty() { &w.cwd } else { &w.repo };
        at(&mut out, key, None).trees.push(w.clone());
    }
    let mut dirs: Vec<String> = out.iter().map(|f| f.cwd.clone()).collect();
    dirs.sort_by_key(|d| std::cmp::Reverse(d.len()));
    for c in top(chats) {
        let key = match trees.iter().find(|w| inside(&c.cwd, &w.cwd)) {
            Some(w) if !w.repo.is_empty() => w.repo.clone(),
            Some(w) => w.cwd.clone(),
            None => dirs
                .iter()
                .find(|d| inside(&c.cwd, d))
                .cloned()
                .unwrap_or_else(|| c.cwd.clone()),
        };
        let f = at(&mut out, &key, None);
        f.chats.push(c.clone());
        f.last = f.last.max(c.last_modified);
    }
    for f in &mut out {
        f.chats.sort_by(|a, b| b.last_modified.total_cmp(&a.last_modified));
    }
    out.sort_by(|a, b| b.last.total_cmp(&a.last));
    out
}

// A chat's folder by name: its repo, with the worktree it works in.
pub fn chat_place(repos: &[Repo], trees: &[Worktree], cwd: &str) -> String {
    let last = |path: &str| {
        path.rsplit('/')
            .next()
            .filter(|n| !n.is_empty())
            .unwrap_or(path)
            .to_owned()
    };
    if let Some(w) = trees.iter().find(|w| inside(cwd, &w.cwd)) {
        let repo = if w.repo.is_empty() { &w.cwd } else { &w.repo };
        return format!("{} · {}", last(repo), last(&w.name));
    }
    let repo = repos.iter().filter(|r| inside(cwd, &r.cwd)).max_by_key(|r| r.cwd.len());
    last(repo.map_or(cwd, |r| &r.cwd))
}

// The folders that match the search: a name or branch match keeps everything, else only the matching chats.
pub fn filter(folders: Vec<Folder>, q: &str) -> Vec<Folder> {
    let q = q.trim().to_lowercase();
    if q.is_empty() {
        return folders;
    }
    let has = |s: &str| s.to_lowercase().contains(&q);
    folders
        .into_iter()
        .filter_map(|mut d| {
            if has(&d.name) || d.repo.as_ref().is_some_and(|r| has(&r.branch)) {
                return Some(d);
            }
            d.chats.retain(|s| has(&s.title));
            d.trees.retain(|w| has(&w.name));
            d.hit = true;
            (!d.chats.is_empty() || !d.trees.is_empty()).then_some(d)
        })
        .collect()
}

pub fn active(f: &Folder, live: &[&str], now: f64) -> bool {
    f.repo.as_ref().is_some_and(|r| r.dirty > 0 || !is_default(&r.branch))
        || !f.trees.is_empty()
        || now - f.last < WEEK
        || live
            .iter()
            .any(|c| inside(c, &f.cwd) || f.trees.iter().any(|w| inside(c, &w.cwd)))
}

pub struct KindGroup<'a> {
    pub kind: &'static str,
    pub label: &'static str,
    pub icon: &'static str,
    pub items: Vec<(&'a Folder, bool)>,
}

pub fn by_kind<'a>(folders: &'a [Folder], live: &[&str], now: f64) -> Vec<KindGroup<'a>> {
    KINDS
        .iter()
        .map(|&(kind, label, icon)| {
            let mut items: Vec<(&Folder, bool)> = folders
                .iter()
                .filter(|f| f.repo.as_ref().map_or("other", |r| r.kind.as_str()) == kind)
                .map(|f| (f, active(f, live, now)))
                .collect();
            items.sort_by(|x, y| y.1.cmp(&x.1).then_with(|| x.0.name.cmp(&y.0.name)));
            KindGroup {
                kind,
                label,
                icon,
                items,
            }
        })
        .filter(|g| !g.items.is_empty())
        .collect()
}

// Java's String.hashCode over UTF-16, floor-mod the hue count.
pub fn hue_index(name: &str, n: i32) -> usize {
    let mut h: i32 = 0;
    for u in name.encode_utf16() {
        h = h.wrapping_mul(31).wrapping_add(i32::from(u));
    }
    h.rem_euclid(n) as usize
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo(cwd: &str, kind: &str, last: f64) -> Repo {
        Repo {
            name: cwd.rsplit('/').next().unwrap().into(),
            kind: kind.into(),
            cwd: cwd.into(),
            branch: "main".into(),
            dirty: 0,
            last_commit: last,
        }
    }

    fn chat(id: &str, cwd: &str, at: f64) -> SavedSession {
        SavedSession {
            session_id: id.into(),
            title: id.into(),
            cwd: cwd.into(),
            last_modified: at,
            ..SavedSession::default()
        }
    }

    #[test]
    fn chats_go_to_the_deepest_repo_and_folders_sort_by_last() {
        let f = build(
            &[repo("/w/a", "web", 1.0), repo("/w/b", "app", 2.0)],
            &[],
            &[chat("x", "/w/a/sub", 5.0), chat("y", "/elsewhere", 0.5)],
        );
        assert_eq!(
            f.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(),
            ["a", "b", "elsewhere"]
        );
        assert_eq!(f[0].chats[0].session_id, "x");
    }

    #[test]
    fn kinds_put_active_first_then_by_name() {
        let f = build(&[repo("/w/z", "web", 100.0), repo("/w/a", "web", 0.0)], &[], &[]);
        let g = by_kind(&f, &["/w/a/x"], 100.0);
        assert_eq!(g.len(), 1);
        assert_eq!(
            g[0].items.iter().map(|i| i.0.name.as_str()).collect::<Vec<_>>(),
            ["a", "z"]
        );
    }

    #[test]
    fn chat_place_cases() {
        #[derive(serde::Deserialize)]
        struct Case {
            name: String,
            cwd: String,
            expected: String,
        }
        #[derive(serde::Deserialize)]
        struct World {
            repos: Vec<Repo>,
            trees: Vec<Worktree>,
            cases: Vec<Case>,
        }
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/chat-place.json");
        let w: World = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in w.cases {
            assert_eq!(chat_place(&w.repos, &w.trees, &c.cwd), c.expected, "{}", c.name);
        }
    }

    #[test]
    fn personal_by_root() {
        assert!(is_personal("/u/p/x", "/u/p"));
        assert!(!is_personal("/u/px", "/u/p"));
        assert!(!is_personal("/u/p", ""));
    }

    #[test]
    fn hue_matches_java_hash() {
        assert_eq!(hue_index("a", 8), 1);
        assert_eq!(hue_index("", 8), 0);
    }
}
