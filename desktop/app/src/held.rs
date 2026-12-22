// A field filled from a row that another device can change while the field is open. It remembers the text it was filled
// with, so an untouched field follows the row and is never written, a typed one is written, and when both changed the
// typed text stays, unwritten, under a line with "Keep mine" and "Use the other". Text that cannot be written yet waits
// in `gpui-unsaved.json`, also over a restart. So does the text of a form with its own Save or Enter, which is never
// written by itself: `stash` when the form is left, `clear` on Save, Escape or Cancel.
use std::path::{Path, PathBuf};
use std::rc::Rc;

use gpui_kit::component::input::{InputState, TextareaState};
use gpui_kit::*;
use serde::{Deserialize, Serialize};

use crate::store::{read_list, write_list};
use crate::theme::{Colors, kit};

const FILE: &str = "gpui-unsaved.json";
const MAX_KEPT: usize = 30;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Step {
    Rest,
    // Only the row changed: the field shows it.
    Follow,
    // Only the field changed: it may be written.
    Write,
    Clash,
}

#[derive(Debug, Default)]
struct Held {
    // The row's text the field was filled from, and what the field showed then.
    row: String,
    field: String,
    // Written and not seen in the row yet, oldest first: what was typed, and the text written for it.
    sent: Vec<(String, String)>,
}

impl Held {
    fn new(row: &str, field: String) -> Self {
        Self {
            row: row.to_owned(),
            field,
            sent: Vec::new(),
        }
    }

    // Takes note of a write that reached the row, or of the same text typed here and there.
    fn settle(&mut self, typed: &str, row: &str) {
        if let Some(i) = self.sent.iter().rposition(|(_, w)| w == row)
            && (row != self.row || i + 1 == self.sent.len())
        {
            if let Some((typed, _)) = self.sent.drain(..=i).next_back() {
                self.field = typed;
            }
            row.clone_into(&mut self.row);
        }
        if self.sent.is_empty() && typed == row {
            *self = Self::new(row, typed.to_owned());
        }
    }

    fn step(&self, typed: &str, row: &str) -> Step {
        let touched = typed != self.field || !self.sent.is_empty();
        match (touched, row != self.row) {
            (false, false) => Step::Rest,
            (false, true) => Step::Follow,
            (true, false) => Step::Write,
            (true, true) => Step::Clash,
        }
    }

    // The text to write now, if any; `written` is the typed text as the row will hold it.
    fn take(&mut self, typed: &str, row: &str, written: String) -> Option<String> {
        self.settle(typed, row);
        if self.step(typed, row) != Step::Write {
            return None;
        }
        if self.sent.is_empty() && written == row {
            typed.clone_into(&mut self.field);
            return None;
        }
        self.sent.push((typed.to_owned(), written.clone()));
        Some(written)
    }

    // Whether a form that is left has text to keep. An emptied field has none.
    fn worth_keeping(&self, typed: &str) -> bool {
        !typed.trim().is_empty() && typed != self.field
    }

    // Whether Save may write a form's text over the row, which another device may have changed since.
    fn may_save(&mut self, typed: &str, row: &str) -> bool {
        self.settle(typed, row);
        self.step(typed, row) != Step::Clash
    }

