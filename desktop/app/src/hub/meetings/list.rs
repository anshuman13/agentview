// How the Meetings page draws: the list with its search field, filter and topics, and the shared header, row and section
// pieces the meeting, series and person views use.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::Input;
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};

use super::modes::Mode;
use super::rules::{MEETING_CHIPS, fold_label, has_recording, is_live_now, meeting_meta, starts};
use super::{ListRow, Meetings, View, topics};
use crate::hub::long::{card_row, in_column};
use crate::hub::menu::{self, Entry};
use crate::hub::now_ms;
use crate::hub::rows::{key, meeting_title};
use crate::hub::tasks::search::match_hits;
use crate::hub::time::{clock, week_day};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};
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

#[derive(Clone, Copy)]
enum Item {
    Topics,
    Label(usize),
    Row(usize, usize),
    // The parts of a topic's history: a label, a line and Show all.
    Past(usize),
    PastLine(usize, usize),
    PastAll(usize),
    NoneToday,
    NoMatch,
}

// Row `i` of the `n` rows in a card.
fn row_in_card(row: Stateful<Div>, i: usize, n: usize, c: &Colors) -> Div {
    card_row(row.into_any_element(), i == 0, i + 1 == n, Some(px(40.)), c)
}

impl Meetings {
    // A meeting row: the kept dot, the title with search hits, the time and a Live badge. When the
    // transcript has the words of the search, what was said stands under the title.
    pub fn meeting_row(&self, m: &Row, no_day: bool, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let k = key(m);
        let title = meeting_title(m);
        let words = if self.view == View::List {
            self.words(cx)
        } else {
            String::new()
        };
        let marked = |s: String| {
            let hits = if words.is_empty() {
                Vec::new()
            } else {
                match_hits(&s, &words)
            };
            let marks = char_ranges(&s, &hits, c.accent);
            StyledText::new(s).with_highlights(marks)
        };
        let said = self.heard_line(m, cx).map(|s| {
            // On one line, as the snippet can hold line breaks.
            let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
            div()
                .id(SharedString::from(format!("said-{k}")))
                .overflow_hidden()
                .text_ellipsis()
                .whitespace_nowrap()
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(marked(s))
        });
        let past = starts(m).is_some_and(|s| super::rules::ends(m).unwrap_or(s) <= now);
        let open = m.clone();
        let kept = has_recording(m) || !text(m, "notes").trim().is_empty();
        kit::row(SharedString::from(format!("meeting-{k}")), &c)
            .when(self.cursor.as_deref() == Some(k.as_str()), |d| {
                d.bg(c.list_focus_selected)
            })
            .child(
                div().flex().flex_none().w(px(14.)).justify_center().child(
                    div()
                        .flex_none()
                        .w(px(3.))
                        .h(px(22.))
                        .rounded_full()
                        .bg(if is_live_now(m, now) {
                            c.ok
                        } else if past {
                            c.border_strong
                        } else {
                            c.accent
                        }),
                ),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .child(
                        div()
                            .overflow_hidden()
                            .text_ellipsis()
                            .whitespace_nowrap()
                            .text_color(if past { c.fg } else { c.fg_strong })
                            .child(marked(title)),
                    )
                    .children(said),
            )
            .when(kept, |d| d.child(kit::icon("edit", px(13.), c.fg_muted)))
            .child(kit::meta(meeting_meta(m, now, no_day), c.fg_muted))
            .when(is_live_now(m, now), |d| d.child(kit::pill("Live", c.ok)))
            .child(menu::button(&format!("meeting-{k}"), self.meeting_menu(m, cx)))
            .on_click(cx.listener(move |p, _, window, cx| p.open_found(&open, window, cx)))
    }

    fn fold_row(&self, k: &str, rows: &[Row], no_day: bool, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let at = starts(&rows[0]).unwrap_or(0);
        let when = if no_day {
            clock(at)
        } else {
            format!("{}, {}", week_day(at, now_ms()), clock(at))
        };
        let open = self.folds.contains(k);
        let fold_key = k.to_string();
        let cursor = format!("fold:{k}");
        kit::row(SharedString::from(cursor.clone()), &c)
            .child(kit::icon(
                if open { "chevron-down" } else { "chevron-right" },
                px(14.),
                c.fg_muted,
            ))
            .child(div().flex_1().text_color(c.fg).child(fold_label(rows.len())))
            .child(kit::meta(when, c.fg_muted))
            .when(self.cursor.as_deref() == Some(cursor.as_str()), |d| {
                d.bg(c.list_focus_selected)
            })
            .on_click(cx.listener(move |p, _, _, cx| p.toggle_fold(fold_key.clone(), cx)))
    }

