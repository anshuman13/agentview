// Source Control: the chat folder's branch with Fetch, Pull and Push, the commit box, and the staged and unstaged
// files with stage, unstage and discard in the side pane, and the history graph with compare between refs in the
// main area. A file opens as an inline diff against HEAD, where the editor stages, unstages or reverts one block.
// With the keys on the list ↑ and ↓ move over the files, Enter shows the diff, F7 steps through it, Space stages
// and c goes to the message, where Escape returns to the list. ← folds the list the row is in and → opens it again. g has
// the message written, Delete discards the file after a question, p pushes and u pulls.
pub mod history;
mod lanes;
mod rules;
mod view;

use gpui_kit::component::input::{InputEvent, TextareaState};
use gpui_kit::*;
use serde_json::json;

use super::editor::{NextChange, PreviousChange};
use super::files::{OpenFile, fetch};
use crate::hub::reveal::Reveal;
use crate::net::{Api, GitFile, GitStatus, NetResult};
use rules::{Done, Refusal};

actions!(
    source_control,
    [
        NextFile,
        PrevFile,
        FoldList,
        OpenList,
        ShowDiff,
        StageFile,
        DiscardFile,
        WriteMessage,
        GenerateMessage,
        CommitAndPush,
        PushBranch,
        PullBranch
    ]
);

const CONTEXT: &str = "SourceControl";
// The message box and the questions are inside the pane, so their keys are left to them.
const LIST_ONLY: &str = "SourceControl && !Input && !Question";
const NO_QUESTION: &str = "SourceControl && !Question";

pub fn init(cx: &mut App) {
    cx.bind_keys([
        KeyBinding::new("down", NextFile, Some(LIST_ONLY)),
        KeyBinding::new("up", PrevFile, Some(LIST_ONLY)),
        KeyBinding::new("left", FoldList, Some(LIST_ONLY)),
        KeyBinding::new("right", OpenList, Some(LIST_ONLY)),
        KeyBinding::new("enter", ShowDiff, Some(LIST_ONLY)),
        KeyBinding::new("space", StageFile, Some(LIST_ONLY)),
        KeyBinding::new("c", WriteMessage, Some(LIST_ONLY)),
        KeyBinding::new("g", GenerateMessage, Some(LIST_ONLY)),
        KeyBinding::new("p", PushBranch, Some(LIST_ONLY)),
        KeyBinding::new("u", PullBranch, Some(LIST_ONLY)),
        KeyBinding::new("delete", DiscardFile, Some(LIST_ONLY)),
        KeyBinding::new("backspace", DiscardFile, Some(LIST_ONLY)),
        // Also from the message.
        KeyBinding::new("shift-cmd-enter", CommitAndPush, Some(NO_QUESTION)),
        KeyBinding::new("f7", NextChange, Some(LIST_ONLY)),
        KeyBinding::new("shift-f7", PreviousChange, Some(LIST_ONLY)),
    ]);
}

// Asks to show a changed file as a diff. With `stay` the list keeps the keys.
pub struct OpenDiff {
    pub path: String,
    pub stay: bool,
}
// Asks the shown diff to step to its next change, or the previous one.
pub struct StepDiff(pub bool);
// Asks to show the history graph in the main area.
pub struct ShowHistory;

// A write that waits for a yes in the dialog.
#[derive(Clone)]
enum AskRun {
    Discard(Vec<String>),
    StageAllAndCommit,
}

#[derive(Clone)]
struct Ask {
    title: String,
    action: &'static str,
    run: AskRun,
}

// A git write finished, so files on disk and HEAD may differ from what is shown.
pub struct Wrote;