    // The typed text wins over what the row holds now, so the next save writes it.
    fn keep_mine(&mut self, row: &str) {
        *self = Self::new(row, row.to_owned());
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Kept {
    key: String,
    typed: String,
    // The row's text the typing started from.
    row: String,
}

#[derive(Default)]
pub struct Unsaved {
    path: PathBuf,
    // Oldest first.
    kept: Vec<Kept>,
}

impl Global for Unsaved {}

impl Unsaved {
    pub fn open(dir: &Path) -> Self {
        let path = dir.join(FILE);
        let kept = read_list(&path);
        Self { path, kept }
    }

    fn get(&self, key: &str) -> Option<&Kept> {
        self.kept.iter().find(|k| k.key == key)
    }

    fn put(&mut self, key: &str, typed: &str, row: &str) {
        if self.get(key).is_some_and(|k| k.typed == typed && k.row == row) {
            return;
        }
        self.kept.retain(|k| k.key != key);
        self.kept.push(Kept {
            key: key.to_owned(),
            typed: typed.to_owned(),
            row: row.to_owned(),
        });
        let over = self.kept.len().saturating_sub(MAX_KEPT);
        self.kept.drain(..over);
        write_list(&self.path, &self.kept);
    }

    fn drop_if(&mut self, gone: impl Fn(&Kept) -> bool) {
        let n = self.kept.len();
        self.kept.retain(|k| !gone(k));
        if self.kept.len() != n {
            write_list(&self.path, &self.kept);
        }
    }

    pub fn has(key: &str, cx: &App) -> bool {
        cx.try_global::<Self>().is_some_and(|u| u.get(key).is_some())
    }

    pub fn count(prefix: &str, cx: &App) -> usize {
        cx.try_global::<Self>()
            .map_or(0, |u| u.kept.iter().filter(|k| k.key.starts_with(prefix)).count())
    }

    pub fn forget(key: &str, cx: &mut App) {
        cx.default_global::<Self>().drop_if(|k| k.key == key);
    }

    // The server took `typed`; newer typing under the same key stays.
    pub fn landed(key: &str, typed: &str, cx: &mut App) {
        cx.default_global::<Self>()
            .drop_if(|k| k.key == key && k.typed.trim() == typed.trim());
    }
}

pub trait TextInput: Sized + 'static {
    fn text(&self) -> String;
    fn fill(&mut self, text: String, window: &mut Window, cx: &mut Context<Self>);
}

macro_rules! text_input {
    ($($state:ty),*) => { $(impl TextInput for $state {
        fn text(&self) -> String {
            self.value().to_string()
        }

        fn fill(&mut self, text: String, window: &mut Window, cx: &mut Context<Self>) {
            self.set_value(text, window, cx);
        }
    })* };
}
text_input!(InputState, TextareaState);

pub struct Field<S> {
    pub input: Entity<S>,
    key: String,
    held: Held,
}

impl<S: TextInput> Field<S> {
    pub fn new(input: Entity<S>) -> Self {
        Self {
            input,
            key: String::new(),
            held: Held::default(),
        }
    }

    pub fn text(&self, cx: &App) -> String {
        self.input.read(cx).text()
    }

    pub fn key(&self) -> &str {
        &self.key
    }

    // The row's text the typing started from.
    pub fn base(&self) -> &str {
        &self.held.row
    }

    fn show(&mut self, row: &str, window: &mut Window, cx: &mut App) {
        self.input.update(cx, |i, cx| i.fill(row.to_owned(), window, cx));
        self.held = Held::new(row, self.text(cx));
    }

    // Shows the row's text, or what was typed over it before and never written.
    pub fn fill(&mut self, key: String, row: &str, window: &mut Window, cx: &mut App) {
        self.key = key;
        let kept = cx.try_global::<Unsaved>().and_then(|u| u.get(&self.key)).cloned();
        match kept {
            Some(k) if k.typed != row => {
                self.show(&k.row, window, cx);
                self.input.update(cx, |i, cx| i.fill(k.typed, window, cx));
            }
            _ => self.show(row, window, cx),
        }
    }

    // Shows text this app writes to the row by itself, while the row still holds `row`.
    pub fn put(&mut self, new: &str, row: &str, window: &mut Window, cx: &mut App) {
        self.show(new, window, cx);
        let typed = self.text(cx);
        self.held = Held::new(row, typed.clone());
        self.held.sent.push((typed, new.to_owned()));
    }

    // The row may have changed: an untouched field shows it.
    pub fn follow(&mut self, row: &str, window: &mut Window, cx: &mut App) {
        let typed = self.text(cx);
        self.held.settle(&typed, row);
        if self.held.step(&typed, row) == Step::Follow {
            self.show(row, window, cx);
        }
    }

