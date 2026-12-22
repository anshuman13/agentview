// What the message box offers for the word at the caret: `/` lists commands, `@` files and `@chat:` other chats.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Composer;
use crate::net::{Repo, SavedSession, Worktree};
use crate::protocol::SessionInfo;
use crate::sidebar::chat_place;
use crate::theme::{Colors, file_icon, tokens};
use crate::workspace::files::{char_ranges, fuzzy_match};

const MAX_ROWS: usize = 8;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Command,
    File,
    Chat,
}

// The word a suggestion replaces: from byte `start` to the caret.
#[derive(Debug, Clone, PartialEq)]
pub struct Trigger {
    pub kind: Kind,
    pub start: usize,
    pub query: String,
}

pub fn trigger_at(text: &str, caret: usize) -> Option<Trigger> {
    // "!" starts a shell command.
    if text.starts_with('!') {
        return None;
    }
    let word = text[..caret].rsplit(char::is_whitespace).next()?;
    let (kind, query) = if let Some(q) = word.strip_prefix('/') {
        (Kind::Command, q)
    } else if let Some(q) = word.strip_prefix("@chat:") {
        (Kind::Chat, q)
    } else {
        (Kind::File, word.strip_prefix('@')?)
    };
    Some(Trigger {
        kind,
        start: caret - word.len(),
        query: query.to_owned(),
    })
}

#[derive(Debug, Clone, PartialEq)]
pub struct Row {
    pub name: String,
    // The matched characters of the name.
    hits: Vec<usize>,
    detail: String,
    pub insert: String,
}

// The best matches of `query` by the text `key` gives, best first; ties keep the list's order.
fn rank<'a, T>(items: impl Iterator<Item = &'a T>, key: impl Fn(&T) -> &str, query: &str) -> Vec<(&'a T, Vec<usize>)> {
    let mut out: Vec<_> = items
        .filter_map(|t| fuzzy_match(key(t), query).map(|m| (t, m)))
        .collect();
    out.sort_by(|a, b| b.1.score.total_cmp(&a.1.score));
    out.truncate(MAX_ROWS);
    out.into_iter().map(|(t, m)| (t, m.hits)).collect()
}

// The session's slash commands: name and what each does.
fn commands(session: &SessionInfo) -> Vec<(String, String)> {
    let text = |c: &serde_json::Value, key: &str| c.get(key).and_then(|v| v.as_str()).unwrap_or_default().to_owned();
    let list = session.rest.get("commands").and_then(|v| v.as_array());
    list.into_iter()
        .flatten()
        .map(|c| (text(c, "name"), text(c, "description")))
        .collect()
}

// Without the quotes the agent reads the path up to its first space.
fn file_mention(path: &str) -> String {
    if path.contains(char::is_whitespace) {
        format!("@\"{path}\"")
    } else {
        format!("@{path}")
    }
}

#[derive(Default)]
pub struct Suggest {
    trigger: Option<Trigger>,
    // Closed with Escape; it opens again once the word changes.
    dismissed: Option<Trigger>,
    rows: Vec<Row>,
    picked: usize,
    // The folder whose files these are.
    pub folder: String,
    pub files: Vec<String>,
    pub chats: Vec<SavedSession>,
    pub repos: Vec<Repo>,
    pub trees: Vec<Worktree>,
}

impl Suggest {
    // Follows the text and the caret; the kind to load when a word of that kind begins.
    pub fn follow(&mut self, text: &str, caret: usize, session: &SessionInfo) -> Option<Kind> {
        let trigger = trigger_at(text, caret);
        if trigger == self.trigger {
            return None;
        }
        let closed = self.dismissed.take().is_some();
        let was = self.trigger.as_ref().map(|t| t.kind).filter(|_| !closed);
        self.trigger = trigger;
        self.picked = 0;
        self.rank(session);
        self.trigger.as_ref().map(|t| t.kind).filter(|k| Some(*k) != was)
    }

    // A recalled prompt or a chat's draft was put in the box: no list until it is typed in.
    pub fn placed(&mut self, text: &str, caret: usize) {
        self.trigger = trigger_at(text, caret);
        self.dismiss();
    }

    pub fn rank(&mut self, session: &SessionInfo) {
        self.rows = match &self.trigger {
            Some(t) if self.dismissed.as_ref() != Some(t) => self.matches(t, session),
            _ => Vec::new(),
        };
        self.picked = self.picked.min(self.rows.len().saturating_sub(1));
    }

