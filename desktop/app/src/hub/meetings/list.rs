// How the Meetings page draws: the list with its search field, filter and topics, and the shared header, row and group
// pieces the meeting, series and person views use.
use std::rc::Rc;

use gpui_kit::component::input::Input;
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};

use super::decisions::who;
use super::groups::{When, join_url, outcome};
use super::modes::Mode;
use super::rules::{
    MEETING_CHIPS, display_name, fold_label, is_all_day, is_event, is_live_now, people_of, starts, time_span,
};
use super::{ListRow, Meetings, SearchMeetings, Section, View, topics};
use crate::hub::long::{card_row, in_column};
use crate::hub::rows::{key, meeting_title};
use crate::hub::tasks::search::match_hits;
use crate::theme::kit::Tip as _;
use crate::theme::menu::{self, Entry};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, keys, kit, tokens};
use crate::time::{clock, now_ms, week_day};
use crate::workspace::files::char_ranges;

pub fn header(label: impl Into<String>, c: &Colors) -> Div {
    kit::section(label.into(), c)
}

pub fn line(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    meta: Option<String>,
    c: &Colors,
) -> Stateful<Div> {
    icon_line(id, None, label, meta, c)
}

// A line that starts with an icon.
pub fn icon_line(
    id: impl Into<ElementId>,
    icon: Option<&str>,
    label: impl Into<SharedString>,
    meta: Option<String>,
    c: &Colors,
) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .items_center()
        .gap(tokens::SPACE_12)
        .min_h(px(36.))
        .px(tokens::SPACE_8)
        .py(tokens::SPACE_4)
        .rounded(tokens::R_DIALOG)
        .children(icon.map(|i| kit::icon(i, px(14.), c.fg_muted)))
        .child(div().flex_1().min_w_0().text_color(c.fg_strong).child(label.into()))
        .children(meta.filter(|m| !m.is_empty()).map(|m| kit::meta(m, c.fg_muted)))
}

pub fn muted(s: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .px(tokens::SPACE_8)
        .py(tokens::SPACE_4)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(s.into())
}

pub fn back_bar(label: &'static str, cx: &mut Context<Meetings>) -> Div {
    let c = Theme::of(cx).c;
    div().flex().child(
        kit::action("meetings-back", label, "arrow-left", &c)
            .ml(-tokens::SPACE_8)
            .on_click(cx.listener(|p, _, window, cx| p.back(window, cx))),
    )
}

// Back over a page's title, for its held header.
pub fn titled(back: Div, title: Div) -> Div {
    div().flex().flex_col().gap(tokens::SPACE_8).child(back).child(title)
}

// A row's text in full over a muted line, for pages where the text is what one reads.
pub fn wrapped(said: impl Into<SharedString>, under: Option<String>, c: &Colors) -> Div {
    div()
        .flex_1()
        .min_w_0()
        .child(div().text_color(c.fg_strong).child(said.into()))
        .children(under.filter(|u| !u.is_empty()).map(|u| {
            div()
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .truncate()
                .child(u)
        }))
}

// A row of a group's card, with the menu of what it is when it has one.
pub struct Part {
    row: Stateful<Div>,
    menu: Option<(String, Rc<Vec<Entry>>)>,
}

impl Part {
    pub fn plain(row: Stateful<Div>) -> Self {
        Self { row, menu: None }
    }

    pub fn with_menu(id: &str, row: Stateful<Div>, entries: Rc<Vec<Entry>>) -> Self {
        let row = row.group(kit::ROW_GROUP).child(menu::button(id, entries.clone()));
        Self {
            row,
            menu: Some((id.to_string(), entries)),
        }
    }

    // As row `i` of the `n` rows in the card.
    pub fn draw(self, i: usize, n: usize, c: &Colors) -> AnyElement {
        let row = card_row(self.row.into_any_element(), i == 0, i + 1 == n, Some(kit::ROW_PAD), c);
        match self.menu {
            Some((id, entries)) => menu::on_right_click(&id, row, entries),
            None => row.into_any_element(),
        }
    }
}