    // The tracked topics with how much is new on each, and the field that adds one.
    fn topics_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let list = &self.topics.list;
        let hub = self.hub.read(cx);
        let fresh = self.fresh.get((hub.stamp(), list.clone()), || {
            topics::fresh(list, hub.rows("meetings"), hub.rows("facts"), now_ms())
        });
        let chips: Vec<_> = list
            .iter()
            .zip(fresh.iter())
            .map(|(t, new)| {
                let on = self.topics.on.contains(&t.name);
                let label = match new {
                    0 => t.name.clone(),
                    n => format!("{} \u{b7} {n} new", t.name),
                };
                let (pick, gone) = (t.name.clone(), t.name.clone());
                div()
                    .flex()
                    .items_center()
                    .child(
                        kit::chip(SharedString::from(format!("topic-{}", t.name)), label, on, &c)
                            .on_click(cx.listener(move |p, _, _, cx| p.toggle_topic(&pick, cx))),
                    )
                    .child(
                        kit::icon_button(SharedString::from(format!("untrack-{}", t.name)), "close", &c).on_click(
                            cx.listener(move |p, _, _, cx| {
                                p.topics.remove(&gone);
                                cx.notify();
                            }),
                        ),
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

    // What narrows the list, and the way to follow a topic.
    fn filter_el(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let me = cx.entity();
        let chips = MEETING_CHIPS.iter().map(|chip| {
            let me = me.clone();
            Entry::toggle(*chip, self.chips.contains(chip), move |_, cx| {
                me.update(cx, |p, cx| p.toggle_chip(chip, cx));
            })
        });
        let mut entries: Vec<Entry> = chips.collect();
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
                kit::failed(format!("Transcripts were not searched: {e}"), Some(retry), &c)
            }))
    }

    fn label_el(&self, label: &str, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        header(label, &c).when(label.starts_with("Earlier"), |d| {
            d.child(
                Button::new("earlier-toggle")
                    .label(if self.earlier_open { "Hide" } else { "Show" })
                    .ghost()
                    .xsmall()
                    .on_click(cx.listener(|p, _, _, cx| {
                        p.earlier_open = !p.earlier_open;
                        cx.notify();
                    })),
            )
        })
    }

    fn list_el(&self, cx: &mut Context<Self>) -> List {
        let plain = self.plain(cx);
        let sections = self.rows(cx);
        let past = self.history(cx);
        let mut items: Vec<(Item, String, Option<FocusHandle>)> = vec![];
        if self.tracking || !self.topics.list.is_empty() {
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
        for (i, (label, rows)) in sections.iter().enumerate() {
            items.push((Item::Label(i), format!("label:{label}"), None));
            for (j, r) in rows.iter().enumerate() {
                let k = r.key();
                if self.cursor.as_ref() == Some(&k) {
                    cursor = Some(items.len());
                }
                items.push((Item::Row(i, j), k, None));
            }
            if rows.is_empty() && plain && label == "Today" {
                items.push((Item::NoneToday, "none-today".into(), None));
            }
        }
        if !plain && sections.is_empty() {
            items.push((Item::NoMatch, "no-match".into(), None));
        }
        let (items, rows): (Vec<Item>, Vec<_>) = items.into_iter().map(|(i, k, f)| (i, (k, f))).unzip();
        self.list.set(rows, cursor);
        self.list.view(cx.processor(move |p: &mut Self, i: usize, _, cx| {
            let c = Theme::of(cx).c;
            // The first group stands right under the header.
            let gap = if i == 0 { tokens::SPACE_4 } else { px(28.) };
            let el = match items[i] {
                Item::Topics => in_column(p.topics_el(cx), tokens::SPACE_4),
                Item::Label(i) => in_column(p.label_el(&sections[i].0, cx), gap),
                Item::Row(i, j) => {
                    let (label, rows) = &sections[i];
                    let today = label == "Today";
                    let row = match &rows[j] {
                        ListRow::One(m) => {
                            let row = row_in_card(p.meeting_row(m, !plain || today, cx), j, rows.len(), &c);
                            menu::on_right_click(&format!("meeting-{}", key(m)), row, p.meeting_menu(m, cx))
                        }
                        ListRow::Fold(k, rs) => {
                            row_in_card(p.fold_row(k, rs, today, cx), j, rows.len(), &c).into_any_element()
                        }
                    };
                    in_column(row, if j == 0 { tokens::SPACE_8 } else { px(0.) })
                }
                Item::Past(b) => p.card_label(&past[b], cx),
                Item::PastLine(b, j) => div().child(p.card_line(&past[b], j, cx)),
                Item::PastAll(b) => p.card_all(&past[b], cx),
                Item::NoneToday => in_column(kit::empty("No meetings today", &c), tokens::SPACE_8),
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
        let scroll = div()
            .id(if paged { "meeting-page" } else { "meeting-list" })
            .track_focus(&self.focus)
            .size_full()
            .on_action(cx.listener(Self::back_key))
            .when(paged, |d| d.key_context(super::PAGE_CONTEXT))
            .when(!paged, |d| {
                d.key_context(super::CONTEXT)
                    .on_action(cx.listener(Self::next_row))
                    .on_action(cx.listener(Self::prev_row))
                    .on_action(cx.listener(Self::open_row))
                    .on_action(cx.listener(Self::search_key))
            })
            .child(body);
        div()
            .id("meetings")
            .relative()
            .size_full()
            .on_action(cx.listener(|p, _: &gpui_kit::component::input::Escape, window, cx| p.back(window, cx)))
            .child(kit::noted(scroll, note))
    }
}
