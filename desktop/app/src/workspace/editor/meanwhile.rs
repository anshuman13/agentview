// Saving, and what happens when the file changed on disk under unsaved text: a line over the file names the chat that
// wrote it, What differs shows both texts, and one of them is picked. No text is replaced before that, and Undo takes
// the pick back.
use gpui_kit::component::button::ButtonVariants;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::rules::{differs_text, meanwhile_text, picked_text};
use super::view::keyed;
use super::{
    BackToText, Doc, Editor, GitChanged, KeepMine, Problem, TakeNew, code_lang, grammar, replace_text_undoable,
};
use crate::diff::{DiffMode, block_starts, diff_view, inline_changed, inline_rows};
use crate::net::{FileText, Saved};
use crate::theme::tokens::Colors;
use crate::theme::{kit, tokens};
use crate::time::clock;
use crate::workspace::files::fetch;
use crate::workspace::wide::wide_diff;

// The file as it is on disk now, while the editor has other text.
pub(super) struct Meanwhile {
    file: FileText,
    // The chat that wrote it, when one did.
    who: Option<String>,
    // What differs shows in place of the text.
    open: bool,
    places: usize,
}

// What the user picked, with what its Undo needs.
pub(super) struct Pick {
    mine: String,
    theirs: String,
    kept_mine: bool,
    // The mtime the user's text started from, so that hot exit still knows of the other text after an Undo.
    from: Option<f64>,
}

// Why a file is written.
#[derive(Clone)]
enum Write {
    Save { close: bool, again: bool },
    Keep { theirs: String, from: Option<f64> },
    Undo { pick_from: Option<f64> },
}

impl FileText {
    // The server answers with no text and no time for a file that is not there.
    pub(super) fn gone(&self) -> bool {
        self.mtime == Some(0.) && !self.binary && !self.image
    }
}

impl Doc {
    pub(super) fn differs(&self) -> bool {
        self.meanwhile.as_ref().is_some_and(|m| m.open)
    }

    // The text of `f` is the file's text now, and nothing is unsaved.
    pub(super) fn adopt(&mut self, f: FileText) {
        self.disk = f.content;
        self.head = f.original;
        self.mtime = f.mtime;
        self.draft = None;
        self.dirty = false;
        self.meanwhile = None;
        self.problem = None;
        // The chat wrote over what was kept, so an Undo would take its newer text away.
        if self.pick.as_ref().is_some_and(|p| p.kept_mine) {
            self.pick = None;
        }
    }

    // The disk has the text this one started from.
    pub(super) fn same_as_before(&mut self, f: &FileText) {
        match &mut self.meanwhile {
            // After an Undo it is the text to pick from.
            Some(m) if m.file.content == f.content => m.file.mtime = f.mtime,
            m => {
                *m = None;
                self.mtime = f.mtime;
            }
        }
    }

    pub(super) fn meanwhile_state(&self) -> serde_json::Value {
        serde_json::json!({
            "who": self.meanwhile.as_ref().and_then(|m| m.who.as_ref()),
            "open": self.differs(),
            "places": self.meanwhile.as_ref().map(|m| m.places),
            "picked": self.pick.as_ref().map(|p| picked_text(p.kept_mine)),
        })
    }
}

impl Editor {
    pub(super) fn save(&mut self, path: &str, close: bool, cx: &mut Context<Self>) {
        let Some(doc) = self.docs.get(path) else {
            return;
        };
        if doc.meanwhile.is_some() {
            return self.show_differs(path, cx);
        }
        let (text, mtime) = (doc.text(cx), doc.mtime);
        self.write(path, text, mtime, Write::Save { close, again: false }, cx);
    }

    // Writes `text` when the file is still the one of `mtime`.
    fn write(&mut self, path: &str, text: String, mtime: Option<f64>, why: Write, cx: &mut Context<Self>) {
        let Some(doc) = self.docs.get_mut(path) else {
            return;
        };
        doc.saving += 1;
        doc.saves += 1;
        let (api, chat, key, p) = (self.api.clone(), self.chat.clone(), path.to_owned(), path.to_owned());
        let asked = chat.clone();
        let sent = text.clone();
        fetch(
            cx,
            move || api.write_file(&chat, &p, &sent, mtime),
            move |e, r, cx| {
                // Another chat may have a file of the same name open by now.
                let Some(doc) = e.docs.get_mut(&key).filter(|_| e.chat == asked) else {
                    return;
                };
                doc.saving = doc.saving.saturating_sub(1);
                doc.saves += 1;
                match r {
                    Ok(Saved::Done(m)) => e.written(&key, text, m, why, cx),
                    Ok(Saved::Conflict) => e.look(&key, why, cx),
                    Err(err) => doc.problem = Some(Problem::Save(err.to_string())),
                }
                e.schedule_keep(cx);
                cx.notify();
            },
        );
    }