// A label over a card of rows.
pub fn group(head: Div, rows: Vec<Part>, c: &Colors) -> Div {
    let n = rows.len();
    let rows = rows.into_iter().enumerate().map(|(i, r)| r.draw(i, n, c));
    kit::group(head, div().children(rows))
}

// Where a meeting's row stands, which says what its muted line has.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Place {
    // In Now and next: who is in it, and Join, filled on one row only.
    Now { filled: bool },
    // Under a label with its day: what came out of it.
    Day,
    // Anywhere else: its day too.
    Other,
}

#[derive(Clone, Copy)]
enum Item {
    Loading,
    Topics,
    // The heading over the days behind.
    Earlier,
    Label(usize),
    Row(usize, usize),
    // The parts of a topic's history: a label, a line and Show all.
    Past(usize),
    PastLine(usize, usize),
    PastAll(usize),
    Nothing,
    NoMatch,
}

impl Meetings {
    // A row the arrows reach. On the list they move its cursor instead.
    pub(super) fn stop(&self, row: Stateful<Div>, cx: &App) -> Stateful<Div> {
        if self.view == View::List {
            row
        } else {
            kit::stop(row, &Theme::of(cx).c, cx)
        }
    }

    // The first rows of a group on a page, with the line that shows the rest.
    pub(super) fn folded(&self, name: &'static str, mut rows: Vec<Part>, cx: &mut Context<Self>) -> Vec<Part> {
        let n = rows.len();
        if n > kit::FOLD && !self.opened.contains(name) {
            rows.truncate(kit::FOLD);
            rows.push(Part::plain(self.all_row(name, n, cx)));
        }
        rows
    }

    pub(super) fn all_row(&self, name: &str, n: usize, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let row = kit::show_all(SharedString::from(format!("all-{name}")), n, &c).pl(kit::ROW_PAD);
        let name = name.to_string();
        self.stop(row, cx).on_click(cx.listener(move |p, _, _, cx| {
            p.opened.insert(name.clone());
            cx.notify();
        }))
    }

    // A meeting row: the title with search hits, Live while it runs, and the time. Under the title stands what was said
    // when the transcript has the words of the search, else what fits its place.
    pub fn meeting_row(&self, m: &Row, place: Place, cx: &mut Context<Self>) -> Part {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let k = key(m);
        let words = if self.view == View::List {
            self.words(cx)
        } else {
            String::new()
        };
        let marked = |s: String| {
            let marks = char_ranges(&s, &match_hits(&s, &words), c.accent);
            StyledText::new(s).with_highlights(marks)
        };
        let chosen = self.view == View::List && self.cursor.as_deref() == Some(k.as_str());
        let title: kit::Title = if words.is_empty() {
            meeting_title(m).into()
        } else {
            marked(meeting_title(m)).into()
        };
        let made = outcome(m, self.counts(cx).get(&k).copied().unwrap_or_default());
        // A flight or a day out of office is no meeting that runs.
        let live = is_live_now(m, now) && !is_all_day(m) && !is_event(m);
        let soon = matches!(place, Place::Now { .. });
        let under = match place {
            // Join and the time take the right, so Live stands with the names.
            Place::Now { .. } => {
                let names: Vec<String> = people_of(m).iter().map(|p| display_name(p)).collect();
                let live = if live { "Live" } else { "" };
                vec![live.to_string(), who(&names), text(m, "room").to_string()]
            }
            Place::Day => vec![made],
            Place::Other => vec![starts(m).map(|s| week_day(s, now)).unwrap_or_default(), made],
        };
        let under: Vec<String> = under.into_iter().filter(|s| !s.is_empty()).collect();
        let lines = match self.heard_line(m, cx) {
            // On one line, as the snippet can hold line breaks.
            Some(said) => {
                let said = said.split_whitespace().collect::<Vec<_>>().join(" ");
                let said = div()
                    .truncate()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(marked(said));
                div().flex_1().min_w_0().child(kit::lines(title, None, &c)).child(said)
            }
            None => kit::lines(title, Some(under.join(" \u{b7} ")), &c),
        };
        let join = match place {
            Place::Now { filled } => join_url(m, now).map(|url| (filled, url)),
            Place::Day | Place::Other => None,
        };
        let join = join.map(|(filled, url)| {
            let id = SharedString::from(format!("join-{k}"));
            let button = if filled {
                kit::primary(id, "Join", "play", &c)
            } else {
                kit::button(id, "Join", &c)
            };
            button.on_click(move |_, _, cx| {
                cx.stop_propagation();
                cx.open_url(&url);
            })
        });
        let open = m.clone();
        let row = self
            .stop(kit::row(SharedString::from(format!("meeting-{k}")), &c), cx)
            .when(chosen, |d| kit::at(d, Some(&self.focus), &c))
            .child(lines)
            .when(live && !soon, |d| d.child(kit::pill("Live", c.ok)))
            .children(join)
            .child(kit::end(time_span(m), c.fg_muted))
            .on_click(cx.listener(move |p, _, window, cx| p.open_found(&open, window, cx)));
        Part::with_menu(&format!("meeting-{k}"), row, self.meeting_menu(m, cx))
    }

