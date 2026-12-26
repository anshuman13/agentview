// Replace in one file or, after one question, in all: file by file with Stop, and an Undo that stays until the chat's next
// replace. A file that changed since its places were counted, or that has unsaved text, is left alone and named.
use std::collections::VecDeque;
use std::sync::Arc;

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::{
    CHANGED, NOT_FOUND, NOT_SAVED, OpenFile, SearchInput, Written, fetch, files_text, places_text, replace_lines,
    replaced, search_regex, stopped,
};
use super::{FilesChanged, Search};
use crate::format::{clip, grouped};
use crate::net::{Api, NetResult, Places, Saved, SearchQuery};
use crate::theme::dialog::{Dialog, dialog};
use crate::theme::{Colors, kit, tokens};

// What is replaced, as its places were counted, and the new text.
struct Words {
    q: SearchQuery,
    by: String,
}

// The files still to do.
pub(super) struct Job {
    words: Arc<Words>,
    files: VecDeque<Places>,
}

// What the last replace or its Undo did.
#[derive(Default)]
pub(super) struct Outcome {
    pub(super) text: String,
    // Those Undo puts back; none left, no Undo.
    pub(super) wrote: Vec<Written>,
    // Each file left alone, and why.
    pub(super) left: Vec<(String, String)>,
    places: usize,
    files: usize,
    // How many files were gone through, and those after Stop.
    seen: usize,
    pub(super) rest: Option<Job>,
    undone: bool,
}

pub(super) struct Running {
    pub(super) done: usize,
    total: usize,
    pub(super) stop: bool,
    undo: bool,
}

// One chat's replace: it runs on while another chat is shown.
#[derive(Default)]
pub(super) struct Work {
    pub(super) running: Option<Running>,
    pub(super) outcome: Option<Outcome>,
}

impl Words {
    fn regex(&self) -> Result<regex::Regex, String> {
        search_regex(&SearchInput {
            q: &self.q.q,
            case: self.q.case,
            word: self.q.word,
            regex: self.q.regex,
        })
    }
}

impl Job {
    pub(super) fn question(&self) -> (String, String, &'static str) {
        let (q, by) = (clip(&self.words.q.q, 60), clip(&self.words.by, 60));
        let n: usize = self.files.iter().map(|f| f.places).sum();
        let files = files_text(self.files.len());
        let one = n == 1;
        let places = places_text(n);
        let rest = "Files you have not saved are left out and named. You can undo it until the next replace.";
        if by.is_empty() {
            let is = if one { "is" } else { "are" };
            let title = format!("Remove “{q}” from {files}?");
            (title, format!("{places} {is} removed. {rest}"), "Remove all")
        } else {
            let change = if one { "changes" } else { "change" };
            let title = format!("Replace “{q}” in {files}?");
            (title, format!("{places} {change} to “{by}”. {rest}"), "Replace all")
        }
    }
}

// Writes one file, or says why not. None when the new text is the old one.
fn replace_file(api: &Api, chat: &str, f: Places, re: &regex::Regex, words: &Words) -> NetResult<Option<Written>> {
    let held = api.read_file(chat, &f.path)?;
    if held.mtime != Some(f.mtime) {
        return Err(CHANGED.into());
    }
    let (after, places) = replace_lines(&held.content, re, &words.by, words.q.regex, &f.lines);
    if places != f.places {
        return Err(NOT_FOUND.into());
    }
    if after == held.content {
        return Ok(None);
    }
    match api.write_file(chat, &f.path, &after, held.mtime)? {
        Saved::Done(_) => Ok(Some(Written {
            path: f.path,
            before: held.content,
            after,
        })),
        Saved::Conflict => Err(CHANGED.into()),
    }
}

// False when the file changed since the replace.
fn put_back(api: &Api, chat: &str, w: &Written) -> NetResult<bool> {
    let held = api.read_file(chat, &w.path)?;
    if held.content == w.before {
        return Ok(true);
    }
    if held.content != w.after {
        return Ok(false);
    }
    Ok(api.write_file(chat, &w.path, &w.before, held.mtime)? != Saved::Conflict)
}