    fn written(&mut self, path: &str, text: String, mtime: Option<f64>, why: Write, cx: &mut Context<Self>) {
        let doc = self.docs.get_mut(path).unwrap();
        doc.disk = text;
        doc.mtime = mtime;
        doc.meanwhile = None;
        doc.problem = None;
        doc.pick = None;
        doc.dirty = doc.text(cx) != doc.disk;
        let mut close = false;
        match why {
            Write::Save { close: c, .. } => close = c,
            Write::Keep { theirs, from } => {
                doc.pick = Some(Pick {
                    mine: doc.disk.clone(),
                    theirs,
                    kept_mine: true,
                    from,
                });
                self.take_focus = true;
            }
            Write::Undo { pick_from } => {
                let file = FileText {
                    content: doc.disk.clone(),
                    original: doc.head.clone(),
                    mtime,
                    ..Default::default()
                };
                doc.mtime = pick_from;
                self.met(path, file, cx);
            }
        }
        self.load_blame(path, cx);
        self.mark(path, cx);
        cx.emit(GitChanged);
        if close && !self.docs[path].dirty {
            self.drop_tab(path, cx);
        }
    }

    // A write was refused because the file changed: reads what it is now.
    fn look(&mut self, path: &str, why: Write, cx: &mut Context<Self>) {
        let (api, chat, key, p) = (self.api.clone(), self.chat.clone(), path.to_owned(), path.to_owned());
        let asked = chat.clone();
        fetch(
            cx,
            move || api.read_file(&chat, &p),
            move |e, r, cx| {
                let Some(doc) = e.docs.get_mut(&key).filter(|_| e.chat == asked) else {
                    return;
                };
                let text = doc.text(cx);
                match (r, why) {
                    (Err(err), _) => doc.problem = Some(Problem::Save(err.to_string())),
                    (Ok(f), _) if f.binary || f.image => {
                        doc.problem = Some(Problem::Save("the file on disk is no text any more".into()));
                    }
                    // Only its time changed.
                    (Ok(f), Write::Save { close, again: false }) if f.content == doc.disk => {
                        doc.mtime = f.mtime;
                        e.write(&key, text, f.mtime, Write::Save { close, again: true }, cx);
                    }
                    (Ok(f), Write::Save { close, .. }) if f.content == text => {
                        doc.adopt(f);
                        e.mark(&key, cx);
                        if close {
                            e.drop_tab(&key, cx);
                        }
                    }
                    (Ok(f), why) => {
                        doc.problem = None;
                        if let Write::Undo { pick_from } = why {
                            doc.mtime = pick_from;
                            doc.disk = f.content.clone();
                            doc.dirty = text != doc.disk;
                        }
                        e.met(&key, f, cx);
                        // The question about closing cannot be answered before the pick.
                        if matches!(why, Write::Save { close: true, .. }) {
                            e.show_differs(&key, cx);
                        }
                    }
                }
                cx.notify();
            },
        );
    }

    // The file has other text on disk than the one the user's started from.
    pub(super) fn met(&mut self, path: &str, file: FileText, cx: &mut Context<Self>) {
        let Some(doc) = self.docs.get_mut(path) else {
            return;
        };
        let before = doc.meanwhile.take();
        let same = before.as_ref().is_some_and(|m| m.file.mtime == file.mtime);
        let who = before.as_ref().filter(|_| same).and_then(|m| m.who.clone());
        let mtime = file.mtime.filter(|_| who.is_none());
        let open = before.is_some_and(|m| m.open);
        doc.pick = None;
        doc.meanwhile = Some(Meanwhile {
            file,
            who,
            open,
            places: 0,
        });
        self.count_places(path, cx);
        self.schedule_keep(cx);
        cx.notify();
        let Some(mtime) = mtime else {
            return;
        };
        let (api, chat, key, p) = (self.api.clone(), self.chat.clone(), path.to_owned(), path.to_owned());
        let asked = chat.clone();
        fetch(
            cx,
            move || api.writer(&chat, &p, mtime),
            move |e, r, cx| {
                let now = e.docs.get_mut(&key).and_then(|d| d.meanwhile.as_mut());
                if let (Some(m), Ok(who)) = (now.filter(|m| e.chat == asked && m.file.mtime == Some(mtime)), r) {
                    m.who = who;
                    cx.notify();
                }
            },
        );
    }

