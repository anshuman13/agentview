use serde_json::Value;

use crate::chat::{later, names_task, plain_name};
use crate::net::SavedSession;
use crate::protocol::{LiveChat, PendingRequest};
use crate::time::now_ms;

// What a chat says in every list, in the order of what needs you, as `needsState` in `shared/chat/needsYou.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum RowState {
    Needs,
    // It only has requests you put off.
    Later,
    Failed,
    Finished,
    Running,
}

impl RowState {
    pub fn name(self) -> &'static str {
        match self {
            RowState::Needs => "needs",
            RowState::Later => "later",
            RowState::Failed => "failed",
            RowState::Finished => "finished",
            RowState::Running => "running",
        }
    }

    // Its name for you.
    pub fn says(self) -> &'static str {
        match self {
            RowState::Needs => "Needs you",
            RowState::Later => "Later",
            RowState::Failed => "Stopped",
            RowState::Finished => "New reply",
            RowState::Running => "Working",
        }
    }
}

pub fn row_state(c: &LiveChat) -> Option<RowState> {
    let run = c.rest.get("run").filter(|r| r.is_object());
    let building = run.is_some_and(|r| r["kind"] == "build" && r["state"] == "running");
    if c.pending > 0 || run.is_some_and(|r| r["needsYou"] == true) {
        Some(RowState::Needs)
    } else if c.later.is_some() {
        Some(RowState::Later)
    } else if c.failed {
        Some(RowState::Failed)
    } else if c.running || c.agents > 0 || c.commands > 0 || building {
        (!c.stalled).then_some(RowState::Running)
    } else {
        // A paused build that does not need you goes on by itself, so it has not finished.
        let paused = run.is_some_and(|r| r["kind"] == "build" && r["state"] == "paused");
        (c.unseen && !paused).then_some(RowState::Finished)
    }
}

// It runs, also when it stalled, or waits on you.
pub fn busy(c: &LiveChat) -> bool {
    c.running
        || matches!(
            row_state(c),
            Some(RowState::Needs | RowState::Later | RowState::Running)
        )
}

// A row's state and whether it is news to you.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Mark {
    pub state: Option<RowState>,
    pub unseen: bool,
}

impl Mark {
    // An open chat's own marks win over the saved ones.
    pub fn of(saved: Option<&SavedSession>, live: Option<&LiveChat>) -> Self {
        if let Some(c) = live {
            return Self {
                state: row_state(c),
                unseen: c.unseen,
            };
        }
        let failed = saved.filter(|s| s.failed).map(|_| RowState::Failed);
        let unseen = saved.is_some_and(|s| s.unseen);
        Self {
            state: failed.or(unseen.then_some(RowState::Finished)),
            unseen,
        }
    }

    // The state while it asks for attention: a failure you have seen keeps its label but does not.
    pub fn calls(self) -> Option<RowState> {
        self.state.filter(|s| *s != RowState::Failed || self.unseen)
    }

    // A turn ended since you looked.
    pub fn news(self) -> bool {
        self.unseen && matches!(self.state, Some(RowState::Failed | RowState::Finished))
    }
}

// What can be done with a chat from its row. The words, their order and when one is off are the same on the phone
// (`sessions/ChatAct.kt`) and in `shared/fixtures/chat-menu.json`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChatAct {
    Rename,
    Pin,
    Unpin,
    Mute,
    Unmute,
    Archive,
}

impl ChatAct {
    pub fn label(self) -> &'static str {
        match self {
            ChatAct::Rename => "Rename",
            ChatAct::Pin => "Pin",
            ChatAct::Unpin => "Unpin",
            ChatAct::Mute => "Mute",
            ChatAct::Unmute => "Unmute",
            ChatAct::Archive => "Archive",
        }
    }

    pub fn works(self, busy: bool, build: bool) -> bool {
        match self {
            ChatAct::Archive => !busy,
            ChatAct::Pin | ChatAct::Unpin => !build,
            _ => true,
        }
    }
}

pub fn chat_menu(pinned: bool, muted: bool) -> [ChatAct; 4] {
    [
        ChatAct::Rename,
        if pinned { ChatAct::Unpin } else { ChatAct::Pin },
        if muted { ChatAct::Unmute } else { ChatAct::Mute },
        ChatAct::Archive,
    ]
}

// One row for the list of what needs you.
#[derive(Debug, Clone, PartialEq)]
pub struct NeedsRow<'a> {
    // The live chat's id, or the session of a closed one.
    pub id: &'a str,
    // The listed session it belongs to, which stays the same when the chat opens or closes.
    pub row: &'a str,
    pub title: &'a str,
    pub cwd: &'a str,
    pub last_active: f64,
    pub mark: Mark,
    pub live: Option<&'a LiveChat>,
}

