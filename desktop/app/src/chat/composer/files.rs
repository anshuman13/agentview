// The files of a message, as rows over its text. One that is there is a mark in the draft; Send waits for the others,
// and one that did not get there stays with Retry until it is removed. What the rows say is in `file_rules.rs`.
use std::path::PathBuf;
use std::sync::Arc;

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::file_rules::{At, File, MAX_FILE, State, holds, in_box, join_marks, listed, more, says, split_marks};
use super::{Composer, Picked, attach_mark, mime_for, pasted, read_picked};
use crate::theme::dialog::{Answer, CONTEXT, Dismiss};
use crate::theme::kit::Tip as _;
use crate::theme::{Colors, kit, tokens};

// Where a file is read from, again at each try.
#[derive(Clone)]
pub enum Source {
    Path(PathBuf),
    Pasted(Arc<Image>),
}

impl Source {
    fn name(&self) -> String {
        match self {
            Self::Path(p) => p.file_name().unwrap_or(p.as_os_str()).to_string_lossy().into_owned(),
            Self::Pasted(i) => format!("pasted.{}", i.format().extension()),
        }
    }

    // One that can't be read says so when it is.
    fn size(&self) -> u64 {
        match self {
            Self::Path(p) => std::fs::metadata(p).map_or(0, |m| m.len()),
            Self::Pasted(i) => i.bytes().len() as u64,
        }
    }

    fn read(&self) -> Option<Picked> {
        match self {
            Self::Path(p) => read_picked(std::slice::from_ref(p)).pop(),
            Self::Pasted(i) => Some(pasted(i)),
        }
    }
}

struct Row {
    id: usize,
    // The chat it was picked for, as its draft is kept.
    key: String,
    // How many files of the message stand before it that are there already.
    before: usize,
    source: Source,
    name: String,
    state: State,
    // Why it did not get there.
    failed: Option<String>,
}

#[derive(Default)]
pub struct Files {
    // The marks of the files that are there, for the chat on screen.
    pub marks: Vec<String>,
    // The other files, of every chat.
    rows: Vec<Row>,
    next: usize,
    // All files is open and has the keys.
    all: Option<FocusHandle>,
}

impl Files {
    fn of<'a>(&'a self, key: &'a str) -> impl Iterator<Item = &'a Row> {
        self.rows.iter().filter(move |r| r.key == key)
    }

    fn list(&self, key: &str) -> Vec<File> {
        let file = |r: &Row| File {
            at: At::Picked(r.id),
            image: mime_for(&r.name).starts_with("image/"),
            name: r.name.clone(),
            state: r.state,
        };
        listed(&self.marks, self.of(key).map(|r| (r.before, file(r))))
    }

    pub fn any(&self, key: &str) -> bool {
        !self.marks.is_empty() || self.of(key).next().is_some()
    }

    // The message of this chat has a file that is not there yet.
    pub fn hold(&self, key: &str) -> bool {
        holds(&self.list(key))
    }

    // The message is on its way, without the files that were too large.
    pub fn sent(&mut self, key: &str) {
        self.marks.clear();
        self.rows.retain(|r| r.key != key || r.state != State::Large);
    }

    pub fn rename(&mut self, from: &str, to: &str) {
        for r in self.rows.iter_mut().filter(|r| r.key == from) {
            to.clone_into(&mut r.key);
        }
    }

    pub fn close(&mut self) {
        self.all = None;
    }

    pub fn state(&self, key: &str) -> serde_json::Value {
        let files = self.list(key);
        let holds = holds(&files);
        let row = |i: usize| serde_json::json!([files[i].name, says(files[i].state, holds)]);
        serde_json::json!({
            "rows": in_box(&files).into_iter().map(row).collect::<Vec<_>>(),
            "more": more(&files).map(|(label, _)| label),
            "all": self.all.is_some(),
        })
    }
}