    fn count_places(&mut self, path: &str, cx: &App) {
        let Some(doc) = self.docs.get_mut(path) else {
            return;
        };
        let text = doc.text(cx);
        if let Some(m) = doc.meanwhile.as_mut().filter(|m| m.open) {
            m.places = block_starts(&inline_rows(&text, &m.file.content), inline_changed).len();
        }
    }

    // Shows both texts of the file, in the group that has it.
    pub(super) fn show_differs(&mut self, path: &str, cx: &mut Context<Self>) {
        self.closing.retain(|p| p != path);
        let has = |g: &usize| self.groups[*g].files.iter().any(|f| f == path);
        if let Some(g) = [self.focused, 1 - self.focused]
            .into_iter()
            .filter(|g| *g < self.groups.len())
            .find(has)
        {
            self.focused = g;
            self.groups[g].open(path);
        }
        if let Some(m) = self.docs.get_mut(path).and_then(|d| d.meanwhile.as_mut()) {
            m.open = true;
        }
        self.count_places(path, cx);
        self.close_peek(cx);
        self.take_focus = true;
        cx.notify();
    }

    // The shown file, when What differs is open for it.
    fn differing(&self) -> Option<String> {
        let path = self.shown()?;
        self.docs.get(path)?.differs().then(|| path.to_owned())
    }

    pub(super) fn on_back_to_text(&mut self, _: &BackToText, _: &mut Window, cx: &mut Context<Self>) {
        if let Some(path) = self.differing() {
            self.back_to_text(&path, cx);
        }
    }

    pub(super) fn on_keep_mine(&mut self, _: &KeepMine, _: &mut Window, cx: &mut Context<Self>) {
        if let Some(path) = self.differing() {
            self.keep_mine(&path, cx);
        }
    }

    pub(super) fn on_take_new(&mut self, _: &TakeNew, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(path) = self.differing() {
            self.take_new(&path, window, cx);
        }
    }

    fn back_to_text(&mut self, path: &str, cx: &mut Context<Self>) {
        if let Some(m) = self.docs.get_mut(path).and_then(|d| d.meanwhile.as_mut()) {
            m.open = false;
        }
        self.take_focus = true;
        cx.notify();
    }

    // Writes the user's text over the one on show. A text that came after that one is shown first.
    pub(super) fn keep_mine(&mut self, path: &str, cx: &mut Context<Self>) {
        let Some(doc) = self.docs.get(path).filter(|d| d.saving == 0) else {
            return;
        };
        let Some(m) = &doc.meanwhile else {
            return;
        };
        let why = Write::Keep {
            theirs: m.file.content.clone(),
            from: doc.mtime,
        };
        self.write(path, doc.text(cx), m.file.mtime, why, cx);
    }

    // Shows the text on disk in place of the user's.
    pub(super) fn take_new(&mut self, path: &str, window: &mut Window, cx: &mut Context<Self>) {
        let Some(doc) = self.docs.get_mut(path).filter(|d| d.saving == 0) else {
            return;
        };
        let mine = doc.text(cx);
        let Some(m) = doc.meanwhile.take() else {
            return;
        };
        let pick = Pick {
            mine,
            theirs: m.file.content.clone(),
            kept_mine: false,
            from: doc.mtime,
        };
        doc.adopt(m.file);
        doc.pick = Some(pick);
        self.put_text(path, None, window, cx);
        self.load_blame(path, cx);
    }