impl<'a> NeedsRow<'a> {
    pub fn saved(s: &'a SavedSession, live: Option<&'a LiveChat>) -> Self {
        Self {
            id: live.map_or(&s.session_id, |c| &c.id),
            row: &s.session_id,
            title: &s.title,
            cwd: &s.cwd,
            last_active: live.map_or(s.last_modified, |c| c.last_active as f64),
            mark: Mark::of(Some(s), live),
            live,
        }
    }

    // An open chat that is not saved yet.
    pub fn new(row: &'a str, c: &'a LiveChat) -> Self {
        Self {
            id: &c.id,
            row,
            title: &c.title,
            cwd: &c.cwd,
            last_active: c.last_active as f64,
            mark: Mark::of(None, Some(c)),
            live: Some(c),
        }
    }
}

// The longest wait first and what you put off last, the soonest first, then the newest failed and finished ones, then
// running by title, so its rows do not move.
// The same order as `needsYou` in `shared/chat/needsYou.ts`.
pub fn needs_you<'a>(rows: impl Iterator<Item = NeedsRow<'a>>) -> Vec<(NeedsRow<'a>, RowState)> {
    let mut out: Vec<_> = rows.filter_map(|r| r.mark.calls().map(|state| (r, state))).collect();
    out.sort_by(|(a, state), (b, other)| {
        let within = match state {
            RowState::Needs => a.last_active.total_cmp(&b.last_active),
            RowState::Later => a.live.and_then(|c| c.later).cmp(&b.live.and_then(|c| c.later)),
            RowState::Running => a.title.cmp(b.title),
            _ => b.last_active.total_cmp(&a.last_active),
        };
        state.cmp(other).then(within).then_with(|| a.id.cmp(b.id))
    });
    out
}

// How many of them stand on top of the chat list. The rest is behind "All that need you".
pub const NEEDS_ROWS: usize = 3;

// The first rows, and whether there are more behind the link under them.
pub fn short<T>(rows: &[T], limit: usize) -> (&[T], bool) {
    (&rows[..rows.len().min(limit)], rows.len() > limit)
}

// The chat the line above the box names after the last answer in `here`: the first other one that waits. None while
// `here` itself still waits. As `nextWaiting` in `shared/chat/needsYou.ts`.
pub fn next_waiting<'a>(chats: &'a [LiveChat], here: &str) -> Option<&'a LiveChat> {
    let rows = needs_you(chats.iter().map(|c| NeedsRow::new(&c.id, c)));
    let mut waits = rows.into_iter().filter(|(_, state)| *state == RowState::Needs);
    let first = waits.next()?.0;
    let here_waits = first.id == here || waits.any(|(r, _)| r.id == here);
    first.live.filter(|_| !here_waits)
}

// The chat to open next: the first in `order` that this walk, `seen`, has not opened. After the last one it starts again,
// with another chat than the one just opened when there is one.
pub fn next_need<'a>(order: &[&'a str], seen: &mut Vec<String>) -> Option<&'a str> {
    let fresh = order.iter().find(|id| !seen.iter().any(|s| s == *id));
    let next = fresh.or_else(|| {
        let last = seen.pop();
        seen.clear();
        let other = order.iter().find(|id| Some(**id) != last.as_deref());
        other.or(order.first())
    })?;
    seen.push((*next).to_owned());
    Some(next)
}

// The second line of a chat's row, which only one that runs or waits on you has: what it is on, what it asks or when it
// asks again.
pub fn doing(c: &LiveChat, state: Option<RowState>) -> Option<String> {
    let line = match state? {
        RowState::Running => work_lines(c).join(" · "),
        RowState::Needs => {
            let question = match &c.request {
                Some(PendingRequest::Question { questions, .. }) => questions.first().map(|q| q.question.as_str()),
                _ => None,
            };
            let why = c.rest.get("run").and_then(|r| r["why"].as_str());
            let said = [question, c.ask.as_deref(), why].into_iter().flatten();
            let mut lines = said.filter_map(|t| t.lines().map(str::trim).find(|l| !l.is_empty()));
            lines.next().unwrap_or("Needs you").to_owned()
        }
        RowState::Later => later::row(c.later?, now_ms()),
        RowState::Failed | RowState::Finished => return None,
    };
    (!line.is_empty()).then_some(line)
}