impl Composer {
    // Cmd+V with an image on the clipboard attaches it.
    pub(super) fn paste_image(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let image = cx.read_from_clipboard().and_then(|c| {
            c.into_entries().find_map(|e| match e {
                ClipboardEntry::Image(i) => Some(i),
                _ => None,
            })
        });
        let Some(image) = image else { return };
        cx.stop_propagation();
        self.add_files(vec![Source::Pasted(Arc::new(image))], window, cx);
    }

    // The attach button.
    pub(super) fn attach(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.focus(window, cx);
        let pick = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: true,
            prompt: Some("Attach".into()),
        });
        cx.spawn_in(window, async move |this, cx| {
            let Ok(Ok(Some(paths))) = pick.await else { return };
            let files = paths.into_iter().map(Source::Path).collect();
            let _ = this.update_in(cx, |c, window, cx| c.add_files(files, window, cx));
        })
        .detach();
    }

    pub(super) fn add_files(&mut self, sources: Vec<Source>, window: &mut Window, cx: &mut Context<Self>) {
        self.note = None;
        self.store.update(cx, |s, cx| s.clear_failure(cx));
        let mut ids = Vec::new();
        for source in sources {
            self.files.next += 1;
            let state = State::of(source.size());
            if state == State::Uploading {
                ids.push(self.files.next);
            }
            self.files.rows.push(Row {
                id: self.files.next,
                key: self.key.clone(),
                before: self.files.marks.len(),
                name: source.name(),
                source,
                state,
                failed: None,
            });
        }
        self.upload(ids, window, cx);
    }

    // Uploads one after the other through /api/paste, in the order they were picked.
    fn upload(&self, ids: Vec<usize>, window: &mut Window, cx: &mut Context<Self>) {
        let api = self.store.read(cx).api();
        cx.spawn_in(window, async move |this, cx| {
            for id in ids {
                let source = this.read_with(cx, |c, _| {
                    let row = c.files.rows.iter().find(|r| r.id == id);
                    row.map(|r| r.source.clone())
                });
                // Removed while it waited.
                let Ok(Some(source)) = source else { continue };
                let api = api.clone();
                let got = cx
                    .background_spawn(async move {
                        let (name, mime, bytes) = source.read().ok_or("not found")?;
                        let path = api.paste(&name, &mime, &bytes?).map_err(|e| e.to_string())?;
                        Ok(attach_mark(&mime, &path).trim_end().to_owned())
                    })
                    .await;
                let _ = this.update(cx, |c, cx| c.uploaded(id, got, cx));
            }
        })
        .detach();
        cx.notify();
    }

    fn uploaded(&mut self, id: usize, got: Result<String, String>, cx: &mut Context<Self>) {
        let rows = &mut self.files.rows;
        let Some(i) = rows.iter().position(|r| r.id == id) else {
            return;
        };
        cx.notify();
        let mark = match got {
            Ok(mark) => mark,
            Err(why) => {
                (rows[i].state, rows[i].failed) = (State::Failed, Some(why));
                return;
            }
        };
        let Row { key, before, .. } = rows.remove(i);
        for r in rows.iter_mut().skip(i).filter(|r| r.key == key) {
            r.before += 1;
        }
        if self.key == key {
            let at = before.min(self.files.marks.len());
            self.files.marks.insert(at, mark);
            return self.keep(cx);
        }
        // Another chat is open by now: the mark goes to the text of the one it was picked for.
        self.drafts.update(cx, |d, cx| {
            let (body, mut marks) = split_marks(d.get(&key));
            marks.insert(before.min(marks.len()), mark);
            d.set(&key, &join_marks(&body, &marks));
            d.save_soon(cx);
        });
    }

    fn retry_file(&mut self, id: usize, window: &mut Window, cx: &mut Context<Self>) {
        self.keys_back(window, cx);
        let row = self.files.rows.iter_mut().find(|r| r.id == id);
        if let Some(row) = row.filter(|r| r.state == State::Failed) {
            (row.state, row.failed) = (State::Uploading, None);
            self.upload(vec![id], window, cx);
        }
    }

    fn remove_file(&mut self, at: At, window: &mut Window, cx: &mut Context<Self>) {
        match at {
            At::Picked(id) => self.files.rows.retain(|r| r.id != id),
            At::Mark(i) => {
                self.files.marks.remove(i);
                let after = |r: &&mut Row| r.key == self.key && r.before > i;
                for r in self.files.rows.iter_mut().filter(after) {
                    r.before -= 1;
                }
                self.keep(cx);
            }
        }
        if !self.files.any(&self.key) {
            self.files.close();
        }
        self.keys_back(window, cx);
        cx.notify();
    }

    fn remove_files(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.files.marks.clear();
        self.files.rows.retain(|r| r.key != self.key);
        self.keep(cx);
        self.close_files(window, cx);
    }

    fn open_files(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.files.all = Some(cx.focus_handle());
        self.keys_back(window, cx);
        cx.notify();
    }

    fn close_files(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.files.close();
        self.keys_back(window, cx);
        cx.notify();
    }

    // A button that was pressed can be gone: the keys go to All files while it is open, else to the text.
    fn keys_back(&self, window: &mut Window, cx: &mut Context<Self>) {
        match &self.files.all {
            Some(all) => all.focus(window, cx),
            None => self.focus(window, cx),
        }
    }

    // The rows over the text.
    pub(super) fn file_rows(&self, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let files = self.files.list(&self.key);
        let holds = holds(&files);
        let rows: Vec<Div> = (in_box(&files).into_iter())
            .map(|i| self.file_row(&files[i], holds, "box", c, cx))
            .collect();
        let more = more(&files).map(|(label, state)| {
            div()
                .flex()
                .items_center()
                .justify_between()
                .h(px(26.))
                .px(tokens::SPACE_6)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(
                    on_key(div().id("all-files"), c)
                        .rounded(tokens::R_CONTROL)
                        .cursor_pointer()
                        .hover(|d| d.text_color(c.fg_strong))
                        .debug_selector(|| "all-files".into())
                        .child(label)
                        .on_click(cx.listener(|b, _, window, cx| b.open_files(window, cx))),
                )
                .child(state)
        });
        (!rows.is_empty()).then(|| {
            div()
                .flex()
                .flex_col()
                .mx(tokens::SPACE_6)
                .pt(tokens::SPACE_6)
                .pb(tokens::SPACE_4)
                .border_b_1()
                .border_color(c.border)
                .debug_selector(|| "file-rows".into())
                .children(rows)
                .children(more)
        })
    }

    // All files, over the whole window.
    pub(super) fn all_files(
        &self,
        c: &Colors,
        window: &Window,
        cx: &Context<Self>,
    ) -> Option<impl IntoElement + use<>> {
        let keys = self.files.all.as_ref()?;
        let files = self.files.list(&self.key);
        let holds = holds(&files);
        let rows = files.iter().map(|f| self.file_row(f, holds, "all", c, cx));
        let title = match files.len() {
            1 => "1 file".to_owned(),
            n => format!("{n} files"),
        };
        let card = div()
            .id("all-files-card")
            .track_focus(keys)
            .key_context(CONTEXT)
            .on_action(cx.listener(|b, _: &Dismiss, window, cx| b.close_files(window, cx)))
            // Enter on a button in it presses that button.
            .on_action(cx.listener(|b, _: &Answer, window, cx| {
                if b.files.all.as_ref().is_some_and(|k| k.is_focused(window)) {
                    b.close_files(window, cx);
                } else {
                    cx.propagate();
                }
            }))
            .flex()
            .flex_col()
            .w(px(440.))
            .max_h(relative(0.8))
            .p(px(20.))
            .rounded(tokens::R_DIALOG)
            .border_1()
            .border_color(c.border_strong)
            .bg(c.surf_overlay)
            .shadow_lg()
            .text_color(c.fg)
            .on_mouse_down_out(cx.listener(|b, _, window, cx| b.close_files(window, cx)))
            .child(
                div()
                    .pb(tokens::SPACE_6)
                    .text_size(tokens::TEXT_TITLE)
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(title),
            )
            .child(
                div()
                    .id("all-files-rows")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .children(rows),
            )
            .child(
                div()
                    .flex()
                    .justify_between()
                    .pt(tokens::SPACE_12)
                    .child(
                        kit::button("remove-all-files", "Remove all", c)
                            .text_color(c.err)
                            .debug_selector(|| "remove-all-files".into())
                            .on_click(cx.listener(|b, _, window, cx| b.remove_files(window, cx))),
                    )
                    .child(
                        kit::primary("all-files-done", "Done", "", c)
                            .debug_selector(|| "all-files-done".into())
                            .on_click(cx.listener(|b, _, window, cx| b.close_files(window, cx))),
                    ),
            );
        let size = window.viewport_size();
        let layer = div()
            .occlude()
            .flex()
            .items_center()
            .justify_center()
            .w(size.width)
            .h(size.height)
            .bg(c.surf_bg.opacity(0.6))
            .child(card);
        Some(deferred(anchored().position(point(px(0.), px(0.))).child(layer)).with_priority(2))
    }

    fn file_row(&self, f: &File, holds: bool, list: &'static str, c: &Colors, cx: &Context<Self>) -> Div {
        let at = f.at;
        let id = match at {
            At::Mark(i) => format!("{list}-mark-{i}"),
            At::Picked(id) => format!("{list}-file-{id}"),
        };
        let says = says(f.state, holds);
        let state = match (f.state, at) {
            (State::Failed, At::Picked(row)) => {
                let why = self.files.rows.iter().find(|r| r.id == row);
                let why = why.and_then(|r| r.failed.clone()).unwrap_or_default();
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_6)
                    .child(
                        div()
                            .id(SharedString::from(format!("{id}-failed")))
                            .text_color(c.err)
                            .child(says)
                            .tip(why),
                    )
                    .child(
                        on_key(div().id(SharedString::from(format!("{id}-retry"))), c)
                            .px(px(2.))
                            .rounded(tokens::R_CONTROL)
                            .text_color(c.fg_strong)
                            .cursor_pointer()
                            .hover(|d| d.bg(c.list_hover))
                            .debug_selector(|| "file-retry".into())
                            .child("Retry")
                            .on_click(cx.listener(move |b, _, window, cx| b.retry_file(row, window, cx))),
                    )
            }
            (State::Large, _) => {
                let limit = MAX_FILE / 1_000_000;
                div()
                    .text_color(c.err)
                    .child(format!("{says}, the limit is {limit} MB"))
            }
            _ => div().text_color(c.fg_muted).child(says),
        };
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap(px(10.))
            .h(px(30.))
            .px(tokens::SPACE_6)
            .child(kit::icon(
                if f.image { "file-media" } else { "file" },
                px(16.),
                c.fg_muted,
            ))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .text_size(tokens::TEXT_BODY)
                    .child(kit::cut(f.name.clone())),
            )
            .child(state.flex_none().text_size(tokens::TEXT_SMALL))
            .child(
                on_key(
                    kit::icon_button(SharedString::from(format!("{id}-remove")), "Remove", "close", c),
                    c,
                )
                .size(px(24.))
                .debug_selector(|| format!("file-remove-{}", f.name))
                .tip("Remove")
                .on_click(cx.listener(move |b, _, window, cx| b.remove_file(at, window, cx))),
            )
    }
}

// A button that Tab reaches.
fn on_key(d: Stateful<Div>, c: &Colors) -> Stateful<Div> {
    d.tab_index(0)
        .border_1()
        .border_color(transparent_black())
        .focus_visible(|d| d.border_color(c.accent))
}
