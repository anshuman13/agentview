// The gutter: change markers against HEAD in each view, and the blame of the caret's line under the editor.
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use gpui_kit::component::input::{EditorState, GutterDecoration, RopeExt};
use gpui_kit::*;

use super::gutter::{ChangeKind, ChangeRange, UNCOMMITTED, change_ranges, disk_lines, inline_label, line_hash};
use super::{Editor, fetch};
use crate::theme::Theme;

fn decorations(s: &EditorState, ranges: &[ChangeRange], cx: &App) -> Vec<GutterDecoration> {
    let c = Theme::of(cx).c;
    let text = s.text();
    let last = text.lines_len().saturating_sub(1);
    ranges
        .iter()
        .map(|r| {
            let (from, to) = ((r.from - 1).min(last), (r.to - 1).min(last));
            let (range, color) = match r.kind {
                ChangeKind::Delete if r.top => (0..0, c.err),
                ChangeKind::Delete => (text.line_end_offset(from)..text.line_end_offset(from), c.err),
                ChangeKind::Add => (text.line_start_offset(from)..text.line_end_offset(to), c.ok),
                ChangeKind::Modify => (text.line_start_offset(from)..text.line_end_offset(to), c.modified),
            };
            GutterDecoration::new(range).with_color(color)
        })
        .collect()
}

impl Editor {
    pub(super) fn load_blame(&mut self, path: &str, cx: &mut Context<Self>) {
        let (api, chat, p, key) = (self.api.clone(), self.chat.clone(), path.to_owned(), path.to_owned());
        fetch(
            cx,
            move || api.blame(&chat, &p),
            move |e, r, cx| {
                if let Some(doc) = e.docs.get_mut(&key) {
                    doc.blame = r.ok();
                    cx.notify();
                }
            },
        );
    }

    // Compares the text with HEAD and with the disk 150 ms after the last edit, off the main thread.
    pub(super) fn mark(&mut self, path: &str, cx: &mut Context<Self>) {
        let Some(doc) = self.docs.get_mut(path) else {
            return;
        };
        let key = path.to_owned();
        doc.mark = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(Duration::from_millis(150)).await;
            let Ok(Some((head, disk, text))) = this.update(cx, |e, cx| {
                e.docs.get(&key).map(|d| (d.head.clone(), d.disk.clone(), d.text(cx)))
            }) else {
                return;
            };
            let sent = text.clone();
            let (ranges, to_disk) = cx
                .background_spawn(async move {
                    let ranges = if head.is_empty() {
                        vec![]
                    } else {
                        change_ranges(&head, &sent)
                    };
                    (ranges, disk_lines(&disk, &sent))
                })
                .await;
            let _ = this.update(cx, |e, cx| {
                let Some(doc) = e.docs.get_mut(&key) else {
                    return;
                };
                if doc.text(cx) != text {
                    return;
                }
                doc.to_disk = to_disk;
                let other = doc.ranges != ranges;
                doc.ranges = ranges;
                e.color_marks(&key, cx);
                // The peek's change may be another one now.
                if other {
                    e.close_peek(cx);
                }
                cx.notify();
            });
        }));
    }

    // Draws the bars of the file's changes in each view.
    pub(super) fn color_marks(&self, path: &str, cx: &mut Context<Self>) {
        let Some(doc) = self.docs.get(path) else {
            return;
        };
        for (view, marks) in doc.views.iter().zip(&doc.marks) {
            if let (Some(v), Some(m)) = (view, marks) {
                let decs = decorations(v.read(cx), &doc.ranges, cx);
                m.set(decs, cx);
            }
        }
    }

    pub(super) fn caret_moved(&mut self, path: &str, group: usize, view: &Entity<EditorState>, cx: &mut Context<Self>) {
        self.assist_moved(view, cx);
        let line = view.read(cx).cursor_position().line as usize;
        if let Some(doc) = self.docs.get_mut(path)
            && doc.lines[group] != line
        {
            doc.lines[group] = line;
            cx.notify();
        }
    }

    // The blame text of the caret's line in group `g`, once the file's blame and line map are in.
    pub(super) fn blame_label(&self, g: usize, cx: &App) -> Option<String> {
        let doc = self.docs.get(self.groups[g].shown()?)?;
        let blame = doc.blame.as_ref()?;
        let line = doc.views[g].as_ref()?.read(cx).cursor_position().line as usize;
        let hash = match doc.to_disk.get(line)? {
            Some(n) => line_hash(blame, *n),
            None => UNCOMMITTED,
        };
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0.0, |d| d.as_millis() as f64);
        Some(inline_label(hash, blame, now))
    }
}