    pub fn typed(&self, row: &str, cx: &App) -> bool {
        self.held.step(&self.text(cx), row) == Step::Write
    }

    // Keeps a form's typed text for when the same field opens again.
    pub fn stash(&self, cx: &mut App) {
        let typed = self.text(cx);
        if self.held.worth_keeping(&typed) {
            self.keep(&typed, cx);
        } else {
            Unsaved::forget(&self.key, cx);
        }
    }

    // Empties a form's field that was saved or given up.
    pub fn clear(&mut self, window: &mut Window, cx: &mut App) {
        Unsaved::forget(&self.key, cx);
        self.show("", window, cx);
    }

    // Escape gives up the text of the field it is pressed in; another open field keeps its own.
    pub fn escape(&mut self, window: &mut Window, cx: &mut App)
    where
        S: Focusable,
    {
        if self.input.focus_handle(cx).is_focused(window) {
            self.clear(window, cx);
        } else {
            self.stash(cx);
        }
    }

    // False when the row changed too, which the line under the field then asks about.
    pub fn may_save(&mut self, row: &str, cx: &App) -> bool {
        let typed = self.text(cx);
        self.held.may_save(&typed, row)
    }

    pub fn clash(&self, row: &str, cx: &App) -> bool {
        self.held.step(&self.text(cx), row) == Step::Clash
    }

    // The text to write to the row now. One that clashes is kept in the file instead.
    pub fn take(&mut self, row: &str, written: impl FnOnce(&str) -> String, cx: &mut App) -> Option<String> {
        let typed = self.text(cx);
        let out = self.held.take(&typed, row, written(&typed));
        if self.held.sent.is_empty() && self.held.step(&typed, row) == Step::Clash {
            self.keep(&typed, cx);
        } else {
            Unsaved::forget(&self.key, cx);
        }
        out
    }

    // Keeps typed text that the row does not have, for a row that is not saved on this Mac.
    pub fn hold(&mut self, row: &str, cx: &mut App) {
        let typed = self.text(cx);
        self.held.settle(&typed, row);
        match self.held.step(&typed, row) {
            Step::Write | Step::Clash => self.keep(&typed, cx),
            Step::Rest | Step::Follow => Unsaved::forget(&self.key, cx),
        }
    }

    fn keep(&self, typed: &str, cx: &mut App) {
        if !self.key.is_empty() {
            cx.default_global::<Unsaved>().put(&self.key, typed, &self.held.row);
        }
    }

    // Settles a clash: the typed text is written by the next save, or the row's text takes its place.
    pub fn settle(&mut self, row: &str, mine: bool, window: &mut Window, cx: &mut App) {
        if mine {
            self.held.keep_mine(row);
        } else {
            self.show(row, window, cx);
        }
        Unsaved::forget(&self.key, cx);
    }

    // The line under a field whose row changed too; `pick` gets whether the typed text is kept.
    pub fn line(
        &self,
        id: &'static str,
        row: &str,
        pick: impl Fn(&bool, &mut Window, &mut App) + 'static,
        c: &Colors,
        cx: &App,
    ) -> Option<Div> {
        let pick = Rc::new(pick);
        let button = |mine: bool, label: &'static str| {
            let pick = pick.clone();
            kit::button((id, usize::from(mine)), label, c).on_click(move |_, window, cx| pick(&mine, window, cx))
        };
        self.clash(row, cx)
            .then(|| kit::changed(row, button(true, "Keep mine"), button(false, "Use the other"), c))
    }
}

#[cfg(test)]
mod tests {
    use super::{Held, Step, Unsaved};

    fn filled(row: &str) -> Held {
        Held::new(row, row.to_owned())
    }

    fn save(h: &mut Held, typed: &str, row: &str) -> Option<String> {
        h.take(typed, row, typed.trim().to_owned())
    }

    #[test]
    fn an_untouched_field_follows_the_row_and_is_never_written() {
        let mut h = filled("old");
        assert_eq!(save(&mut h, "old", "from the phone"), None);
        assert_eq!(h.step("old", "from the phone"), Step::Follow);
        assert_eq!(h.step("old", "old"), Step::Rest);
    }

