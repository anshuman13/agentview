// Back and Forward: one trail of the pages and items shown, oldest first, with the place the window is at.
use std::cell::RefCell;

use gpui_kit::*;

use crate::sidebar::Page;
use crate::workspace::files::moved_path;

const CAP: usize = 50;

// Where a page is scrolled to: its offset, or for a long list the row at the top and how far into it.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Top {
    pub row: usize,
    pub x: Pixels,
    pub y: Pixels,
}

impl Top {
    pub fn of(scroll: &ScrollHandle) -> Self {
        let at = scroll.offset();
        Self {
            row: 0,
            x: at.x,
            y: at.y,
        }
    }

    pub fn put(self, scroll: &ScrollHandle) {
        scroll.set_offset(point(self.x, self.y));
    }
}

// What a page shows: the open item as a few words ("meeting" and its key), empty for the page itself.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Spot {
    item: Vec<String>,
    pub top: Top,
}

impl Spot {
    pub fn new(item: &[&str], top: Top) -> Self {
        Self {
            item: item.iter().map(|s| (*s).to_owned()).collect(),
            top,
        }
    }

    pub fn parts(&self) -> Vec<&str> {
        self.item.iter().map(String::as_str).collect()
    }
}

// The scroll place of a page that shows one item at a time, by a name for the item: each opens at its top, or where Back
// returns to.
#[derive(Default)]
pub struct PageScroll {
    scroll: ScrollHandle,
    shown: RefCell<String>,
    want: RefCell<Option<(String, Top)>>,
}

impl PageScroll {
    // The handle for this frame. Until the item is `ready` it is too short to scroll.
    pub fn show(&self, name: &str, ready: bool) -> &ScrollHandle {
        if *self.shown.borrow() != name {
            self.shown.replace(name.to_owned());
            Top::default().put(&self.scroll);
        }
        let asked = self.want.borrow().as_ref().map(|(n, _)| n == name);
        if asked == Some(false) || ready {
            let want = self.want.take();
            if let Some((_, top)) = want.filter(|_| asked == Some(true)) {
                top.put(&self.scroll);
            }
        }
        &self.scroll
    }

    pub fn at(&self, name: &str) -> Top {
        match &*self.want.borrow() {
            Some((n, top)) if n == name => *top,
            _ if *self.shown.borrow() == name => Top::of(&self.scroll),
            _ => Top::default(),
        }
    }

