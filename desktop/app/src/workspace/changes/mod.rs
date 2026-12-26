// Source Control: the chat folder's branch with Fetch, Pull and Push, the commit box, and the staged and unstaged
// files with stage, unstage and undo in the side pane, and the history graph with compare between refs in the
// main area. A file opens as an inline diff against HEAD, where the editor stages, unstages or reverts one block.
// With the keys on the list ↑ and ↓ move over the files, Enter shows the diff, F7 steps through it, Space stages
// and c goes to the message, where Escape returns to the list. ← folds the list the row is in and → opens it again. g has
// the message written, Delete undoes the file's changes, p pushes, u pulls and h shows the history.
// While git has stopped on conflicts a line with Abort (a) stands over the files in place of the commit box, and a file in
// conflict opens at its first marker. In a merge m keeps my side of it and t takes theirs. With none left ⌘Enter finishes.
// Otherwise a amends the last commit, and Escape gives that up. x removes the copy a pull left in the stash.
mod amend;
mod commit;
pub mod history;
mod lanes;
mod rules;
mod view;

#[cfg(test)]
#[path = "chat_tests.rs"]
mod chat_tests;

use std::collections::HashMap;

use gpui_kit::component::input::{InputEvent, TextareaState};
use gpui_kit::*;
use serde_json::json;

use super::editor::{NextChange, PreviousChange};
use super::files::{OpenFile, fetch};
use crate::net::{Api, Clash, GitFile, GitStatus, NetResult, Undone};
use crate::page_text::PageText;
use crate::theme::in_view::Reveal;
use amend::{Amending, LastCommit};
use rules::{Done, Marks, Next, Refusal, Stopped};

actions!(
    source_control,
    [
        NextFile,
        PrevFile,
        FoldList,
        OpenList,
        ShowDiff,
        StageFile,
        UndoFile,
        WriteMessage,
        GenerateMessage,
        CommitAndPush,
        PushBranch,
        PullBranch,
        KeepMine,
        TakeTheirs,
        AbortOrAmend,
        CancelAmend,
        FinishStopped,
        RemoveKept,
        ViewHistory
    ]
);

const CONTEXT: &str = "SourceControl";
// The message box and the questions are inside the pane, so their keys are left to them.
const LIST_ONLY: &str = "SourceControl && !Input && !Question";
const NO_QUESTION: &str = "SourceControl && !Question";

pub fn init(cx: &mut App) {
    history::init(cx);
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
        KeyBinding::new("h", ViewHistory, Some(LIST_ONLY)),
        KeyBinding::new("m", KeepMine, Some(LIST_ONLY)),
        KeyBinding::new("t", TakeTheirs, Some(LIST_ONLY)),
        KeyBinding::new("a", AbortOrAmend, Some(LIST_ONLY)),
        KeyBinding::new("x", RemoveKept, Some(LIST_ONLY)),
        KeyBinding::new("escape", CancelAmend, Some(LIST_ONLY)),
        KeyBinding::new("cmd-enter", FinishStopped, Some(LIST_ONLY)),
        KeyBinding::new("delete", UndoFile, Some(LIST_ONLY)),
        KeyBinding::new("backspace", UndoFile, Some(LIST_ONLY)),
        // Also from the message.
        KeyBinding::new("shift-cmd-enter", CommitAndPush, Some(NO_QUESTION)),
        KeyBinding::new("f7", NextChange, Some(LIST_ONLY)),
        KeyBinding::new("shift-f7", PreviousChange, Some(LIST_ONLY)),
    ]);
}

