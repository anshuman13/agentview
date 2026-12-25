// The files on their way into a message: each is a row in the box until its mark stands in the text, and Send waits
// for them. One that did not get there stays with Retry until it is removed.
use std::path::PathBuf;
use std::sync::Arc;

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::{Composer, Picked, attach_mark, mime_for, pasted, read_picked};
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
    source: Source,
    // Why it did not get there; None while it uploads.
    failed: Option<String>,
}

#[derive(Default)]
pub struct Files {
    rows: Vec<Row>,
    next: usize,
}

impl Files {
    fn of<'a>(&'a self, key: &'a str) -> impl Iterator<Item = &'a Row> {
        self.rows.iter().filter(move |r| r.key == key)
    }

    // The message of this chat has a file that is not there yet.
    pub fn hold(&self, key: &str) -> bool {
        self.of(key).next().is_some()
    }

    pub fn rename(&mut self, from: &str, to: &str) {
        for r in self.rows.iter_mut().filter(|r| r.key == from) {
            to.clone_into(&mut r.key);
        }
    }

    pub fn state(&self, key: &str) -> Vec<serde_json::Value> {
        let row = |r: &Row| serde_json::json!({ "name": r.source.name(), "failed": r.failed });
        self.of(key).map(row).collect()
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
            ids.push(self.files.next);
            self.files.rows.push(Row {
                id: self.files.next,
                key: self.key.clone(),
                source,
                failed: None,
            });
        }
        self.upload(ids, window, cx);
    }

    // Uploads one after the other through /api/paste, so their marks come in the order they were picked.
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
                        Ok(attach_mark(&mime, &path))
                    })
                    .await;
                let _ = this.update_in(cx, |c, window, cx| c.uploaded(id, got, window, cx));
            }
        })
        .detach();
        cx.notify();
    }

    fn uploaded(&mut self, id: usize, got: Result<String, String>, window: &mut Window, cx: &mut Context<Self>) {
        let Some(i) = self.files.rows.iter().position(|r| r.id == id) else {
            return;
        };
        cx.notify();
        let mark = match got {
            Ok(mark) => mark,
            Err(why) => {
                self.files.rows[i].failed = Some(why);
                return;
            }
        };
        let key = self.files.rows.remove(i).key;
        if self.key == key {
            return self.input.update(cx, |i, cx| i.insert(mark, window, cx));
        }
        // Another chat is open by now: the mark goes to the text of the one it was picked for.
        self.drafts.update(cx, |d, cx| {
            let text = format!("{}{mark}", d.get(&key));
            d.set(&key, &text);
            d.save_soon(cx);
        });
    }

    fn retry_file(&mut self, id: usize, window: &mut Window, cx: &mut Context<Self>) {
        self.focus(window, cx);
        let row = self.files.rows.iter_mut().find(|r| r.id == id);
        if row.and_then(|r| r.failed.take()).is_some() {
            self.upload(vec![id], window, cx);
        }
    }

    fn remove_file(&mut self, id: usize, window: &mut Window, cx: &mut Context<Self>) {
        self.focus(window, cx);
        self.files.rows.retain(|r| r.id != id);
        cx.notify();
    }

    // The rows over the text.
    pub(super) fn file_rows(&self, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let rows: Vec<Div> = self.files.of(&self.key).map(|r| file_row(r, c, cx)).collect();
        (!rows.is_empty()).then(|| {
            div()
                .flex()
                .flex_col()
                .mx(tokens::SPACE_6)
                .pt(tokens::SPACE_6)
                .pb(tokens::SPACE_4)
                .border_b_1()
                .border_color(c.border)
                .children(rows)
        })
    }
}

fn file_row(row: &Row, c: &Colors, cx: &Context<Composer>) -> Div {
    let id = row.id;
    let name = row.source.name();
    let image = mime_for(&name).starts_with("image/");
    let on_key = |d: Stateful<Div>| {
        d.tab_index(0)
            .border_1()
            .border_color(transparent_black())
            .focus_visible(|d| d.border_color(c.accent))
    };
    let state = match &row.failed {
        None => div().text_color(c.fg_muted).child("Uploading"),
        Some(why) => div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_6)
            .child(
                div()
                    .id(("file-failed", id))
                    .text_color(c.err)
                    .child("Not uploaded")
                    .tip(why.clone()),
            )
            .child(
                on_key(div().id(("file-retry", id)))
                    .px(px(2.))
                    .rounded(tokens::R_CONTROL)
                    .text_color(c.fg_strong)
                    .cursor_pointer()
                    .hover(|d| d.bg(c.list_hover))
                    .debug_selector(|| "file-retry".into())
                    .child("Retry")
                    .on_click(cx.listener(move |b, _, window, cx| b.retry_file(id, window, cx))),
            ),
    };
    div()
        .flex()
        .items_center()
        .gap(px(10.))
        .h(px(30.))
        .px(tokens::SPACE_6)
        .child(kit::icon(
            if image { "file-media" } else { "file" },
            px(16.),
            c.fg_muted,
        ))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .text_size(tokens::TEXT_BODY)
                .child(kit::cut(name)),
        )
        .child(state.flex_none().text_size(tokens::TEXT_SMALL))
        .child(
            on_key(kit::icon_button(("file-remove", id), "close", c))
                .size(px(24.))
                .debug_selector(|| "file-remove".into())
                .tip("Remove")
                .on_click(cx.listener(move |b, _, window, cx| b.remove_file(id, window, cx))),
        )
}