impl Search {
    pub(super) fn work(&self) -> Option<&Work> {
        self.works.get(&self.chat)
    }

    pub(super) fn writing(&self) -> bool {
        self.work().is_some_and(|w| w.running.is_some())
    }

    // Counts every place of the shown search, which the list may show only the first of.
    pub(super) fn count(&mut self, cx: &mut Context<Self>) {
        if !self.show_replace || self.places.is_some() || self.searching || self.hits.is_empty() {
            return;
        }
        let (api, chat, query, run) = (self.api.clone(), self.chat.clone(), self.shown.clone(), self.run);
        fetch(
            cx,
            move || api.search_places(&chat, &query),
            move |s, r, cx| {
                if s.run != run {
                    return;
                }
                match r {
                    Ok(r) => {
                        s.note = r.error;
                        s.places = Some(r.files);
                    }
                    Err(e) => s.failed = Some(format!("Could not count the places: {e}")),
                }
                cx.notify();
            },
        );
    }

    // The places are those of the words in the field, and no file is being written.
    pub(super) fn can_replace(&self) -> bool {
        let waits = self.pending.is_some() || self.searching || self.writing();
        !waits && self.failed.is_none() && self.places.as_ref().is_some_and(|p| !p.is_empty())
    }

    // The replace of the shown search, in `only` or in every file.
    fn job(&mut self, only: Option<&str>, cx: &mut Context<Self>) -> Option<Job> {
        if !self.can_replace() {
            return None;
        }
        let files = self.places.iter().flatten();
        let job = Job {
            words: Arc::new(Words {
                q: self.shown.clone(),
                by: self.replace.read(cx).value().to_string(),
            }),
            files: files.filter(|f| only.is_none_or(|p| p == f.path)).cloned().collect(),
        };
        if let Err(e) = job.words.regex() {
            self.note = Some(e);
            cx.notify();
            return None;
        }
        (!job.files.is_empty()).then_some(job)
    }

    pub(super) fn ask_all(&mut self, cx: &mut Context<Self>) {
        self.asks = self.job(None, cx);
        cx.notify();
    }

    pub(super) fn answer(&mut self, yes: bool, cx: &mut Context<Self>) {
        if let Some(job) = self.asks.take().filter(|_| yes && !self.writing()) {
            self.run_job(job, Outcome::default(), cx);
        }
        cx.notify();
    }

    pub(super) fn replace_in(&mut self, path: &str, cx: &mut Context<Self>) {
        if let Some(job) = self.job(Some(path), cx) {
            self.run_job(job, Outcome::default(), cx);
        }
    }

    pub(super) fn stop(&mut self, cx: &mut Context<Self>) {
        if let Some(r) = self.works.get_mut(&self.chat).and_then(|w| w.running.as_mut()) {
            r.stop = true;
        }
        cx.notify();
    }

    // Does the files Stop left, on top of those already done.
    pub(super) fn go_on(&mut self, cx: &mut Context<Self>) {
        if self.writing() {
            return;
        }
        let outcome = self.works.get_mut(&self.chat).and_then(|w| w.outcome.as_mut());
        if let Some(mut so_far) = outcome.filter(|o| o.rest.is_some()).map(std::mem::take)
            && let Some(job) = so_far.rest.take()
        {
            self.run_job(job, so_far, cx);
        }
    }

    fn start(&mut self, done: usize, total: usize, undo: bool, cx: &mut Context<Self>) {
        let running = Some(Running {
            done,
            total,
            stop: false,
            undo,
        });
        self.works.insert(self.chat.clone(), Work { running, outcome: None });
        cx.notify();
    }