// What a busy chat is on: a build's "7 of 18 done", then its running agents, or its status without any.
fn work_lines(c: &LiveChat) -> Vec<String> {
    const SHOWN: usize = 5;
    let agents = c.rest.get("agentList").and_then(Value::as_array);
    let mut names: Vec<String> = agents
        .into_iter()
        .flatten()
        .filter_map(|a| a["description"].as_str())
        .filter(|d| !d.is_empty())
        .map(|d| if names_task(d, None) { plain_name(d) } else { d })
        .map(str::to_owned)
        .collect();
    let more = names.len().saturating_sub(SHOWN);
    names.truncate(SHOWN);
    if more > 0 {
        names.push(format!("{more} more"));
    }
    if names.is_empty() && !c.status.is_empty() {
        names.push(c.status.clone());
    }
    let progress = c.rest.get("run").and_then(|r| r["progress"].as_str());
    progress.map(|p| format!("{p} done")).into_iter().chain(names).collect()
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
    use super::super::projects::{self, Stand};
    use super::*;

    fn live(json: &str) -> LiveChat {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn next_goes_round_the_chats_that_need_you() {
        let walk = |orders: &[&[&'static str]], start: &[&str]| -> Vec<Option<&'static str>> {
            let mut seen: Vec<String> = start.iter().map(|s| s.to_string()).collect();
            orders.iter().map(|o| next_need(o, &mut seen)).collect()
        };
        let all: &[&str] = &["a", "b", "c"];
        assert_eq!(walk(&[all; 5], &[]), ["a", "b", "c", "a", "b"].map(Some));
        // It goes on from the open chat, and one that opened leaves the list when it had only finished.
        assert_eq!(walk(&[all, &["a", "c"], &["a"]], &["a"]), ["b", "c", "a"].map(Some));
        assert_eq!(walk(&[&["a"], &["a"]], &["a"]), ["a", "a"].map(Some));
        assert_eq!(walk(&[&[], &["a"]], &["x"]), [None, Some("a")]);
    }

    #[test]
    fn state_follows_web_order() {
        let s = |j: &str| row_state(&live(j));
        assert_eq!(
            s(r#"{"id":"a","pending":1,"failed":true,"running":true}"#),
            Some(RowState::Needs)
        );
        assert_eq!(s(r#"{"id":"a","failed":true,"running":true}"#), Some(RowState::Failed));
        assert_eq!(s(r#"{"id":"a","running":true}"#), Some(RowState::Running));
        assert_eq!(s(r#"{"id":"a","running":true,"stalled":true}"#), None);
        assert_eq!(s(r#"{"id":"a"}"#), None);
        assert_eq!(s(r#"{"id":"a","agents":2}"#), Some(RowState::Running));
        let run = |state, needs| {
            s(&format!(
                r#"{{"id":"a","run":{{"kind":"build","state":"{state}","needsYou":{needs}}}}}"#
            ))
        };
        assert_eq!(run("running", false), Some(RowState::Running));
        assert_eq!(run("paused", true), Some(RowState::Needs));
        assert_eq!(run("paused", false), None);
    }

    #[test]
    fn needs_you_cases() {
        #[derive(serde::Deserialize)]
        struct Case {
            name: String,
            chats: Vec<LiveChat>,
            expected: Vec<(String, String)>,
            #[serde(default)]
            states: std::collections::HashMap<String, Option<String>>,
            #[serde(default)]
            next: std::collections::HashMap<String, Option<String>>,
        }
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/needs-you.json");
        let cases: Vec<Case> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in cases {
            let got = needs_you(c.chats.iter().map(|chat| NeedsRow::new(&chat.id, chat)));
            let got: Vec<(String, String)> = got.into_iter().map(|(r, s)| (r.id.into(), s.name().into())).collect();
            assert_eq!(got, c.expected, "{}", c.name);
            for chat in &c.chats {
                if let Some(state) = c.states.get(&chat.id) {
                    assert_eq!(row_state(chat).map(RowState::name), state.as_deref(), "{}", c.name);
                }
            }
            for (here, next) in &c.next {
                let got = next_waiting(&c.chats, here).map(|chat| &chat.id);
                assert_eq!(got, next.as_ref(), "{}: after {here}", c.name);
            }
        }
    }

    // The chats of a case in `shared/fixtures/chat-list.json`. One with a count stands for that many: w1, w2 and so on,
    // each used a little later than the one before.
    fn listed(case: &Value) -> Vec<LiveChat> {
        let of = |chat: &Value| -> LiveChat { serde_json::from_value(chat.clone()).unwrap() };
        let chats = case["chats"].as_array().unwrap().iter();
        chats
            .flat_map(|chat| match chat["count"].as_i64() {
                None => vec![of(chat)],
                Some(n) => (1..=n)
                    .map(|i| {
                        let mut one = of(chat);
                        one.id = format!("{}{i}", one.id);
                        one.last_active += i;
                        one
                    })
                    .collect(),
            })
            .collect()
    }

    #[test]
    fn what_needs_you_is_first() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/chat-list.json");
        let cases: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for case in cases["needs"].as_array().unwrap() {
            let chats = listed(case);
            let rows = needs_you(chats.iter().map(|c| NeedsRow::new(&c.id, c))).into_iter();
            let rows: Vec<&str> = rows.filter(|(_, s)| *s == RowState::Needs).map(|(r, _)| r.id).collect();
            let (first, more) = short(&rows, NEEDS_ROWS);
            assert_eq!(serde_json::json!(first), case["rows"], "{}", case["name"]);
            assert_eq!(serde_json::json!(more), case["more"], "{}", case["name"]);
        }
    }

    #[test]
    fn the_menu_of_a_chat() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/chat-menu.json");
        let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for case in cases {
            let is = |key: &str| case["chat"][key] == true;
            let acts = chat_menu(is("pinned"), is("muted"));
            assert_eq!(
                serde_json::json!(acts.map(ChatAct::label)),
                case["items"],
                "{}",
                case["name"]
            );
            let off = acts.iter().filter(|a| !a.works(is("busy"), is("build")));
            let off: Vec<&str> = off.map(|a| a.label()).collect();
            assert_eq!(serde_json::json!(off), case["off"], "{}", case["name"]);
        }
    }

    #[test]
    fn a_project_shows_five_chats() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/chat-list.json");
        let cases: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for case in cases["projects"].as_array().unwrap() {
            let chats = listed(case);
            let saved = chats.iter().map(|c| SavedSession {
                session_id: c.id.clone(),
                cwd: "/w/shop".into(),
                ..SavedSession::default()
            });
            let saved: Vec<SavedSession> = saved.collect();
            let stand = |s: &SavedSession| {
                let c = chats.iter().find(|c| c.id == s.session_id).unwrap();
                Stand {
                    pinned: c.rest.get("pinned") == Some(&Value::Bool(true)),
                    stopped: Mark::of(Some(s), Some(c)).state == Some(RowState::Failed),
                    last: c.last_active as f64,
                }
            };
            let mut groups = projects::groups(&saved.iter().collect::<Vec<_>>(), |cwd| cwd, stand);
            assert_eq!(groups.len(), 1);
            groups[0].shorten();
            let rows: Vec<&str> = groups[0].rows.iter().map(|r| r.chat.session_id.as_str()).collect();
            assert_eq!(serde_json::json!(rows), case["rows"], "{}", case["name"]);
            assert_eq!(serde_json::json!(groups[0].more), case["more"], "{}", case["name"]);
            assert_eq!(
                serde_json::json!(groups[0].stopped),
                case["stopped"],
                "{}",
                case["name"]
            );
        }
    }

    #[test]
    fn a_closed_chat_has_its_saved_marks_and_an_open_one_its_own() {
        let saved = |unseen, failed| SavedSession {
            unseen,
            failed,
            ..SavedSession::default()
        };
        let state = |s: &SavedSession| Mark::of(Some(s), None).state;
        assert_eq!(state(&saved(true, false)), Some(RowState::Finished));
        assert_eq!(state(&saved(true, true)), Some(RowState::Failed));
        assert_eq!(state(&saved(false, false)), None);
        let open = live(r#"{"id":"a"}"#);
        assert_eq!(Mark::of(Some(&saved(true, true)), Some(&open)), Mark::default());
    }

    #[test]
    fn work_lines_name_the_agents_or_the_status() {
        let w = |j: &str| work_lines(&live(j));
        assert_eq!(w(r#"{"id":"a","status":"Reading"}"#), ["Reading"]);
        assert_eq!(
            w(
                r#"{"id":"a","status":"Waiting","agentList":[{"description":"Task 6: Header (S3, V1)"},{"description":"Task 12"}],
                "run":{"progress":"7 of 18"}}"#
            ),
            ["7 of 18 done", "Task 6: Header", "Task 12"]
        );
        assert!(w(r#"{"id":"a"}"#).is_empty());
    }

    #[test]
    fn only_a_chat_that_runs_or_waits_says_what() {
        let says = |j: &str| {
            let c = live(j);
            doing(&c, row_state(&c))
        };
        let run = r#"{"id":"a","running":true,"status":"Reading","run":{"progress":"7 of 18"}}"#;
        assert_eq!(says(run).as_deref(), Some("7 of 18 done · Reading"));
        assert_eq!(says(r#"{"id":"a","pending":1}"#).as_deref(), Some("Needs you"));
        assert_eq!(
            says(r#"{"id":"a","pending":1,"ask":"Allow Bash?"}"#).as_deref(),
            Some("Allow Bash?")
        );
        assert_eq!(says(r#"{"id":"a","unseen":true,"status":"Idle"}"#), None);
        assert_eq!(says(r#"{"id":"a","status":"Idle"}"#), None);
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