    fn fold_row(&self, k: &str, rows: &[Row], cx: &mut Context<Self>) -> Part {
        let c = Theme::of(cx).c;
        let open = self.folds.contains(k);
        let fold_key = k.to_string();
        let cursor = format!("fold:{k}");
        // The chevron takes the place of the other rows' menu, so the times line up.
        let chevron = kit::icon(if open { "chevron-down" } else { "chevron-right" }, px(14.), c.fg_muted);
        let row = kit::row(SharedString::from(cursor.clone()), &c)
            .when(self.cursor.as_deref() == Some(cursor.as_str()), |d| {
                kit::at(d, Some(&self.focus), &c)
            })
            .child(div().flex_1().text_color(c.fg_muted).child(fold_label(rows.len())))
            .child(kit::end(starts(&rows[0]).map(clock).unwrap_or_default(), c.fg_muted))
            .child(div().flex().flex_none().w(px(20.)).justify_center().child(chevron))
            .on_click(cx.listener(move |p, _, _, cx| p.toggle_fold(fold_key.clone(), cx)));
        Part::plain(row)
    }

    // The topics that narrow the list now, and the field that adds one.
    fn topics_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let chips: Vec<_> = self
            .topics
            .on
            .iter()
            .map(|name| {
                let (off, gone) = (name.clone(), name.clone());
                div()
                    .flex()
                    .items_center()
                    .child(
                        kit::chip(SharedString::from(format!("topic-{name}")), name.clone(), true, &c)
                            .on_click(cx.listener(move |p, _, _, cx| p.toggle_topic(&off, cx))),
                    )
                    .child(
                        kit::icon_button(SharedString::from(format!("untrack-{name}")), "close", &c)
                            .tip("Stop tracking")
                            .on_click(cx.listener(move |p, _, _, cx| {
                                p.topics.remove(&gone);
                                cx.notify();
                            })),
                    )
            })
            .collect();
        let add = self.tracking.then(|| {
            kit::field(&c)
                .w(px(220.))
                .child(div().flex_1().child(Input::new(&self.topic).appearance(false)))
        });
        div()
            .flex()
            .flex_wrap()
            .items_center()
            .gap(tokens::SPACE_6)
            .children(chips)
            .children(add)
    }

    // What narrows the list: the filters, the tracked topics with how much is new on each, and the way to track one.
    fn filter_el(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let list = &self.topics.list;
        let hub = self.hub.read(cx);
        let fresh = self.fresh.get((hub.stamp(), list.clone()), || {
            topics::fresh(list, hub.rows("meetings"), hub.rows("facts"), now_ms())
        });
        let me = cx.entity();
        let chips = MEETING_CHIPS.iter().copied().map(|chip| {
            let me = me.clone();
            Entry::toggle(chip, self.chips.contains(&chip), move |_, cx| {
                me.update(cx, |p, cx| p.toggle_chip(chip, cx));
            })
        });
        let topics = list.iter().zip(fresh.iter()).map(|(t, new)| {
            let label = match new {
                0 => t.name.clone(),
                n => format!("{} \u{b7} {n} new", t.name),
            };
            let (me, name) = (me.clone(), t.name.clone());
            Entry::toggle(label, self.topics.on.contains(&t.name), move |_, cx| {
                me.update(cx, |p, cx| p.toggle_topic(&name, cx));
            })
        });
        let mut entries: Vec<Entry> = chips.chain(topics).collect();
        entries.push(Entry::new("Track a topic", "add", move |window, cx| {
            me.update(cx, |p, cx| {
                if !p.tracking {
                    p.track(window, cx);
                }
            });
        }));
        menu::filter("meetings-filter", entries)
    }

    fn list_head(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .child(self.title_el(cx))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .child(kit::search(&self.search, &c))
                    .child(self.filter_el(cx)),
            )
            .children(self.heard.read(cx).failed.clone().map(|e| {
                let again = |p: &mut Self, _: &ClickEvent, _: &mut Window, cx: &mut Context<Self>| {
                    p.heard.update(cx, crate::hub::heard::Heard::again);
                };
                let retry = kit::button("heard-retry", "Retry", &c).on_click(cx.listener(again));
                kit::failed(format!("Could not search the transcripts: {e}"), Some(retry), &c)
            }))
    }

    fn list_el(&self, cx: &mut Context<Self>) -> List {
        let plain = self.plain(cx);
        let sections = self.rows(cx);
        let past = self.history(cx);
        let mut items: Vec<(Item, String, Option<FocusHandle>)> = vec![];
        if self.tracking || !self.topics.on.is_empty() {
            let field = self.tracking.then(|| self.topic.focus_handle(cx));
            items.push((Item::Topics, "topics".into(), field));
        }
        for (i, b) in past.iter().enumerate() {
            let shown = self.shown_of(b);
            items.push((Item::Past(i), format!("past:{}", b.label), None));
            items.extend((0..shown).map(|j| (Item::PastLine(i, j), format!("past:{}:{j}", b.label), None)));
            if shown < b.lines.len() {
                items.push((Item::PastAll(i), format!("past-all:{}", b.label), None));
            }
        }
        let mut cursor = None;
        for (i, s) in sections.iter().enumerate() {
            // Alone, the days behind need no heading.
            if s.when == When::Earlier && i > 0 && sections[i - 1].when != When::Earlier {
                items.push((Item::Earlier, "earlier".into(), None));
            }
            items.push((Item::Label(i), format!("label:{}", s.label), None));
            for (j, r) in s.rows.iter().enumerate() {
                let k = r.key();
                if self.cursor.as_ref() == Some(&k) {
                    cursor = Some(items.len());
                }
                items.push((Item::Row(i, j), k, None));
            }
        }
        if !self.hub.read(cx).tables.contains_key("meetings") {
            items.push((Item::Loading, "loading".into(), None));
        } else if sections.is_empty() {
            let (item, k) = if plain {
                (Item::Nothing, "nothing")
            } else {
                (Item::NoMatch, "no-match")
            };
            items.push((item, k.into(), None));
        }
        let (items, rows): (Vec<Item>, Vec<_>) = items.into_iter().map(|(i, k, f)| (i, (k, f))).unzip();
        self.list.set(rows, cursor);
        self.list.view(cx.processor(move |p: &mut Self, i: usize, _, cx| {
            let c = Theme::of(cx).c;
            // The first group stands right under the header.
            let gap = if i == 0 { tokens::SPACE_4 } else { px(28.) };
            let el = match items[i] {
                Item::Loading => in_column(kit::loading("meetings-loading", 5), gap),
                Item::Topics => in_column(p.topics_el(cx), tokens::SPACE_4),
                Item::Earlier => in_column(header("Earlier", &c).text_color(c.fg_strong), gap),
                Item::Label(s) => {
                    let under = i > 0 && matches!(items[i - 1], Item::Earlier);
                    in_column(
                        header(sections[s].label.clone(), &c),
                        if under { tokens::SPACE_4 } else { gap },
                    )
                }
                Item::Row(s, j) => {
                    let Section { when, rows, .. } = &sections[s];
                    let row = match &rows[j] {
                        ListRow::One(m) if *when == When::Now => {
                            // The latest that can be joined has the filled button, as on Home.
                            let now = now_ms();
                            let of = |r: &ListRow| matches!(r, ListRow::One(m) if join_url(m, now).is_some());
                            let filled = rows.iter().rposition(of) == Some(j);
                            p.meeting_row(m, Place::Now { filled }, cx)
                        }
                        ListRow::One(m) => p.meeting_row(m, Place::Day, cx),
                        ListRow::Fold(k, rs) => p.fold_row(k, rs, cx),
                    };
                    let above = if j == 0 { tokens::SPACE_8 } else { px(0.) };
                    in_column(row.draw(j, rows.len(), &c), above)
                }
                Item::Past(b) => p.card_label(&past[b], cx),
                Item::PastLine(b, j) => div().child(p.card_line(&past[b], j, cx)),
                Item::PastAll(b) => p.card_all(&past[b], cx),
                Item::Nothing => {
                    let text = "The meetings of your calendar show here, with what was decided in them.";
                    in_column(p.hub.read(cx).empty_state("calendar", "No meetings", text, &c), gap)
                }
                Item::NoMatch => {
                    let hint = if p.query(cx).is_empty() {
                        "Try fewer filters"
                    } else {
                        "Search covers titles, people, notes, summaries, decisions and transcripts"
                    };
                    in_column(kit::empty(format!("No meetings match. {hint}"), &c), gap)
                }
            };
            el.when(i + 1 == items.len(), |d| d.pb(px(48.))).into_any_element()
        }))
    }
}