    // Before each file: None after Stop, else whether the file has unsaved text.
    fn next(&mut self, chat: &str, path: &str, done: usize, cx: &mut Context<Self>) -> Option<bool> {
        let running = self.works.get_mut(chat)?.running.as_mut()?;
        running.done = done;
        let stop = running.stop;
        cx.notify();
        (!stop).then(|| (self.unsaved)(chat, path, cx))
    }

    fn finish(&mut self, chat: String, outcome: Outcome, cx: &mut Context<Self>) {
        let shown = self.chat == chat;
        let outcome = Some(outcome);
        self.works.insert(chat, Work { running: None, outcome });
        if shown {
            cx.emit(FilesChanged);
            self.search(cx);
        }
    }

    fn run_job(&mut self, mut job: Job, mut out: Outcome, cx: &mut Context<Self>) {
        let Ok(re) = job.words.regex() else { return };
        self.start(out.seen, out.seen + job.files.len(), false, cx);
        let (api, chat) = (self.api.clone(), self.chat.clone());
        cx.spawn(async move |this, cx| {
            while let Some(f) = job.files.front().cloned() {
                let Ok(next) = this.update(cx, |s, cx| s.next(&chat, &f.path, out.seen, cx)) else {
                    return;
                };
                let Some(unsaved) = next else { break };
                job.files.pop_front();
                out.seen += 1;
                if unsaved {
                    out.left.push((f.path, NOT_SAVED.into()));
                    continue;
                }
                let (path, places) = (f.path.clone(), f.places);
                let (api, chat, re, words) = (api.clone(), chat.clone(), re.clone(), job.words.clone());
                let work =
                    cx.background_spawn(
                        async move { replace_file(&api, &chat, f, &re, &words).map_err(|e| e.to_string()) },
                    );
                match work.await {
                    Ok(w) => {
                        out.places += places;
                        out.files += 1;
                        out.wrote.extend(w);
                    }
                    Err(why) => out.left.push((path, why)),
                }
            }
            out.text = if job.files.is_empty() {
                replaced(out.places, out.files, job.words.by.is_empty())
            } else {
                stopped(out.seen)
            };
            out.rest = (!job.files.is_empty()).then_some(job);
            let _ = this.update(cx, |s, cx| s.finish(chat, out, cx));
        })
        .detach();
    }

    // Puts back each file the last replace wrote and nobody changed since.
    pub fn undo(&mut self, cx: &mut Context<Self>) {
        if self.writing() {
            return;
        }
        let outcome = self.works.get_mut(&self.chat).and_then(|w| w.outcome.as_mut());
        let files = outcome.map(|o| std::mem::take(&mut o.wrote)).unwrap_or_default();
        if files.is_empty() {
            return;
        }
        self.start(0, files.len(), true, cx);
        let (api, chat) = (self.api.clone(), self.chat.clone());
        cx.spawn(async move |this, cx| {
            let mut out = Outcome {
                undone: true,
                ..Default::default()
            };
            for w in files {
                let Ok(next) = this.update(cx, |s, cx| s.next(&chat, &w.path, out.seen, cx)) else {
                    return;
                };
                out.seen += 1;
                if next == Some(true) {
                    out.left.push((w.path.clone(), NOT_SAVED.into()));
                    out.wrote.push(w);
                    continue;
                }
                let (api, chat) = (api.clone(), chat.clone());
                let work = cx.background_spawn(async move {
                    let put = put_back(&api, &chat, &w).map_err(|e| e.to_string());
                    (w, put)
                });
                match work.await {
                    (_, Ok(true)) => out.files += 1,
                    (w, Ok(false)) => out.left.push((w.path, CHANGED.into())),
                    // The server did not answer, so Undo can be tried again.
                    (w, Err(e)) => {
                        out.left.push((w.path.clone(), e));
                        out.wrote.push(w);
                    }
                }
            }
            out.text = if out.left.is_empty() {
                "All files are as they were".into()
            } else {
                format!("Undone in {}", files_text(out.files))
            };
            let _ = this.update(cx, |s, cx| s.finish(chat, out, cx));
        })
        .detach();
    }