// What a write that went through left for the user.
enum After {
    // Nothing, and the page says this instead of what it would have.
    Done(Done),
    // A step after it was refused, with the server's text.
    Refused(&'static str, String),
    Clash(Clash),
    // The copy that can be brought back, and whether that is what was just done.
    Undone(Undone, bool),
    // These files changed after the undo that is to be brought back, so nothing was written.
    Changed(Vec<String>),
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
    Undo(Vec<String>),
    // Brings the last undo back over files that changed since.
    BringBack,
    StageAllAndCommit,
    // Takes one side of the file, over what was edited by hand.
    Take(String, &'static str),
    // Stages files with a conflict still in their text.
    StageMarked(Vec<String>),
    Abort,
    // Commits what is staged with the marks of a conflict in it.
    CommitMarked,
    // Drops the stash entry with this hash.
    RemoveKept(String),
}

#[derive(Clone)]
struct Ask {
    title: String,
    text: SharedString,
    action: &'static str,
    run: AskRun,
}

// Text the next render puts in the message box, and where the keys go with it.
struct Draft {
    text: String,
    keys: Keys,
}

#[derive(Clone, Copy, PartialEq)]
enum Keys {
    // They stay where they are.
    Stay,
    // To the end of the text, unless they went to another part of the window meanwhile.
    End,
    // To the end of the first line, so that a long message shows from its start.
    Title,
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
    // The merge, rebase, cherry-pick or revert git has stopped in.
    stopped: Option<Stopped>,
    // Git has just stopped, so the next status puts the keys on the first file in conflict.
    just_stopped: bool,
    // What the next write asks when it is refused for the user's sake.
    or_ask: Option<Ask>,
    // By chat, the stash entries that its pulls left after a clash, the newest last.
    kept: HashMap<String, Vec<String>>,
    // By chat, the files of the undo made last, for when it is tried again.
    undoing: HashMap<String, Vec<String>>,
    // By chat, the copy of the last undo until the next write, and whether it was brought back.
    undone: HashMap<String, (Undone, bool)>,
    // The running write: stage, commit, fetch, pull, push...
    busy: Option<&'static str>,
    // The commit whose message is in the box to be changed.
    amend: Option<Amending>,
    last: LastCommit,
    // Messages of an amend that was cancelled, by the commit's hash.
    edits: HashMap<String, String>,
    // ⌘Enter came while files were being staged: the commit follows, with what `publish` holds.
    queued: Option<Option<bool>>,
    // The message of the running commit, and the hash it amends.
    sending: Option<(String, Option<String>)>,
    // Staged Changes and Changes folds, and how many rows each shows.
    open: [bool; 2],
    ask: Option<Ask>,
    // The row the keys act on, also the one whose diff was opened last, as (staged, path).
    selected: Option<(bool, String)>,
    // A commit went through, so the next render takes the keys out of the message.
    committed: bool,
    // The message box's placeholder, which names the branch.
    placeholder: String,
    drafted: Option<Draft>,
    // By chat, the message that stood in the box when another chat was shown.
    texts: HashMap<String, String>,
    // By chat, why its write was refused while another chat was shown.
    refusals: HashMap<String, Refusal>,
    // After the commit: None, or push (false) or pull then push (true).
    publish: Option<bool>,
    // What `publish` held for the commit made last, for when it is made again after a refusal.
    sent_publish: Option<bool>,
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
            stopped: None,
            just_stopped: false,
            or_ask: None,
            kept: HashMap::new(),
            undoing: HashMap::new(),
            undone: HashMap::new(),
            busy: None,
            amend: None,
            last: LastCommit::default(),
            edits: HashMap::new(),
            queued: None,
            sending: None,
            open: [true; 2],
            ask: None,
            selected: None,
            committed: false,
            placeholder: String::new(),
            drafted: None,
            texts: HashMap::new(),
            refusals: HashMap::new(),
            publish: None,
            sent_publish: None,
            publishes: false,
            _sub: sub,
        }
    }

    pub fn set_chat(&mut self, chat: &str, cx: &mut Context<Self>) {
        self.end_amend(cx);
        let left = std::mem::replace(&mut self.chat, chat.to_owned());
        self.texts.insert(left, self.text(cx));
        self.drafted = Some(Draft {
            text: self.texts.remove(chat).unwrap_or_default(),
            keys: Keys::Stay,
        });
        self.queued = None;
        self.sent_publish = None;
        self.last = LastCommit::default();
        self.status = None;
        self.upstream = None;
        self.unsent = 0;
        self.has_remote = false;
        self.last_fetch = None;
        let refusal = self.refusals.remove(chat);
        self.refuse(refusal);
        self.done = None;
        self.unread = None;
        self.stopped = None;
        self.just_stopped = false;
        self.ask = None;
        self.refresh(cx);
    }