pub struct Changes {
    pub focus: FocusHandle,
    reveal: Reveal,
    api: Api,
    chat: String,
    pub status: Option<GitStatus>,
    upstream: Option<String>,
    // What a branch without an upstream would push: its commits that are on no remote, once there is a remote.
    unsent: i64,
    has_remote: bool,
    last_fetch: Option<f64>,
    message: Entity<TextareaState>,
    // The last refused write, shown until the next one.
    error: Option<Refusal>,
    // Git's text in it, which opens at its end: there it says why.
    error_scroll: ScrollHandle,
    // The last commit, push or pull that went through, shown until the next write.
    done: Option<Done>,
    // Why the status could not be read, until it can be.
    unread: Option<String>,
    // The running write: stage, commit, fetch, pull, push...
    busy: Option<&'static str>,
    amend: bool,
    // Staged Changes and Changes folds, and how many rows each shows.
    open: [bool; 2],
    ask: Option<Ask>,
    // The row the keys act on, also the one whose diff was opened last, as (staged, path).
    selected: Option<(bool, String)>,
    // A commit went through, so the next render empties the message.
    committed: bool,
    // The message box's placeholder, which names the branch.
    placeholder: String,
    // A generated message the next render puts in the box.
    drafted: Option<String>,
    // After the commit: None, or push (false) or pull then push (true).
    publish: Option<bool>,
    // The running commit is followed by a push.
    publishes: bool,
    _sub: Subscription,
}

impl EventEmitter<OpenDiff> for Changes {}
impl EventEmitter<StepDiff> for Changes {}
impl EventEmitter<ShowHistory> for Changes {}
impl EventEmitter<Wrote> for Changes {}
impl EventEmitter<OpenFile> for Changes {}