    pub(super) fn question(&self, cx: &mut Context<Self>) -> Option<Dialog> {
        let (title, text, act) = self.asks.as_ref()?.question();
        let yes = cx.listener(|s, _, _, cx| s.answer(true, cx));
        let no = cx.listener(|s, _, _, cx| s.answer(false, cx));
        Some(dialog("replace-ask", title, text, act, yes, no))
    }

    // Under the Replace field: how many places the button changes.
    pub(super) fn all_button(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let act = if self.replace.read(cx).value().is_empty() {
            "Remove all"
        } else {
            "Replace all"
        };
        let n: usize = self.places.iter().flatten().map(|f| f.places).sum();
        let button = if self.can_replace() {
            kit::button("replace-all", format!("{act} {}", grouped(n)), c)
                .on_click(cx.listener(|s, _, _, cx| s.ask_all(cx)))
        } else {
            kit::button("replace-all", act, c).opacity(tokens::OFF).cursor_default()
        };
        div().flex().child(button)
    }

    // The progress with Stop, or what the last replace or its Undo did.
    pub(super) fn work_line(&self, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let work = self.work()?;
        let line = |text: String| {
            let words = div().flex_1().min_w(px(120.)).child(text);
            div()
                .flex()
                .flex_none()
                .flex_wrap()
                .items_center()
                .gap(tokens::SPACE_8)
                .px(tokens::SPACE_12)
                .text_color(c.fg_muted)
                .child(words)
        };
        if let Some(r) = &work.running {
            let verb = if r.undo { "Undone" } else { "Replaced" };
            let text = format!("{verb} in {} of {}", grouped(r.done), files_text(r.total));
            let stop = (!r.undo).then(|| {
                let stop = kit::button("replace-stop", "Stop", c);
                if r.stop {
                    stop.opacity(tokens::OFF).cursor_default()
                } else {
                    stop.on_click(cx.listener(|s, _, _, cx| s.stop(cx)))
                }
            });
            return Some(line(text).children(stop));
        }
        let o = work.outcome.as_ref()?;
        let on = kit::primary("replace-go-on", "Go on", "", c).on_click(cx.listener(|s, _, _, cx| s.go_on(cx)));
        let undo = kit::button("search-undo", "Undo", c).on_click(cx.listener(|s, _, _, cx| s.undo(cx)));
        let again = kit::button("replace-again", "Replace again", c).on_click(cx.listener(|s, _, _, cx| s.ask_all(cx)));
        let said = line(o.text.clone())
            .when(o.rest.is_some(), |d| d.child(on))
            .when(!o.wrote.is_empty(), |d| d.child(undo))
            .when(o.undone && o.left.is_empty() && self.can_replace(), |d| d.child(again));
        let rows = o.left.iter().enumerate().map(|(i, (path, why))| {
            let open = path.clone();
            div()
                .id(("left", i))
                .flex_none()
                .px(tokens::SPACE_12)
                .py(tokens::SPACE_2)
                .cursor_pointer()
                .hover(|d| d.bg(c.list_hover))
                .child(format!("{path}, {why}"))
                .on_click(cx.listener(move |_, _, _, cx| {
                    let path = open.clone();
                    cx.emit(OpenFile { path, line: None })
                }))
        });
        let rows: Vec<_> = rows.collect();
        let left = (!rows.is_empty()).then(|| {
            div()
                .child(
                    div()
                        .px(tokens::SPACE_12)
                        .text_color(c.fg_muted)
                        .child("Left as it was"),
                )
                .child(
                    div()
                        .id("replace-left")
                        .flex()
                        .flex_col()
                        .max_h(px(160.))
                        .overflow_y_scroll()
                        .restrict_scroll_to_axis()
                        .children(rows),
                )
        });
        Some(
            div()
                .flex()
                .flex_none()
                .flex_col()
                .gap(tokens::SPACE_4)
                .child(said)
                .children(left),
        )
    }
}