    pub fn refresh(&mut self, cx: &mut Context<Self>) {
        if self.chat.is_empty() {
            return;
        }
        let (api, chat) = (self.api.clone(), self.chat.clone());
        let asked = chat.clone();
        fetch(
            cx,
            move || api.git_status(&chat),
            move |c, r, cx| {
                if c.chat != asked {
                    return;
                }
                match r {
                    Ok(s) => {
                        c.status = Some(s);
                        c.unread = None;
                        c.follow_conflicts();
                    }
                    Err(e) => c.unread = Some(e.to_string()),
                }
                cx.notify();
            },
        );
        let (api, chat) = (self.api.clone(), self.chat.clone());
        let (asked, known) = (chat.clone(), self.last.known());
        fetch(
            cx,
            move || {
                let g = api.graph(&chat, 0, 1).ok()?;
                let parents = amend::parents(&api, &chat, &g, known);
                Some((g, parents))
            },
            move |c, r, cx| {
                if c.chat != asked {
                    return;
                }
                c.last = r
                    .as_ref()
                    .map(|(g, parents)| LastCommit::new(g, *parents))
                    .unwrap_or_default();
                if let Some((g, _)) = r {
                    c.has_remote = g.origin.is_some();
                    c.unsent = if c.has_remote { g.local.len() as i64 } else { 0 };
                    c.upstream = g.upstream;
                    c.last_fetch = g.last_fetch;
                    c.stopped = g.operation.as_deref().and_then(rules::stopped);
                    cx.notify();
                }
            },
        );
    }

    // Runs a git write, then reads the status again. `done` is what the page says once it went through. A refusal shows its
    // text, and so does what is left after a write that went through. All of that belongs to the chat it was started in.
    fn write(
        &mut self,
        what: &'static str,
        mut done: Option<Done>,
        work: impl FnOnce(&Api, &str) -> NetResult<Option<After>> + Send + 'static,
        cx: &mut Context<Self>,
    ) {
        let or_ask = self.or_ask.take();
        if self.busy.is_some() || self.chat.is_empty() {
            return;
        }
        let (api, chat) = (self.api.clone(), self.chat.clone());
        let asked = chat.clone();
        self.busy = Some(what);
        self.error = None;
        self.done = None;
        self.ask = None;
        if !matches!(what, "bring back" | "fetch") {
            self.undone.remove(&chat);
        }
        cx.notify();
        fetch(
            cx,
            move || work(&api, &chat).map_err(|e| e.to_string()),
            move |c, r, cx| {
                c.busy = None;
                // The one asked about is the last, as no other write ran meanwhile.
                let gone = r.as_ref().map_or_else(|e| rules::is_gone(e), |_| true);
                if what == "remove" && gone {
                    c.kept.entry(asked.clone()).or_default().pop();
                }
                if let Ok(Some(After::Clash(Clash { kept: Some(hash), .. }))) = &r {
                    c.kept.entry(asked.clone()).or_default().push(hash.clone());
                }
                if let Ok(Some(After::Undone(copy, back))) = &r {
                    c.undone.insert(asked.clone(), (copy.clone(), *back));
                }
                if c.chat != asked {
                    return c.end_elsewhere(what, asked, r, or_ask.is_some(), cx);
                }
                let error = match r {
                    Ok(after) => {
                        if what == "commit" {
                            c.count_commit();
                            c.committed = true;
                            c.clear_sent(&asked, cx);
                            c.last = LastCommit::default();
                        }
                        if what == "continue" || what == "abort" {
                            c.stopped = None;
                        }
                        c.just_stopped = match &after {
                            Some(After::Clash(_)) => true,
                            Some(After::Refused(_, e)) => rules::hit_conflicts(e),
                            Some(After::Done(_) | After::Undone(..) | After::Changed(_)) | None => false,
                        };
                        match after {
                            Some(After::Done(said)) => {
                                done = Some(said);
                                None
                            }
                            Some(After::Clash(clash)) => Some(rules::clashed(what, &clash)),
                            Some(After::Refused(step, e)) => Some(rules::unsent(step, &e)),
                            Some(After::Changed(files)) => {
                                let (title, text) = rules::changed_ask(&files);
                                c.ask = Some(Ask {
                                    title,
                                    text: text.into(),
                                    action: "Replace",
                                    run: AskRun::BringBack,
                                });
                                None
                            }
                            Some(After::Undone(..)) | None => None,
                        }
                    }
                    Err(e) if or_ask.is_some() && rules::needs_yes(&e) => {
                        c.ask = or_ask;
                        None
                    }
                    Err(e) if rules::hit_conflicts(&e) => {
                        c.just_stopped = true;
                        c.busy = None;
                        c.done = matches!(done, Some(Done::PulledKeeping(_))).then_some(Done::SetAside);
                        cx.emit(Wrote);
                        return c.refresh(cx);
                    }
                    Err(e) => Some(rules::refused(what, &e)),
                };
                if c.queued.is_some() && error.is_none() && c.ask.is_none() {
                    cx.emit(Wrote);
                    return c.commit_queued(what, cx);
                }
                let error = match c.queued.take() {
                    Some(_) => error.map(rules::uncommitted),
                    None => error,
                };
                c.done = done.filter(|_| error.is_none() && c.ask.is_none());
                c.refuse(error);
                cx.emit(Wrote);
                c.refresh(cx);
            },
        );
    }

