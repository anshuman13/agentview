// The diff's block actions: stage, unstage or revert the change block F7 last moved to (the first one before that).
// Stage and unstage write the file's index text through the server; revert puts the block back as at HEAD in the
// editor text as one undoable edit, to save like any other edit.
use gpui_kit::component::input::RopeExt;
use gpui_kit::*;

use super::Editor;
use crate::diff::{DiffMode, index_block, revert_block, stage_block, staged_block};

// The index changed, so Source Control reads the status again.
pub struct GitChanged;

impl EventEmitter<GitChanged> for Editor {}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum BlockAction {
    Stage,
    Unstage,
    Revert,
}

impl Editor {
    // Shows the file in the focused group as an inline diff against HEAD.
    pub fn open_diff(&mut self, path: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.open(path, None, window, cx);
        let g = self.focused;
        self.groups[g].diff = Some(DiffMode::Inline);
        self.diff_at[g] = None;
        window.focus(&self.focus, cx);
    }

    fn block_index(&self, cx: &App) -> usize {
        let at = self.diff_at[self.focused];
        at.and_then(|row| self.diff_blocks(cx).iter().position(|&b| b == row))
            .unwrap_or(0)
    }

    pub(super) fn block_action(&mut self, action: BlockAction, window: &mut Window, cx: &mut Context<Self>) {
        let Some(path) = self.shown().map(str::to_owned) else {
            return;
        };
        let Some(doc) = self.docs.get(&path) else {
            return;
        };
        let k = self.block_index(cx);
        let (head, work) = (doc.head.clone(), doc.text(cx));
        if action == BlockAction::Revert {
            let reverted = revert_block(&head, &work, k);
            if let Some(view) = self.focused_view()
                && reverted != work
            {
                view.update(cx, |s, cx| {
                    let end = s.text().offset_to_offset_utf16(s.text().len());
                    EntityInputHandler::replace_text_in_range(s, Some(0..end), &reverted, window, cx);
                });
            }
            return;
        }
        let (api, chat) = (self.api.clone(), self.chat.clone());
        let stage = action == BlockAction::Stage;
        let task = cx.background_spawn(async move {
            let index = api.rev_file(&chat, "INDEX", &path).map_err(|e| e.to_string())?;
            if !index.exists || index.binary {
                return Err(format!("{path} is not tracked: stage the whole file"));
            }
            let content = if stage {
                let kk = index_block(&head, &index.content, &work, k).ok_or("This change is already staged")?;
                stage_block(&index.content, &work, kk)
            } else {
                let kk = staged_block(&head, &index.content, &work, k).ok_or("This change is not staged")?;
                revert_block(&head, &index.content, kk)
            };
            api.stage_hunk(&chat, &path, &content, stage)
                .map_err(|e| e.to_string())?;
            Ok(if stage { "Change staged" } else { "Change unstaged" })
        });
        cx.spawn(async move |this, cx| {
            let r = task.await;
            let _ = this.update(cx, |e, cx| {
                e.git_note = Some(r.map_or_else(|err| err, str::to_owned));
                cx.emit(GitChanged);
                cx.notify();
            });
        })
        .detach();
    }
}