    fn matches(&self, t: &Trigger, session: &SessionInfo) -> Vec<Row> {
        match t.kind {
            Kind::Command => rank(commands(session).iter(), |c| &c.0, &t.query)
                .into_iter()
                .map(|((name, about), hits)| Row {
                    // The slash shifts the matched characters.
                    hits: hits.into_iter().map(|h| h + 1).collect(),
                    name: format!("/{name}"),
                    detail: about.clone(),
                    insert: format!("/{name}"),
                })
                .collect(),
            Kind::File if session.cwd.as_deref() != Some(&self.folder) => Vec::new(),
            Kind::File => rank(self.files.iter(), |f| f, &t.query)
                .into_iter()
                .map(|(path, hits)| {
                    let base = path.rfind('/').map_or(0, |i| i + 1);
                    let before = path[..base].chars().count();
                    Row {
                        name: path[base..].to_owned(),
                        hits: hits.into_iter().filter_map(|h| h.checked_sub(before)).collect(),
                        detail: path[..base].trim_end_matches('/').to_owned(),
                        insert: file_mention(path),
                    }
                })
                .collect(),
            Kind::Chat => {
                let own = session.session_id.as_deref();
                let others = (self.chats.iter()).filter(|c| !c.title.is_empty() && Some(c.session_id.as_str()) != own);
                rank(others, |c| &c.title, &t.query)
                    .into_iter()
                    .map(|(chat, hits)| Row {
                        name: chat.title.clone(),
                        hits,
                        detail: chat_place(&self.repos, &self.trees, &chat.cwd),
                        insert: format!("@chat:{}", chat.session_id),
                    })
                    .collect()
            }
        }
    }

    pub fn open(&self) -> bool {
        !self.rows.is_empty()
    }

    // The command is typed in full, so Enter sends it.
    pub fn exact(&self) -> bool {
        let typed = self.trigger.as_ref().filter(|t| t.kind == Kind::Command);
        (typed.zip(self.rows.get(self.picked))).is_some_and(|(t, row)| row.insert[1..] == t.query)
    }

    pub fn turn(&mut self, up: bool) {
        let n = self.rows.len();
        self.picked = (self.picked + if up { n - 1 } else { 1 }) % n;
    }

    pub fn dismiss(&mut self) {
        self.dismissed.clone_from(&self.trigger);
        self.rows.clear();
    }

    // Where the row at `i`, or the picked one, goes, and its text.
    pub fn choice(&self, i: Option<usize>) -> Option<(usize, String)> {
        let row = self.rows.get(i.unwrap_or(self.picked))?;
        Some((self.trigger.as_ref()?.start, format!("{} ", row.insert)))
    }

    pub fn state(&self) -> serde_json::Value {
        let names: Vec<_> = self.rows.iter().map(|r| &r.name).collect();
        serde_json::json!({ "rows": names, "picked": self.picked })
    }

    // The list above the box.
    pub fn list(&self, c: &Colors, cx: &mut Context<Composer>) -> impl IntoElement + use<> {
        let files = self.trigger.as_ref().is_some_and(|t| t.kind == Kind::File);
        let rows = self.rows.iter().enumerate().map(|(i, row)| {
            div()
                .id(("suggestion", i))
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .h(tokens::SPACE_24)
                .px(tokens::SPACE_8)
                .rounded(tokens::R_CONTROL)
                .map(|d| {
                    if i == self.picked {
                        d.bg(c.list_focus_selected)
                    } else {
                        d.hover(|d| d.bg(c.list_hover))
                    }
                })
                .when(files, |d| d.child(file_icon::icon(&row.name, false, false)))
                .child(div().flex_none().max_w(relative(0.7)).truncate().child(
                    StyledText::new(row.name.clone()).with_highlights(char_ranges(&row.name, &row.hits, c.accent)),
                ))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child(row.detail.clone()),
                )
                // On the press, so the text keeps the keys.
                .on_mouse_down(
                    MouseButton::Left,
                    cx.listener(move |b, _, window, cx| {
                        window.prevent_default();
                        cx.stop_propagation();
                        b.choose(Some(i), window, cx);
                    }),
                )
        });
        let list = div()
            .absolute()
            .bottom(relative(1.))
            .left_0()
            .right_0()
            .mb(tokens::SPACE_4)
            .flex()
            .flex_col()
            .p(tokens::SPACE_4)
            .rounded(tokens::R_MENU)
            .border_1()
            .border_color(c.border)
            .bg(c.surf_overlay)
            .shadow_md()
            .text_size(tokens::TEXT_BODY)
            .text_color(c.fg)
            .occlude()
            .on_mouse_down_out(cx.listener(|b, _, _, cx| b.close_list(cx)))
            .children(rows);
        deferred(list).with_priority(1)
    }
}

#[cfg(test)]
mod tests {
    use super::{Kind, SavedSession, SessionInfo, Suggest, file_mention, trigger_at};
    use serde_json::json;

    fn at(text: &str, caret: usize) -> Option<(Kind, usize, String)> {
        trigger_at(text, caret).map(|t| (t.kind, t.start, t.query))
    }