impl Changes {
    pub fn new(api: Api, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let message = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(1, 10)
                .placeholder("Message (⌘Enter to commit)")
        });
        let sub = cx.subscribe(&message, |c, _, ev: &InputEvent, cx| match ev {
            InputEvent::PressEnter { secondary: true, .. } => c.commit(cx),
            InputEvent::Change => cx.notify(),
            _ => {}
        });
        Self {
            focus: cx.focus_handle(),
            reveal: Reveal::default(),
            api,
            chat: String::new(),
            status: None,
            upstream: None,
            unsent: 0,
            has_remote: false,
            last_fetch: None,
            message,
            error: None,
            error_scroll: ScrollHandle::new(),
            done: None,
            unread: None,
            busy: None,
            amend: false,
            open: [true; 2],
            ask: None,
            selected: None,
            committed: false,
            placeholder: String::new(),
            drafted: None,
            publish: None,
            publishes: false,
            _sub: sub,
        }
    }

    pub fn set_chat(&mut self, chat: &str, cx: &mut Context<Self>) {
        self.chat = chat.to_owned();
        self.status = None;
        self.upstream = None;
        self.unsent = 0;
        self.has_remote = false;
        self.last_fetch = None;
        self.error = None;
        self.done = None;
        self.unread = None;
        self.ask = None;
        self.refresh(cx);
    }

    pub fn refresh(&mut self, cx: &mut Context<Self>) {
        if self.chat.is_empty() {
            return;
        }
        let (api, chat) = (self.api.clone(), self.chat.clone());
        fetch(
            cx,
            move || api.git_status(&chat),
            |c, r, cx| {
                match r {
                    Ok(s) => {
                        c.status = Some(s);
                        c.unread = None;
                    }
                    Err(e) => c.unread = Some(e.to_string()),
                }
                cx.notify();
            },
        );
        let (api, chat) = (self.api.clone(), self.chat.clone());
        fetch(
            cx,
            move || api.graph(&chat, 0, 1),
            |c, r, cx| {
                if let Ok(g) = r {
                    c.has_remote = g.origin.is_some();
                    c.unsent = if c.has_remote { g.local.len() as i64 } else { 0 };
                    c.upstream = g.upstream;
                    c.last_fetch = g.last_fetch;
                    cx.notify();
                }
            },
        );
    }

    // Runs a git write, then reads the status again. `done` is what the page says once it went through. A refusal shows its
    // text, and so does a step after the write itself that was refused (`Ok(Some((step, text)))`).
    fn write(
        &mut self,
        what: &'static str,
        done: Option<Done>,
        work: impl FnOnce(&Api, &str) -> NetResult<Option<(&'static str, String)>> + Send + 'static,
        cx: &mut Context<Self>,
    ) {
        if self.busy.is_some() || self.chat.is_empty() {
            return;
        }
        let (api, chat) = (self.api.clone(), self.chat.clone());
        self.busy = Some(what);
        self.error = None;
        self.done = None;
        self.ask = None;
        cx.notify();
        fetch(
            cx,
            move || work(&api, &chat).map_err(|e| e.to_string()),
            move |c, r, cx| {
                c.busy = None;
                let error = match r {
                    Ok(after) => {
                        if what == "commit" {
                            c.count_commit();
                            c.committed = true;
                            c.amend = false;
                        }
                        after.map(|(step, e)| rules::unsent(step, &e))
                    }
                    Err(e) => Some(rules::refused(what, &e)),
                };
                c.done = done.filter(|_| error.is_none());
                c.refuse(error);
                cx.emit(Wrote);
                c.refresh(cx);
            },
        );
    }

    fn refuse(&mut self, error: Option<Refusal>) {
        self.error = error;
        self.error_scroll.scroll_to_bottom();
    }

    // Counts the commit just made until git's own counts are read, so that "not pushed" does not come a moment later.
    fn count_commit(&mut self) {
        let new = i64::from(!self.amend);
        match &mut self.status {
            Some(s) if self.upstream.is_some() => s.ahead += new,
            _ if self.has_remote => self.unsent += new,
            _ => {}
        }
    }

    fn post(&mut self, route: &'static str, paths: Vec<String>, cx: &mut Context<Self>) {
        if paths.is_empty() {
            return;
        }
        self.write(
            route,
            None,
            move |api, chat| api.git_post(chat, route, json!({ "paths": paths })).map(|()| None),
            cx,
        );
    }

    fn stage(&mut self, paths: Vec<String>, on: bool, cx: &mut Context<Self>) {
        self.post(if on { "stage" } else { "unstage" }, paths, cx);
    }

    // The commits Push would send.
    fn unpushed(&self) -> i64 {
        let Some(s) = &self.status else { return 0 };
        if self.upstream.is_some() || s.branch == "(detached)" {
            return s.ahead;
        }
        s.ahead.max(self.unsent)
    }

    fn pull(&mut self, cx: &mut Context<Self>) {
        let route = rules::pull_route(self.unpushed());
        self.write(
            "pull",
            Some(Done::Pulled),
            move |api, chat| api.git_post(chat, route, json!({})).map(|()| None),
            cx,
        );
    }

    fn push(&mut self, cx: &mut Context<Self>) {
        self.write(
            "push",
            Some(Done::Pushed(self.unpushed())),
            |api, chat| api.git_post(chat, "push", json!({})).map(|()| None),
            cx,
        );
    }

    // By key only when there is something to send, as the button shows.
    fn push_branch(&mut self, _: &PushBranch, _: &mut Window, cx: &mut Context<Self>) {
        if self.unpushed() > 0 {
            self.push(cx);
        }
    }

    fn fetch_remote(&mut self, cx: &mut Context<Self>) {
        self.write(
            "fetch",
            None,
            |api, chat| api.git_post(chat, "fetch", json!({})).map(|()| None),
            cx,
        );
    }

    fn ask_discard(&mut self, paths: Vec<String>, cx: &mut Context<Self>) {
        let files: Vec<GitFile> = self
            .files(false)
            .into_iter()
            .filter(|f| paths.contains(&f.path))
            .cloned()
            .collect();
        if files.is_empty() {
            return;
        }
        let (title, action) = rules::discard_ask(&files);
        self.ask = Some(Ask {
            title,
            action,
            run: AskRun::Discard(paths),
        });
        cx.notify();
    }

    fn confirm(&mut self, cx: &mut Context<Self>) {
        let Some(ask) = self.ask.take() else { return };
        match ask.run {
            AskRun::Discard(paths) => self.post("discard", paths, cx),
            AskRun::StageAllAndCommit => self.commit_now(true, cx),
        }
    }

    fn generate(&mut self, cx: &mut Context<Self>) {
        if self.busy.is_some() || self.chat.is_empty() || !self.has_changes() {
            return;
        }
        let (api, chat, amend) = (self.api.clone(), self.chat.clone(), self.amend);
        self.busy = Some("message");
        self.error = None;
        self.done = None;
        cx.notify();
        fetch(
            cx,
            move || api.commit_message(&chat, amend).map_err(|e| e.to_string()),
            |c, r, cx| {
                c.busy = None;
                match r {
                    Ok(m) => c.drafted = Some(m),
                    Err(e) => c.refuse(Some(rules::refused("message", &e))),
                }
                cx.notify();
            },
        );
    }

    fn has_changes(&self) -> bool {
        self.status.as_ref().is_some_and(|s| !s.files.is_empty())
    }

    fn text(&self, cx: &App) -> String {
        self.message.read(cx).value().to_string()
    }

    // With nothing staged, Commit asks to stage every change first.
    fn commit(&mut self, cx: &mut Context<Self>) {
        self.commit_then(None, cx);
    }

    fn commit_then(&mut self, publish: Option<bool>, cx: &mut Context<Self>) {
        self.publish = publish;
        if self.text(cx).trim().is_empty() || self.busy.is_some() {
            return;
        }
        let unstaged = self.files(false).len();
        if self.amend || !self.files(true).is_empty() {
            return self.commit_now(false, cx);
        }
        if unstaged == 0 {
            return;
        }
        self.ask = Some(Ask {
            title: format!(
                "Stage all {unstaged} {} and commit?",
                if unstaged == 1 { "change" } else { "changes" }
            ),
            action: "Stage All & Commit",
            run: AskRun::StageAllAndCommit,
        });
        cx.notify();
    }

    fn commit_now(&mut self, stage_all: bool, cx: &mut Context<Self>) {
        let (text, amend) = (self.text(cx), self.amend);
        let all: Vec<String> = self.files(false).iter().map(|f| f.path.clone()).collect();
        let (publish, upstream) = (self.publish.take(), self.upstream.is_some());
        self.publishes = publish.is_some();
        let done = if self.publishes {
            Done::CommittedAndPushed
        } else {
            Done::Committed
        };
        self.write(
            "commit",
            Some(done),
            move |api, chat| {
                if stage_all {
                    api.stage(chat, &all, true)?;
                }
                api.commit(chat, &text, amend)?;
                let step = |name: &'static str, route: &str| {
                    let sent = api.git_post(chat, route, json!({}));
                    sent.err().map(|e| (name, e.to_string()))
                };
                // The commit itself is not on the remote yet.
                let pulls = publish == Some(true) && upstream;
                let refused = pulls.then(|| step("pull", rules::pull_route(1))).flatten();
                Ok(refused.or_else(|| publish.and_then(|_| step("push", "push"))))
            },
            cx,
        );
    }

    fn files(&self, staged: bool) -> Vec<&GitFile> {
        self.status
            .iter()
            .flat_map(|s| &s.files)
            .filter(|f| f.staged == staged)
            .collect()
    }

    // The rows in screen order. A folded list is one row, its heading, which has no path.
    fn rows(&self) -> Vec<(bool, String)> {
        let list = |staged: bool| {
            let mut paths: Vec<String> = self.files(staged).iter().map(|f| f.path.clone()).collect();
            if !self.open[usize::from(!staged)] && !paths.is_empty() {
                paths = vec![String::new()];
            }
            paths.into_iter().map(move |p| (staged, p))
        };
        list(true).chain(list(false)).collect()
    }

    // Folds or opens a list; the row the keys act on stays in it.
    fn fold(&mut self, staged: bool, open: bool, cx: &mut Context<Self>) {
        self.open[usize::from(!staged)] = open;
        if self.selected.as_ref().is_some_and(|s| s.0 == staged) {
            self.selected = self.rows().into_iter().find(|r| r.0 == staged);
            self.reveal.ask();
        }
        cx.notify();
    }

    fn fold_list(&mut self, _: &FoldList, _: &mut Window, cx: &mut Context<Self>) {
        if let Some((staged, _)) = self.picked().filter(|r| !r.1.is_empty()) {
            self.fold(staged, false, cx);
        }
    }

    fn open_list(&mut self, _: &OpenList, _: &mut Window, cx: &mut Context<Self>) {
        if let Some((staged, _)) = self.picked().filter(|r| r.1.is_empty()) {
            self.fold(staged, true, cx);
        }
    }

    fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        let rows = self.rows();
        let at = self.selected.as_ref().and_then(|s| rows.iter().position(|r| r == s));
        let Some(next) = rules::step_to(rows.len(), at, by) else {
            return;
        };
        self.selected = Some(rows[next].clone());
        self.reveal.ask();
        cx.notify();
    }

    // The row the keys act on, while it is still in the list.
    fn picked(&self) -> Option<(bool, String)> {
        self.selected.clone().filter(|s| self.rows().contains(s))
    }

    fn show_diff(&mut self, _: &ShowDiff, _: &mut Window, cx: &mut Context<Self>) {
        match self.picked() {
            Some((staged, path)) if path.is_empty() => self.fold(staged, true, cx),
            Some((_, path)) => cx.emit(OpenDiff { path, stay: true }),
            None => {}
        }
    }

    // Stages or unstages the row and goes on to the next one of its list.
    fn stage_file(&mut self, _: &StageFile, _: &mut Window, cx: &mut Context<Self>) {
        let Some((staged, path)) = self.picked().filter(|r| self.busy.is_none() && !r.1.is_empty()) else {
            return;
        };
        let list = self.files(staged);
        let at = list.iter().position(|f| f.path == path).unwrap_or(0);
        let next = list.get(at + 1).or_else(|| list.get(at.checked_sub(1)?));
        self.selected = Some(next.map_or((!staged, path.clone()), |f| (staged, f.path.clone())));
        self.reveal.ask();
        self.stage(vec![path], !staged, cx);
    }

    fn discard_file(&mut self, _: &DiscardFile, _: &mut Window, cx: &mut Context<Self>) {
        if self.busy.is_some() {
            return;
        }
        if let Some((_, path)) = self.picked().filter(|(staged, path)| !staged && !path.is_empty()) {
            self.ask_discard(vec![path], cx);
        }
    }

    fn write_message(&mut self, _: &WriteMessage, window: &mut Window, cx: &mut Context<Self>) {
        // Without changes the box does not show.
        if self.message.focus_handle(cx).is_rendered(window) {
            self.message.update(cx, |m, cx| m.focus(window, cx));
        }
    }

    // Why the status could not be read.
    fn unread(&self) -> Option<String> {
        self.unread.as_ref().map(|e| format!("Could not read the changes: {e}"))
    }

    pub fn bridge_state(&self) -> serde_json::Value {
        let paths = |staged| self.files(staged).iter().map(|f| f.path.clone()).collect::<Vec<_>>();
        serde_json::json!({
            "branch": self.status.as_ref().map(|s| &s.branch),
            "staged": paths(true),
            "unstaged": paths(false),
            "selected": self.selected,
            "open": self.open,
            "error": self.error.as_ref().map(|e| e.line.clone()).or_else(|| self.unread()),
            "errorText": self.error.as_ref().and_then(|e| e.raw.as_deref()),
            "done": self.done.map(|d| rules::done_text(d, self.unpushed()).0),
            "busy": self.busy,
            "amend": self.amend,
            "ask": self.ask.as_ref().map(|a| &a.title),
            "unpushed": self.unpushed(),
            "lastFetch": self.last_fetch,
        })
    }
}