    // Puts the text on disk, or `unsaved`, in the editor as one edit.
    fn put_text(&mut self, path: &str, unsaved: Option<String>, window: &mut Window, cx: &mut Context<Self>) {
        let doc = self.docs.get_mut(path).unwrap();
        let text = unsaved.unwrap_or_else(|| doc.disk.clone());
        doc.dirty = text != doc.disk;
        for v in doc.views.iter().flatten() {
            v.update(cx, |s, cx| replace_text_undoable(s, &text, window, cx));
        }
        self.mark(path, cx);
        self.color_brackets(path, cx);
        self.take_focus = true;
        self.schedule_keep(cx);
        cx.notify();
    }

    // Both texts are there again, as before the pick.
    pub(super) fn undo_pick(&mut self, path: &str, window: &mut Window, cx: &mut Context<Self>) {
        let Some(doc) = self.docs.get_mut(path).filter(|d| d.saving == 0) else {
            return;
        };
        let Some(pick) = doc.pick.take() else {
            return;
        };
        if pick.kept_mine {
            let (mtime, why) = (doc.mtime, Write::Undo { pick_from: pick.from });
            // Stays until the write is done, for one that fails.
            let theirs = pick.theirs.clone();
            doc.pick = Some(pick);
            return self.write(path, theirs, mtime, why, cx);
        }
        let file = FileText {
            content: doc.disk.clone(),
            original: doc.head.clone(),
            mtime: doc.mtime,
            ..Default::default()
        };
        doc.mtime = pick.from;
        self.put_text(path, Some(pick.mine), window, cx);
        self.met(path, file, cx);
    }

    // The line over the file: what happened, or what was picked.
    pub(super) fn meanwhile_line(&self, g: usize, path: &str, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let doc = self.docs.get(path)?;
        let p = path.to_owned();
        let line = |text: String, tone: Hsla| row(c).child(div().flex_1().min_w_0().text_color(tone).child(text));
        let Some(m) = &doc.meanwhile else {
            let pick = doc.pick.as_ref()?;
            let undo = kit::button(("pick-undo", g), "Undo", c)
                .on_click(cx.listener(move |e, _, window, cx| e.undo_pick(&p, window, cx)));
            return Some(line(picked_text(pick.kept_mine).into(), c.fg).child(undo));
        };
        if !m.open {
            let see = kit::button(("see-differs", g), "See what differs", c)
                .on_click(cx.listener(move |e, _, _, cx| e.show_differs(&p, cx)));
            return Some(line(meanwhile_text(m.who.as_deref()), c.warn).child(see));
        }
        let at = m.file.mtime.map(|t| clock(t as i64));
        let (mine, new) = (path.to_owned(), path.to_owned());
        let picks = div()
            .flex()
            .flex_none()
            .gap(tokens::SPACE_8)
            .child(
                keyed(("differs-back", g), "Back", "Esc")
                    .ghost()
                    .on_click(cx.listener(move |e, _, _, cx| e.back_to_text(&p, cx))),
            )
            .child(
                keyed(("keep-mine", g), "Keep mine", "⌥⌘S")
                    .ghost()
                    .on_click(cx.listener(move |e, _, _, cx| e.keep_mine(&mine, cx))),
            )
            .child(
                keyed(("take-new", g), "Take the new one", "⌥⌘R")
                    .ghost()
                    .on_click(cx.listener(move |e, _, window, cx| e.take_new(&new, window, cx))),
            );
        let text = differs_text(m.places, m.who.as_deref(), at.as_deref());
        Some(line(text, c.fg).flex_wrap().child(picks))
    }

    // What the user wrote in red and the text on disk in green, only where they differ.
    pub(super) fn differs_el(&self, g: usize, path: &str, cx: &mut Context<Self>) -> Option<AnyElement> {
        let doc = self.docs.get(path)?;
        let m = doc.meanwhile.as_ref().filter(|m| m.open)?;
        let (mine, new) = (doc.text(cx), &m.file.content);
        let lang = grammar(code_lang(path));
        let pane = &self.diff_panes[g];
        let diff = diff_view(("differs", g), &mine, new, lang, DiffMode::Inline, pane, None, cx);
        Some(wide_diff(
            ("differs-wide", g),
            diff,
            &mine,
            new,
            DiffMode::Inline,
            &self.wide[g],
            cx,
        ))
    }
}

fn row(c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap(tokens::SPACE_8)
        .px(tokens::SPACE_12)
        .py(tokens::SPACE_4)
        .bg(c.surf_panel)
        .border_b_1()
        .border_color(c.border)
}