    #[test]
    fn the_word_under_the_caret_decides() {
        assert_eq!(at("/", 1), Some((Kind::Command, 0, String::new())));
        assert_eq!(at("run /co", 7), Some((Kind::Command, 4, "co".into())));
        assert_eq!(at("/compact now", 5), Some((Kind::Command, 0, "comp".into())));
        assert_eq!(at("é\n@src/a", 9), Some((Kind::File, 3, "src/a".into())));
        assert_eq!(at("@chat", 5), Some((Kind::File, 0, "chat".into())));
        assert_eq!(at("see @chat:fix", 13), Some((Kind::Chat, 4, "fix".into())));
        for (text, caret) in [
            ("/compact now", 12),
            ("a/b", 3),
            ("mail@me", 7),
            ("!ls /tmp", 8),
            ("", 0),
        ] {
            assert_eq!(at(text, caret), None, "{text}");
        }
    }

    fn session() -> SessionInfo {
        let names = ["add-dir", "compact", "config", "cost", "doctor"];
        let commands: Vec<_> = names.iter().map(|n| json!({ "name": n, "description": "" })).collect();
        serde_json::from_value(json!({ "id": "c1", "sessionId": "s1", "cwd": "/w/a", "commands": commands })).unwrap()
    }

    fn names(s: &Suggest) -> Vec<&str> {
        s.rows.iter().map(|r| r.name.as_str()).collect()
    }

    #[test]
    fn commands_that_start_with_the_query_come_first() {
        let mut s = Suggest::default();
        assert_eq!(s.follow("/co", 3, &session()), Some(Kind::Command));
        assert_eq!(names(&s), ["/cost", "/config", "/compact", "/doctor"]);
        assert_eq!((&s.rows[0].hits, &s.rows[3].hits), (&vec![1, 2], &vec![3, 5]));
        assert!(!s.exact());
        s.turn(true);
        assert_eq!(s.choice(None), Some((0, "/doctor ".into())));
        s.turn(false);
        assert_eq!(s.follow("/cost", 5, &session()), None);
        assert!(s.exact());
    }

    #[test]
    fn escape_closes_the_list_until_the_word_changes() {
        let mut s = Suggest::default();
        s.follow("/co", 3, &session());
        s.dismiss();
        s.rank(&session());
        assert!(!s.open());
        s.follow("/con", 4, &session());
        assert!(s.open());
        s.dismiss();
        s.follow("", 0, &session());
        s.follow("/con", 4, &session());
        assert!(s.open());
    }

    #[test]
    fn a_text_put_in_the_box_opens_no_list_until_it_is_typed_in() {
        let mut s = Suggest::default();
        s.placed("/co", 3);
        assert_eq!(s.follow("/co", 3, &session()), None);
        s.rank(&session());
        assert!(!s.open());
        assert_eq!(s.follow("/com", 4, &session()), Some(Kind::Command));
        assert!(s.open());
        s.follow("", 0, &session());
        s.follow("/co", 3, &session());
        assert!(s.open());
        s.placed("see @src", 8);
        assert_eq!(s.follow("see @src/", 9, &session()), Some(Kind::File));
    }

    #[test]
    fn a_path_with_a_space_is_quoted() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/file-mention.json");
        let cases: Vec<serde_json::Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in cases {
            assert_eq!(file_mention(c["path"].as_str().unwrap()), c["mention"], "{}", c["name"]);
        }
    }

    #[test]
    fn files_are_the_open_folders_and_chats_leave_out_this_one() {
        let chat = |id: &str, title: &str| {
            serde_json::from_value::<SavedSession>(json!({ "sessionId": id, "title": title, "cwd": "/else/where" }))
                .unwrap()
        };
        let mut s = Suggest {
            folder: "/w/a".into(),
            files: vec!["src/store.ts".into(), "README.md".into()],
            chats: vec![chat("s1", "Fix this"), chat("s2", "Fix that"), chat("s3", "")],
            ..Suggest::default()
        };
        s.follow("fix @sto", 8, &session());
        assert_eq!(
            (s.rows[0].name.as_str(), s.rows[0].detail.as_str()),
            ("store.ts", "src")
        );
        assert_eq!(s.rows[0].hits, [0, 1, 2]);
        assert_eq!(s.choice(Some(0)), Some((4, "@src/store.ts ".into())));
        assert_eq!(s.follow("@chat:", 6, &session()), Some(Kind::Chat));
        assert_eq!((names(&s), s.rows[0].detail.as_str()), (vec!["Fix that"], "where"));
        assert_eq!(s.choice(None), Some((0, "@chat:s2 ".into())));
        s.folder = "/w/b".into();
        s.follow("@sto", 4, &session());
        assert!(!s.open());
    }
}