impl Render for Meetings {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let body = match self.view.clone() {
            View::List if self.mode == Mode::Log => self.log_view(cx).into_any_element(),
            View::List if self.mode == Mode::Week => self.week_view(cx).into_any_element(),
            View::List if self.mode == Mode::Load => self.load_view(cx).into_any_element(),
            View::List => kit::held(self.list_head(cx), self.list_el(cx)).into_any_element(),
            View::Meeting(k) => match self.find(&k, cx) {
                Some(m) => self.page_list(m, cx).into_any_element(),
                None => {
                    let gone = muted("This meeting is gone", &c);
                    let page = kit::page("meeting-gone", kit::body().child(gone));
                    kit::held(back_bar(self.back_label(), cx), page).into_any_element()
                }
            },
            View::Series { profile, title } => self.series_list(profile, title, cx).into_any_element(),
            View::Person(name) => self.person_list(name, cx).into_any_element(),
        };
        let close = cx.listener(|p, undo: &bool, _, cx| p.close_note(*undo, cx));
        let note = self.note.el("meetings-note", close, &c);
        let paged = !matches!(self.view, View::List);
        let page = div().id(if paged { "meeting-page" } else { "meeting-list" });
        let page = if paged {
            // The transcript's search is the only one here.
            keys::over(page, super::PAGE_CONTEXT, None).on_action(cx.listener(|p, _: &SearchMeetings, window, cx| {
                keys::find(&p.transcript_query, window, cx);
            }))
        } else {
            page.key_context(super::CONTEXT)
                .on_action(cx.listener(Self::next_row))
                .on_action(cx.listener(Self::prev_row))
                .on_action(cx.listener(Self::open_row))
                .on_action(cx.listener(Self::search_key))
        };
        let page = page
            .track_focus(&self.focus)
            .size_full()
            .on_action(cx.listener(Self::back_key))
            .child(body);
        div()
            .id("meetings")
            .relative()
            .size_full()
            .on_action(cx.listener(|p, _: &gpui_kit::component::input::Escape, window, cx| p.escape(window, cx)))
            .child(kit::noted(page, note))
    }
}
