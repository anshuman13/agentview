// A meeting that comes back, on one page: how often and with whom, what is still to do, what was decided last and the way
// to all its meetings.
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::Row;

use super::decisions::decided_in;
use super::find::{Month, SERIES_ROWS, Todo, about, held, months, rhythm, todos};
use super::frame::{dated, section, under_title};
use super::rules::{next_in_series, series_meetings, starts};
use super::{Meetings, View};
use crate::hub::home::OpenTask;
use crate::hub::long::in_text;
use crate::hub::rows::{key, meeting_title};
use crate::theme::{Theme, kit, tokens};
use crate::time::now_ms;

pub struct Series {
    // The ones held, newest first.
    members: Vec<Row>,
    next: Option<Row>,
    rhythm: String,
    todos: Vec<Todo>,
    // The newest that decided something, each by its place in the log.
    decided: Vec<usize>,
}

impl Meetings {
    fn series_of(&self, profile: &str, title: &str, cx: &App) -> Rc<Series> {
        let at = (self.hub.read(cx).stamp(), profile.to_string(), title.to_string());
        self.series.get(at, || {
            let (meetings, now) = (self.meetings(cx), now_ms());
            let members = series_meetings(&held(meetings, now), profile, title, now);
            // One that was held once and comes back has no series among the held.
            let members = if members.is_empty() {
                series_meetings(meetings, profile, title, now)
            } else {
                members
            };
            let next = next_in_series(meetings, profile, title, now);
            let mut decided: Vec<usize> = decided_in(&self.log(cx).groups, &members)
                .into_iter()
                .map(|(g, _)| g)
                .collect();
            decided.dedup();
            decided.truncate(SERIES_ROWS);
            Series {
                rhythm: rhythm(&members, next.as_ref()),
                todos: todos(&members, self.items(cx)),
                decided,
                next,
                members,
            }
        })
    }

    pub(super) fn series_name(&self, profile: &str, title: &str, cx: &App) -> String {
        let s = self.series_of(profile, title, cx);
        s.members
            .first()
            .or(s.next.as_ref())
            .map(meeting_title)
            .unwrap_or_default()
    }

    pub(super) fn series_page(&self, profile: &str, title: &str, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let s = self.series_of(profile, title, cx);
        if s.members.is_empty() && s.next.is_none() {
            return self.framed(
                None,
                in_text(under_title("This meeting is gone", &c), tokens::SPACE_32),
                cx,
            );
        }
        let next = s.next.clone().map(|n| {
            kit::button("open-next", "Open the next one", &c)
                .on_click(cx.listener(move |p, _, window, cx| p.open_meeting(&n, window, cx)))
                .into_any_element()
        });
        let to_do: Vec<_> = s
            .todos
            .iter()
            .enumerate()
            .map(|(i, t)| self.todo_el(i, t, cx))
            .collect();
        let log = self.log(cx);
        let decided: Vec<_> = s
            .decided
            .iter()
            .filter_map(|g| log.groups.get(*g))
            .map(|g| self.decision_el(g, 0, "", false, cx))
            .collect();
        let all = (!s.members.is_empty()).then(|| {
            let to = View::Occurrences {
                profile: profile.to_string(),
                title: title.to_string(),
            };
            self.fold_line(
                "series-all",
                "All its meetings",
                move |p, window, cx| p.go(to.clone(), window, cx),
                cx,
            )
        });
        let part = |label: &'static str, rows: Vec<AnyElement>| {
            (!rows.is_empty()).then(|| div().mt(tokens::SPACE_24).child(section(label, &c)).children(rows))
        };
        let page = div()
            .child(kit::item_title(self.series_name(profile, title, cx), &c).mb(tokens::SPACE_8))
            .child(under_title(s.rhythm.clone(), &c))
            .children(part("Still to do", to_do))
            .children(part("Decided", decided))
            .child(div().mt(tokens::SPACE_4).children(all));
        self.framed(
            next,
            kit::page("meeting-series", in_text(page, tokens::SPACE_32).pb(tokens::SPACE_48)),
            cx,
        )
    }

    fn todo_el(&self, i: usize, t: &Todo, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let lead = match &t.task {
            Some(r) => self
                .done_check(&format!("series-{}", key(r)), r, &c, cx)
                .into_any_element(),
            None => kit::check(false, &c).into_any_element(),
        };
        let (task, of) = (t.task.clone(), t.meeting.clone());
        let row = div()
            .id(("series-todo", i))
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .mx(-tokens::SPACE_8)
            .px(tokens::SPACE_8)
            .py(tokens::SPACE_8)
            .border_b_1()
            .border_color(c.border)
            .cursor_pointer()
            .hover(|d| d.bg(c.list_hover))
            .child(lead)
            .child(kit::cut(t.text.clone()).flex_1().min_w_0().text_color(c.fg_strong))
            .child(div().flex_none().text_color(c.fg_muted).child(t.who.clone()));
        kit::stop(row, &c, cx)
            .on_click(cx.listener(move |p, _, window, cx| match &task {
                Some(r) => cx.emit(OpenTask(r.clone())),
                None => p.open_meeting(&of, window, cx),
            }))
            .into_any_element()
    }

    // Its meetings by month, each with a line on what it was about.
    pub(super) fn occurrences_page(&self, profile: &str, title: &str, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let s = self.series_of(profile, title, cx);
        let months: Vec<Month<Row>> = months(s.members.iter().cloned(), |m| starts(m).unwrap_or(0), now_ms());
        let (items, mut keys): (Vec<_>, Vec<String>) = dated(&months, self.months_open(), key).into_iter().unzip();
        keys.insert(0, "title".into());
        self.page.set(keys.into_iter().map(|k| (k, None)).collect(), None);
        let list = self.page.view(cx.processor(move |p: &mut Self, i: usize, _, cx| {
            let el = match i.checked_sub(1) {
                None => in_text(kit::item_title("Its meetings", &c), tokens::SPACE_32),
                Some(j) => p.dated_el(&months, items[j], j == 0, about, cx),
            };
            el.when(i == items.len(), |d| d.pb(tokens::SPACE_48)).into_any_element()
        }));
        self.framed(None, list, cx)
    }
}