    // The answer to a write of a chat that is no longer shown. A question it would ask is dropped.
    fn end_elsewhere(
        &mut self,
        what: &'static str,
        chat: String,
        r: Result<Option<After>, String>,
        asks: bool,
        cx: &mut Context<Self>,
    ) {
        if what == "commit" && r.is_ok() {
            self.clear_sent(&chat, cx);
        }
        let refusal = match r {
            Ok(Some(After::Clash(clash))) => Some(rules::clashed(what, &clash)),
            Ok(Some(After::Refused(step, e))) => Some(rules::unsent(step, &e)),
            Ok(_) => None,
            // Its files say so once they are read.
            Err(e) if rules::hit_conflicts(&e) => None,
            Err(e) if asks && rules::needs_yes(&e) => None,
            Err(e) => Some(rules::refused(what, &e)),
        };
        if let Some(refusal) = refusal {
            self.refusals.insert(chat, refusal);
        }
        cx.emit(Wrote);
        // ⌘Enter in the chat that is shown waited for it.
        if self.queued.is_some() {
            return self.commit_queued(what, cx);
        }
        self.refresh(cx);
    }

    fn refuse(&mut self, error: Option<Refusal>) {
        self.error = error;
        self.error_scroll.scroll_to_bottom();
    }

    // Counts the commit just made until git's own counts are read, so that "not pushed" does not come a moment later.
    fn count_commit(&mut self) {
        let new = i64::from(!matches!(self.sending, Some((_, Some(_)))));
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

    // Staging a file in conflict tells git it is solved, so one with a marker left is asked about.
    fn stage(&mut self, paths: Vec<String>, on: bool, cx: &mut Context<Self>) {
        let torn: Vec<String> = self.conflicts().filter(|p| paths.contains(p)).cloned().collect();
        if !on || torn.is_empty() {
            return self.post(if on { "stage" } else { "unstage" }, paths, cx);
        }
        self.or_ask = Some(Ask {
            title: match torn.as_slice() {
                [one] => format!("Stage {one} with a conflict in it?"),
                _ => "Stage files with a conflict in them?".to_owned(),
            },
            text: "The lines git put in, such as <<<<<<<, are still there.".into(),
            action: "Stage Anyway",
            run: AskRun::StageMarked(paths.clone()),
        });
        self.write(
            "stage",
            None,
            move |api, chat| {
                // One that is gone from disk has no marker.
                let marked = |p: &String| api.read_file(chat, p).is_ok_and(|f| rules::has_marker(&f.content));
                if torn.iter().any(marked) {
                    return Err(rules::MARKED.into());
                }
                api.stage(chat, &paths, true).map(|()| None)
            },
            cx,
        );
    }

    fn conflicts(&self) -> impl Iterator<Item = &String> {
        self.status
            .iter()
            .flat_map(|s| &s.files)
            .filter(|f| f.conflict)
            .map(|f| &f.path)
    }

    // The files in conflict, also outside the chat's folder.
    fn left(&self) -> usize {
        self.status.as_ref().map_or(0, rules::files_left)
    }

    // The files staged outside the chat's folder.
    fn staged_outside(&self) -> &[String] {
        self.status.as_ref().map_or(&[], |s| &s.outside.staged)
    }

    fn also_commits(&self) -> Option<String> {
        rules::also_commits(self.staged_outside(), self.stopped.is_some())
    }

    fn is_torn(&self, path: &str) -> bool {
        self.conflicts().any(|p| p == path)
    }

    // What git stopped in, once the files that belong to it are read.
    fn halted(&self) -> Option<Stopped> {
        self.stopped.filter(|_| !self.just_stopped)
    }

    // Puts the keys on a file in conflict when git has just stopped, or when the row they were on is solved.
    fn follow_conflicts(&mut self) {
        let stops = std::mem::take(&mut self.just_stopped);
        if stops {
            self.open[1] = true;
        }
        if stops || (self.stopped.is_some() && self.selected.is_some() && self.picked().is_none()) {
            let next = self.conflicts().next().map(|p| (false, p.clone()));
            self.selected = next.or_else(|| self.rows().into_iter().next());
            self.reveal.ask();
        }
    }

    // Opens the file where its first conflict is, to be edited.
    fn open_torn(&mut self, path: String, cx: &mut Context<Self>) {
        let (api, chat, p) = (self.api.clone(), self.chat.clone(), path.clone());
        fetch(
            cx,
            move || api.read_file(&chat, &p).ok(),
            move |_, file, cx| {
                let line = file.and_then(|f| rules::first_marker(&f.content));
                cx.emit(OpenFile { path, line });
            },
        );
    }

    // Takes one side of a file in a stopped merge. The server refuses it over edits made by hand until `force`.
    fn take(&mut self, path: String, side: &'static str, force: bool, cx: &mut Context<Self>) {
        if !self.halted().is_some_and(|s| s.sides) || !self.is_torn(&path) {
            return;
        }
        let (word, action) = if side == "ours" {
            ("Keep my", "Keep mine")
        } else {
            ("Take their", "Take theirs")
        };
        self.or_ask = (!force).then(|| Ask {
            title: format!("{word} side of {path}?"),
            text: "You have edited this file since the merge stopped. Those edits are lost.".into(),
            action,
            run: AskRun::Take(path.clone(), side),
        });
        self.write(
            "resolve",
            None,
            move |api, chat| api.resolve_file(chat, &path, side, force).map(|()| None),
            cx,
        );
    }

    fn take_picked(&mut self, side: &'static str, cx: &mut Context<Self>) {
        if let Some((false, path)) = self.picked() {
            self.take(path, side, false, cx);
        }
    }

    fn ask_abort(&mut self, cx: &mut Context<Self>) {
        let Some(s) = self.halted().filter(|_| self.busy.is_none()) else {
            return;
        };
        self.ask = Some(Ask {
            title: format!("Abort the {}?", s.name.to_lowercase()),
            text: "The files go back to how they were before it. What you did to solve the conflicts is lost.".into(),
            action: s.abort,
            run: AskRun::Abort,
        });
        cx.notify();
    }

    // Goes to the line the server refused a commit for.
    fn open_marked(&mut self, m: Marks, cx: &mut Context<Self>) {
        cx.emit(OpenFile {
            path: m.file,
            line: Some(m.line),
        });
    }

    fn ask_marked(&mut self, cx: &mut Context<Self>) {
        if self.busy.is_some() {
            return;
        }
        self.ask = Some(Ask {
            title: "Commit with the marks of a conflict?".to_owned(),
            text: "Do this only when the text just looks like such marks, as in a manual.".into(),
            action: "Commit Anyway",
            run: AskRun::CommitMarked,
        });
        cx.notify();
    }

    // Ends the stopped operation: `abort` takes it back, `continue` goes on with it once no conflict is left. `force` is
    // the yes to a text with the marks of a conflict in it.
    fn end(&mut self, how: &'static str, force: bool, cx: &mut Context<Self>) {
        let Some(s) = self.halted() else { return };
        let goes_on = how == "continue";
        if goes_on && self.left() > 0 {
            return;
        }
        let done = if goes_on { Done::Continued } else { Done::Aborted };
        let route = format!("{}-{how}", s.op);
        self.write(
            how,
            Some(done(s.name)),
            move |api, chat| {
                Ok(api
                    .git_post_back(chat, &route, json!({ "force": force }))?
                    .map(After::Clash))
            },
            cx,
        );
    }

    // The stash entry that a clash left, once no file is in conflict any more.
    fn left_over(&self) -> Option<&String> {
        // Before the status is read, no conflict is known.
        let read = self.status.is_some() && !self.just_stopped;
        let solved = read && self.stopped.is_none() && self.left() == 0;
        self.kept.get(&self.chat)?.last().filter(|_| solved)
    }

    fn ask_remove_kept(&mut self, cx: &mut Context<Self>) {
        let Some(hash) = self.left_over().filter(|_| self.busy.is_none()).cloned() else {
            return;
        };
        self.ask = Some(Ask {
            title: "Remove the kept copy?".to_owned(),
            text: "It has your changes as they were before the pull. This cannot be undone.".into(),
            action: "Remove Copy",
            run: AskRun::RemoveKept(hash),
        });
        cx.notify();
    }

    // The commits Push would send.
    fn unpushed(&self) -> i64 {
        let Some(s) = &self.status else { return 0 };
        if self.upstream.is_some() || s.branch == "(detached)" {
            return s.ahead;
        }
        s.ahead.max(self.unsent)
    }

    // A second pull, while the line says that changes are in the way, sets them aside and puts them back.
    fn pull(&mut self, cx: &mut Context<Self>) {
        if self.stopped.is_some() {
            return;
        }
        let keeps = self.error.as_ref().is_some_and(|e| e.next == Some(Next::PullKeeping));
        let done = if keeps { Done::PulledKeeping } else { Done::Pulled };
        let body = if keeps { json!({ "autostash": true }) } else { json!({}) };
        let route = rules::pull_route(self.unpushed());
        self.write(
            "pull",
            Some(done(None)),
            move |api, chat| {
                let (clash, count) = api.pull(chat, route, body)?;
                Ok(Some(clash.map_or_else(|| After::Done(done(count)), After::Clash)))
            },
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
        if self.unpushed() > 0 && self.stopped.is_none() {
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

    // Git goes back on nothing in a file with a conflict.
    fn can_undo(&self) -> Vec<&GitFile> {
        self.files(false).into_iter().filter(|f| !f.conflict).collect()
    }

    fn ask_undo_all(&mut self, cx: &mut Context<Self>) {
        let files = self.can_undo();
        if files.is_empty() || self.busy.is_some() {
            return;
        }
        let (title, text) = rules::undo_all_ask(files.len(), files.iter().any(|f| f.status == "?"));
        self.ask = Some(Ask {
            title,
            text: text.into(),
            action: "Undo All",
            run: AskRun::Undo(files.iter().map(|f| f.path.clone()).collect()),
        });
        cx.notify();
    }

    fn undo(&mut self, mut paths: Vec<String>, cx: &mut Context<Self>) {
        let can: Vec<&String> = self.can_undo().into_iter().map(|f| &f.path).collect();
        paths.retain(|p| can.contains(&p));
        if paths.is_empty() || self.busy.is_some() {
            return;
        }
        self.undoing.insert(self.chat.clone(), paths.clone());
        self.write(
            "undo",
            None,
            move |api, chat| {
                let said = api.undo_changes(chat, &paths)?;
                Ok(said.undone.map(|copy| After::Undone(copy, false)))
            },
            cx,
        );
    }

    // `force` is the yes to replacing the text of files that changed since.
    fn bring_back(&mut self, force: bool, cx: &mut Context<Self>) {
        let Some((copy, back)) = self.undone.get(&self.chat).cloned() else {
            return;
        };
        self.write(
            "bring back",
            None,
            move |api, chat| {
                let said = api.bring_back(chat, &copy.id, force)?;
                if !said.changed.is_empty() {
                    return Ok(Some(After::Changed(said.changed)));
                }
                Ok(said.undone.map(|copy| After::Undone(copy, !back)))
            },
            cx,
        );
    }

    fn confirm(&mut self, cx: &mut Context<Self>) {
        let Some(ask) = self.ask.take() else { return };
        match ask.run {
            AskRun::Undo(paths) => self.undo(paths, cx),
            AskRun::BringBack => self.bring_back(true, cx),
            AskRun::StageAllAndCommit => self.commit_now(true, false, cx),
            AskRun::Take(path, side) => self.take(path, side, true, cx),
            AskRun::StageMarked(paths) => self.post("stage", paths, cx),
            AskRun::Abort => self.end("abort", false, cx),
            AskRun::CommitMarked if self.stopped.is_some() => self.end("continue", true, cx),
            AskRun::CommitMarked => {
                self.publish = self.sent_publish;
                self.commit_now(false, true, cx);
            }
            AskRun::RemoveKept(hash) => self.write(
                "remove",
                Some(Done::Removed),
                move |api, chat| api.drop_stash(chat, &hash).map(|()| None),
                cx,
            ),
        }
    }

    fn generate(&mut self, cx: &mut Context<Self>) {
        if self.busy.is_some() || self.chat.is_empty() || !self.has_changes() || self.stopped.is_some() {
            return;
        }
        let (api, chat) = (self.api.clone(), self.chat.clone());
        let (asked, amends) = (chat.clone(), self.amends());
        let amend = amends.is_some();
        self.busy = Some("message");
        self.error = None;
        self.done = None;
        cx.notify();
        fetch(
            cx,
            move || api.commit_message(&chat, amend).map_err(|e| e.to_string()),
            move |c, r, cx| {
                c.busy = None;
                match r {
                    // Written for a box that is gone.
                    _ if c.chat != asked || c.amends() != amends => {}
                    Ok(text) => c.drafted = Some(Draft { text, keys: Keys::End }),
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
        match &self.drafted {
            Some(d) => d.text.clone(),
            None => self.message.read(cx).value().to_string(),
        }
    }

    // The hash of the commit that is being amended.
    fn amends(&self) -> Option<String> {
        self.amend.as_ref().map(|a| a.hash.clone())
    }

    // With nothing staged, Commit asks to stage every change first.
    fn commit(&mut self, cx: &mut Context<Self>) {
        self.commit_then(None, cx);
    }

    fn commit_then(&mut self, publish: Option<bool>, cx: &mut Context<Self>) {
        if self.text(cx).trim().is_empty() || self.stopped.is_some() {
            return;
        }
        if matches!(self.busy, Some("stage" | "unstage")) {
            self.queued = Some(publish);
            return cx.notify();
        }
        if self.busy.is_some() {
            return;
        }
        self.publish = publish;
        let unstaged = self.files(false).len();
        if self.amend.is_some() || !self.files(true).is_empty() {
            return self.commit_now(false, false, cx);
        }
        if unstaged == 0 {
            return;
        }
        let text: SharedString = match self.also_commits() {
            None => "Nothing is staged yet, so every change goes into the commit.".into(),
            Some(also) => {
                format!("Nothing in this folder is staged yet, so every change in it goes into the commit. {also}.")
                    .into()
            }
        };
        self.ask = Some(Ask {
            title: format!(
                "Stage all {unstaged} {} and commit?",
                if unstaged == 1 { "change" } else { "changes" }
            ),
            text,
            action: "Stage All & Commit",
            run: AskRun::StageAllAndCommit,
        });
        cx.notify();
    }

    // The commit that waited for the files to be staged. It reads the lists first, as they say what goes into it.
    fn commit_queued(&mut self, what: &'static str, cx: &mut Context<Self>) {
        self.busy = Some(what);
        cx.notify();
        let (api, chat) = (self.api.clone(), self.chat.clone());
        let asked = chat.clone();
        fetch(
            cx,
            move || api.git_status(&chat).map_err(|e| e.to_string()),
            move |c, r, cx| {
                c.busy = None;
                cx.notify();
                // Queued in the chat that is shown by now, whose files are not read yet.
                if c.chat != asked && c.queued.is_some() {
                    return c.commit_queued(what, cx);
                }
                // None after a switch to another chat or a cancelled amend.
                match (c.queued.take(), r) {
                    (Some(publish), Ok(s)) => {
                        c.status = Some(s);
                        c.commit_then(publish, cx);
                    }
                    (Some(_), Err(e)) => c.refuse(Some(rules::refused("commit", &e))),
                    (None, _) => {}
                }
                c.refresh(cx);
            },
        );
    }

    // `force` is the yes to a text with the marks of a conflict in it.
    fn commit_now(&mut self, stage_all: bool, force: bool, cx: &mut Context<Self>) {
        if self.busy.is_some() {
            return;
        }
        let (text, amend) = (self.text(cx), self.amends());
        let sending = (text.clone(), amend.clone());
        let all: Vec<String> = self.files(false).iter().map(|f| f.path.clone()).collect();
        let (publish, upstream) = (self.publish.take(), self.upstream.is_some());
        self.sent_publish = publish;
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
                if let Some(hash) = &amend {
                    amend::still_last(api, chat, hash)?;
                }
                api.commit(chat, &text, amend.is_some(), force)?;
                let step = |name: &'static str, route: &str| {
                    let sent = api.git_post(chat, route, json!({}));
                    sent.err().map(|e| After::Refused(name, e.to_string()))
                };
                // The commit itself is not on the remote yet.
                let pulls = publish == Some(true) && upstream;
                let refused = pulls.then(|| step("pull", rules::pull_route(1))).flatten();
                Ok(refused.or_else(|| publish.and_then(|_| step("push", "push"))))
            },
            cx,
        );
        self.sending = Some(sending);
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
            Some((_, path)) if self.is_torn(&path) => self.open_torn(path, cx),
            Some((_, path)) => cx.emit(OpenDiff { path, stay: true }),
            None => {}
        }
    }

    // Stages or unstages the row and goes on to the next one of its list.
    fn stage_file(&mut self, _: &StageFile, _: &mut Window, cx: &mut Context<Self>) {
        let Some((staged, path)) = self.picked().filter(|r| self.busy.is_none() && !r.1.is_empty()) else {
            return;
        };
        // The keys stay on it while a question may come.
        if self.is_torn(&path) {
            return self.stage(vec![path], true, cx);
        }
        let list = self.files(staged);
        let at = list.iter().position(|f| f.path == path).unwrap_or(0);
        let next = list.get(at + 1).or_else(|| list.get(at.checked_sub(1)?));
        self.selected = Some(next.map_or((!staged, path.clone()), |f| (staged, f.path.clone())));
        self.reveal.ask();
        self.stage(vec![path], !staged, cx);
    }

    fn undo_file(&mut self, _: &UndoFile, _: &mut Window, cx: &mut Context<Self>) {
        if self.busy.is_some() {
            return;
        }
        if let Some((_, path)) = self.picked().filter(|(staged, path)| !staged && !path.is_empty()) {
            self.undo(vec![path], cx);
        }
    }

    fn write_message(&mut self, _: &WriteMessage, window: &mut Window, cx: &mut Context<Self>) {
        // Without changes the box does not show.
        if self.message.focus_handle(cx).is_rendered(window) {
            self.message.update(cx, |m, cx| m.focus(window, cx));
        }
    }

    fn abort_or_amend(&mut self, _: &AbortOrAmend, window: &mut Window, cx: &mut Context<Self>) {
        if self.stopped.is_some() {
            self.ask_abort(cx);
        } else if self.amend.is_some() {
            self.write_message(&WriteMessage, window, cx);
        } else {
            self.start_amend(cx);
        }
    }

    // Escape on the list, which means nothing here without an amend.
    fn escape(&mut self, _: &CancelAmend, window: &mut Window, cx: &mut Context<Self>) {
        if self.amend.is_some() {
            self.cancel_amend(window, cx);
        } else {
            cx.propagate();
        }
    }

    // Why the status could not be read.
    fn unread(&self) -> Option<String> {
        self.unread.as_ref().map(|e| format!("Could not read the changes: {e}"))
    }

    #[cfg(test)]
    pub fn message_box(&self) -> Entity<TextareaState> {
        self.message.clone()
    }

    // What a chat reads of it.
    pub fn page_text(&self, cx: &App) -> String {
        let paths = |staged| self.files(staged).iter().map(|f| f.path.clone()).collect::<Vec<_>>();
        let selected = self.selected.as_ref().map_or("", |(_, path)| path);
        PageText::new("Source control")
            .fact("Branch", self.status.as_ref().map_or("", |s| &s.branch))
            .fact("Selected file", selected)
            .fact("Commit message", self.text(cx))
            .list("Staged", paths(true))
            .list("Changes", paths(false))
            .text
    }

    pub fn bridge_state(&self, cx: &App) -> serde_json::Value {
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
            "amend": self.amend.as_ref().map(|a| &a.title),
            "noAmend": self.last.blocked,
            "message": self.text(cx),
            "queued": self.queued.is_some(),
            "stopped": self.halted().map(|s| rules::stopped_text(s, self.left())),
            "kept": self.left_over(),
            "alsoCommits": self.also_commits(),
            "ask": self.ask.as_ref().map(|a| &a.title),
            "unpushed": self.unpushed(),
            "lastFetch": self.last_fetch,
        })
    }
}