    #[test]
    fn a_typed_field_is_written_and_then_follows_again() {
        let mut h = filled("old");
        assert_eq!(save(&mut h, "typed ", "old"), Some("typed".into()));
        // The row is read again after the write.
        h.settle("typed ", "typed");
        assert_eq!(h.step("typed ", "typed"), Step::Rest);
        assert_eq!(h.step("typed ", "from the phone"), Step::Follow);
    }

    #[test]
    fn when_both_changed_nothing_is_written_until_mine_is_kept() {
        let mut h = filled("old");
        assert_eq!(save(&mut h, "mine", "theirs"), None);
        assert_eq!(h.step("mine", "theirs"), Step::Clash);
        h.keep_mine("theirs");
        assert_eq!(save(&mut h, "mine", "theirs"), Some("mine".into()));
        // Typed back to the first text, which the row no longer has.
        let mut h = filled("old");
        save(&mut h, "mine", "old");
        assert_eq!(h.step("old", "theirs"), Step::Clash);
        h.keep_mine("theirs");
        assert_eq!(save(&mut h, "old", "theirs"), Some("old".into()));
    }

    #[test]
    fn the_same_text_on_both_sides_is_no_clash() {
        let mut h = filled("old");
        assert_eq!(save(&mut h, "same", "same"), None);
        assert_eq!(h.step("same", "same"), Step::Rest);
        assert_eq!(h.step("same", "later"), Step::Follow);
    }

    #[test]
    fn a_write_on_its_way_is_not_a_change_by_another() {
        let mut h = filled("a");
        save(&mut h, "b", "a");
        save(&mut h, "c", "a");
        h.settle("cd", "b");
        assert_eq!(h.step("cd", "b"), Step::Write);
        h.settle("cd", "c");
        assert_eq!(h.step("cd", "c"), Step::Write);
        assert_eq!(h.step("c", "c"), Step::Rest);
    }

    #[test]
    fn a_failed_write_is_tried_again() {
        let mut h = filled("a");
        save(&mut h, "b", "a");
        assert_eq!(save(&mut h, "b", "a"), Some("b".into()));
        assert_eq!(h.step("b", "theirs"), Step::Clash);
    }

    #[test]
    fn only_spaces_typed_are_no_edit() {
        let mut h = filled("a");
        assert_eq!(save(&mut h, "a ", "a"), None);
        assert_eq!(h.step("a ", "theirs"), Step::Follow);
    }

    #[test]
    fn a_form_keeps_what_was_typed_unless_it_was_emptied() {
        let h = filled("old");
        assert!(h.worth_keeping("typed"));
        assert!(!h.worth_keeping("old"));
        assert!(!h.worth_keeping(" "));
        assert!(filled("").worth_keeping("new claim"));
        assert!(!filled("").worth_keeping(""));
    }

    #[test]
    fn a_form_is_not_saved_over_a_row_that_changed() {
        let mut h = filled("old");
        assert!(h.may_save("mine", "old"));
        assert!(!h.may_save("mine", "theirs"));
        h.keep_mine("theirs");
        assert!(h.may_save("mine", "theirs"));
        // The same text typed here and there.
        assert!(filled("old").may_save("same", "same"));
    }

    #[test]
    fn unsaved_text_outlives_a_restart_until_it_lands() {
        let dir = std::env::temp_dir().join(format!("unsaved-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let mut u = Unsaved::open(&dir);
        u.put("trip:1", "typed", "old");
        u.put("trip:1", "typed more", "old");
        u.put("trip:2", "x", "");
        u.drop_if(|k| k.key == "trip:2");
        let u = Unsaved::open(&dir);
        assert_eq!(u.kept.len(), 1);
        assert_eq!(
            u.get("trip:1").map(|k| (&*k.typed, &*k.row)),
            Some(("typed more", "old"))
        );
        std::fs::remove_dir_all(dir).unwrap();
    }
}
