// The folders behind the projects of Sessions: a repo has its worktrees, and the chats in all of them.
pub use super::projects::inside;
use crate::net::{Repo, SavedSession, Worktree};

#[derive(Default, PartialEq)]
pub struct Places {
    pub repos: Vec<Repo>,
    pub trees: Vec<Worktree>,
    // The folder whose projects are personal.
    pub root: String,
}

impl Places {
    pub fn is_personal(&self, cwd: &str) -> bool {
        is_personal(cwd, &self.root)
    }

    // The project a folder belongs to.
    pub fn home<'a>(&'a self, cwd: &'a str) -> &'a str {
        home(&self.repos, &self.trees, cwd)
    }

    pub fn repo(&self, cwd: &str) -> Option<&Repo> {
        self.repos.iter().find(|r| r.cwd == cwd)
    }

    // The worktrees of a project, the last used first.
    pub fn trees_of(&self, cwd: &str) -> Vec<&Worktree> {
        let mut trees: Vec<&Worktree> = self.trees.iter().filter(|w| w.repo == cwd).collect();
        trees.sort_by(|a, b| b.last_active.total_cmp(&a.last_active));
        trees
    }

    // The repos where no chat was, by name.
    pub fn unused(&self, chats: &[SavedSession]) -> Vec<&Repo> {
        let used = |r: &Repo| chats.iter().any(|c| self.home(&c.cwd) == r.cwd);
        let mut repos: Vec<&Repo> = self.repos.iter().filter(|r| !used(r)).collect();
        repos.sort_by_key(|r| r.name.to_lowercase());
        repos
    }
}

pub fn is_default(branch: &str) -> bool {
    matches!(branch, "" | "main" | "master" | "HEAD")
}

pub fn is_personal(cwd: &str, root: &str) -> bool {
    let ask = cwd.strip_suffix("/codex-personal").unwrap_or("");
    ask.ends_with("/.mekk") || ask.ends_with("/.agentview") || (!root.is_empty() && inside(cwd, root))
}

// The repo a folder is in, also when it is one of its worktrees, else the folder itself.
fn home<'a>(repos: &'a [Repo], trees: &'a [Worktree], cwd: &'a str) -> &'a str {
    if let Some(w) = trees.iter().find(|w| inside(cwd, &w.cwd)) {
        return if w.repo.is_empty() { &w.cwd } else { &w.repo };
    }
    let repo = repos.iter().filter(|r| inside(cwd, &r.cwd)).max_by_key(|r| r.cwd.len());
    repo.map_or(cwd, |r| &r.cwd)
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
    let repo = last(home(repos, trees, cwd));
    match trees.iter().find(|w| inside(cwd, &w.cwd)) {
        Some(w) => format!("{repo} · {}", last(&w.name)),
        None => repo,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_project_has_the_chats_of_its_worktrees() {
        let repo = |cwd: &str| Repo {
            name: cwd.rsplit('/').next().unwrap().into(),
            cwd: cwd.into(),
            ..Repo::default()
        };
        let tree = Worktree {
            repo: "/w/shop".into(),
            cwd: "/trees/dark".into(),
            ..Worktree::default()
        };
        let places = Places {
            repos: vec![repo("/w/shop"), repo("/w/shop/app"), repo("/w/Notes"), repo("/w/art")],
            trees: vec![tree],
            root: String::new(),
        };
        assert_eq!(places.home("/w/shop/src"), "/w/shop");
        assert_eq!(places.home("/w/shop/app/src"), "/w/shop/app");
        assert_eq!(places.home("/trees/dark"), "/w/shop");
        assert_eq!(places.home("/elsewhere"), "/elsewhere");
        let chat = SavedSession {
            cwd: "/trees/dark".into(),
            ..SavedSession::default()
        };
        let unused: Vec<&str> = places.unused(&[chat]).iter().map(|r| r.name.as_str()).collect();
        assert_eq!(unused, ["app", "art", "Notes"]);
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
}