    pub fn put(&self, name: &str, top: Top) {
        self.want.replace(Some((name.to_owned(), top)));
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Place {
    pub page: Page,
    // The open chat, for the chat and the workspace pages.
    pub chat: Option<String>,
    // The pull request open in the side panel.
    pub pull: Option<u64>,
    pub spot: Spot,
}

impl Place {
    fn same(&self, other: &Place) -> bool {
        self.key() == other.key()
    }

    // All but the scroll position.
    fn key(&self) -> (Page, &Option<String>, Option<u64>, &[String]) {
        (self.page, &self.chat, self.pull, self.spot.item.as_slice())
    }

    // The same file of the same chat, on whatever line.
    fn same_file(&self, other: &Place) -> bool {
        let file = |p: &Place| (p.spot.item.first()? == "file").then(|| p.spot.item.get(1).cloned())?;
        self.chat == other.chat && file(self).is_some_and(|f| file(other) == Some(f))
    }
}

#[derive(Debug, Default)]
pub struct Trail {
    list: Vec<Place>,
    at: usize,
}

impl Trail {
    // Notes what the window shows now. `walked` is the way the editor's own Go Back or Go Forward just went, which moves
    // along the trail when the next place there is that file.
    pub fn see(&mut self, here: Place, walked: Option<bool>) {
        let Some(now) = self.list.get_mut(self.at) else {
            self.list.push(here);
            return;
        };
        if now.same(&here) {
            now.spot.top = here.spot.top;
            return;
        }
        let next = walked.and_then(|back| self.beside(self.at, back));
        if let Some(i) = next.filter(|i| self.list[*i].same_file(&here)) {
            self.list[i] = here;
            self.at = i;
            return;
        }
        self.list.truncate(self.at + 1);
        self.list.push(here);
        if self.list.len() > CAP {
            self.list.remove(0);
        }
        self.at = self.list.len() - 1;
    }

    fn beside(&self, i: usize, back: bool) -> Option<usize> {
        let next = if back { i.checked_sub(1) } else { Some(i + 1) };
        next.filter(|i| *i < self.list.len())
    }

    pub fn has(&self, back: bool) -> bool {
        self.beside(self.at, back).is_some()
    }

    // Moves to the next place that `show` can still show; false when there is none, and then nothing moved.
    pub fn step(&mut self, back: bool, mut show: impl FnMut(&Place) -> bool) -> bool {
        let mut i = self.at;
        while let Some(next) = self.beside(i, back) {
            i = next;
            if !self.list[i].same(&self.list[self.at]) && show(&self.list[i]) {
                self.at = i;
                return true;
            }
        }
        false
    }

    // A file or folder of `chat` got another path, or none when it was deleted.
    pub fn moved(&mut self, chat: &str, from: &str, to: Option<&str>) {
        for place in &mut self.list {
            let [kind, path, ..] = place.spot.item.as_mut_slice() else {
                continue;
            };
            if kind.as_str() != "file" || place.chat.as_deref() != Some(chat) {
                continue;
            }
            if let Some(new) = moved_path(path, from, to.unwrap_or(from)) {
                *path = new;
                if to.is_none() {
                    *kind = "gone".to_owned();
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    // Over the test macro that gpui_kit exports.
    use core::prelude::v1::test;

    use super::*;

    fn at(item: &[&str]) -> Place {
        Place {
            page: Page::Meetings,
            chat: None,
            pull: None,
            spot: Spot::new(item, Top::default()),
        }
    }

    fn trail(names: &[&str]) -> Trail {
        let mut t = Trail::default();
        for name in names {
            t.see(at(&[name]), None);
        }
        t
    }

    fn names(t: &Trail) -> Vec<&str> {
        t.list.iter().map(|p| p.spot.item[0].as_str()).collect()
    }

    fn here(t: &Trail) -> &str {
        &t.list[t.at].spot.item[0]
    }

    #[test]
    fn a_new_step_drops_what_was_ahead() {
        let mut t = trail(&["a", "b", "c"]);
        assert!(t.step(true, |_| true) && t.step(true, |_| true));
        assert!(!t.step(true, |_| true));
        assert_eq!((here(&t), t.has(true), t.has(false)), ("a", false, true));
        t.see(at(&["d"]), None);
        assert_eq!((names(&t), t.has(false)), (vec!["a", "d"], false));
    }

    #[test]
    fn the_same_place_is_one_step_and_keeps_its_last_scroll() {
        let mut t = trail(&["a", "a", "b"]);
        let mut down = at(&["b"]);
        down.spot.top.y = px(-40.);
        t.see(down, None);
        assert_eq!(names(&t), ["a", "b"]);
        assert_eq!(t.list[1].spot.top.y, px(-40.));
    }

    #[test]
    fn gone_places_are_skipped() {
        let mut t = trail(&["a", "gone", "b"]);
        assert!(t.step(true, |p| p.spot.item[0] != "gone"));
        assert_eq!(here(&t), "a");
        assert!(!t.step(false, |_| false));
        assert_eq!(here(&t), "a");
        // Past a gone place lies the one shown now, which is no step.
        let mut t = trail(&["a", "gone", "a"]);
        assert!(!t.step(true, |p| p.spot.item[0] != "gone"));
        assert_eq!(t.at, 2);
    }

    #[test]
    fn the_newest_fifty_are_kept() {
        let names: Vec<String> = (0..60).map(|i| i.to_string()).collect();
        let t = trail(&names.iter().map(String::as_str).collect::<Vec<_>>());
        assert_eq!((t.list.len(), t.at, here(&t)), (CAP, CAP - 1, "59"));
        assert_eq!(t.list[0].spot.item[0], "10");
    }

    #[test]
    fn the_editors_own_step_moves_along_the_trail() {
        let mut t = Trail::default();
        for item in [["file", "a", "1"], ["file", "b", "1"], ["file", "b", "90"]] {
            t.see(at(&item), None);
        }
        t.see(at(&["file", "b", "7"]), Some(true));
        assert_eq!((t.at, t.list.len()), (1, 3));
        t.see(at(&["file", "c", "1"]), Some(true));
        assert_eq!((t.at, t.list.len()), (2, 3));
    }

    #[test]
    fn a_renamed_file_keeps_its_place_and_a_deleted_one_is_gone() {
        let mut t = Trail::default();
        let mut file = at(&["file", "src/a", "1"]);
        file.chat = Some("c1".into());
        t.see(file, None);
        t.moved("c2", "src", Some("lib"));
        assert_eq!(t.list[0].spot.item[1], "src/a");
        t.moved("c1", "src", Some("lib"));
        assert_eq!(t.list[0].spot.item[1], "lib/a");
        t.moved("c1", "lib/a", None);
        assert_eq!(t.list[0].spot.item[0], "gone");
    }
}
