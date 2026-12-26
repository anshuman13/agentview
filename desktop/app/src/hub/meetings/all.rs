// All meetings: one search over the names, the people and the words that were said, one filter, and the months with the
// newest two open. A meeting that was found by what was said opens the page with those lines.
use std::collections::HashMap;
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::Row;

use super::dates::{Dated as Picked, DatesDialog};
use super::find::{Hit, MONTHS, Month, Show, Why, find, fold_label, held, keep, long_day, months};
use super::frame::{Dated, dated, day_at_end, marked, month_head, two_lines, under_title};
use super::rules::{first_name, starts};
use super::{Meetings, View};
use crate::hub::heard::{Heard, Spot};
use crate::hub::long::in_text;
use crate::hub::memo::Memo;
use crate::hub::rows::{key, meeting_title};
use crate::hub::tasks::search::parse_query;
use crate::theme::menu::{self, Entry};
use crate::theme::press::{Look, press};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};
use crate::time::now_ms;

const GAP: Pixels = px(22.);
const NAME_W: Pixels = px(64.);

// What the page shows: the months, or what the words found.
pub enum Found {
    Months(Vec<Month<Row>>),
    Hits(Vec<Hit>),
}

type Shown = ((u64, i64), String, Show, usize);

#[derive(Default)]
pub struct AllMeetings {
    pub show: Show,
    found: Memo<Shown, Found>,
    // Where the words of a search were said, for the pages that were opened from it.
    said: HashMap<String, (String, Spot)>,
    // The calendar of Choose dates while it is open.
    pub dating: Option<(Entity<DatesDialog>, Subscription)>,
}

#[derive(Clone, Copy)]
enum Item {
    Dated(Dated),
    Hit(usize),
    Asking,
    Failed,
    Loading,
    Nothing,
}

impl Meetings {
    pub(super) fn query(&self, cx: &App) -> String {
        self.search.read(cx).value().trim().to_string()
    }

    // The search's plain words, without its @people.
    pub(super) fn words(&self, cx: &App) -> String {
        parse_query(&self.query(cx)).words.join(" ")
    }

    // Opens the page with nothing typed or chosen.
    pub fn open_all(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.all.show = Show::All;
        self.search.update(cx, |i, cx| i.set_value("", window, cx));
        self.go(View::All, window, cx);
        self.search.update(cx, |i, cx| i.focus(window, cx));
    }

    // The search or the filter changed: the page is at its top, with the first months open.
    pub(super) fn narrowed(&mut self, cx: &mut Context<Self>) {
        self.opened.clear();
        self.page.top();
        let (words, span) = (self.words(cx), self.all.show.span(now_ms()));
        self.heard.update(cx, |h, cx| h.ask(words, span, cx));
        cx.notify();
    }

    fn set_show(&mut self, show: Show, cx: &mut Context<Self>) {
        self.all.show = show;
        self.narrowed(cx);
    }

    // How many months show; each press of the fold adds one.
    pub(super) fn months_open(&self) -> usize {
        MONTHS + self.opened.iter().filter(|k| k.starts_with("month:")).count()
    }

    pub(super) fn open_month(&mut self, cx: &mut Context<Self>) {
        self.opened.insert(format!("month:{}", self.months_open()));
        cx.notify();
    }

    pub(super) fn found(&self, cx: &App) -> Rc<Found> {
        let hub = self.hub.read(cx);
        let (query, show) = (self.query(cx), self.all.show);
        let hits = self.heard.read(cx).hits(&self.words(cx));
        self.all.found.get((hub.stamp(), query.clone(), show, hits.len()), || {
            let (meetings, items, now) = (hub.rows("meetings"), hub.rows("items"), now_ms());
            if query.is_empty() {
                let rows = keep(held(meetings, now), items, show, now);
                return Found::Months(months(rows, |m| starts(m).unwrap_or(0), now));
            }
            let q = parse_query(&query);
            let words: Vec<String> = q.words.into_iter().chain(q.tags).collect();
            let at = hits.iter().filter_map(|h| Some((h.meeting.clone(), h.spot.clone()?)));
            Found::Hits(find(meetings, items, show, (&words, &q.people), &at.collect(), now))
        })
    }

    fn filter_el(&self, c: &Colors, cx: &mut Context<Self>) -> impl IntoElement {
        let (me, now) = (cx.entity(), self.all.show);
        let entry = |show: Show, label: &str| {
            let me = me.clone();
            let icon = if now == show { "check" } else { "blank" };
            Entry::new(label.to_string(), icon, move |_, cx| {
                me.update(cx, |p, cx| p.set_show(show, cx));
            })
        };
        let dates = me.clone();
        let icon = if matches!(now, Show::Dates(..)) {
            "check"
        } else {
            "blank"
        };
        let entries = vec![
            entry(Show::All, "All"),
            entry(Show::Approve, "With tasks to approve"),
            entry(Show::NoSummary, "Without a summary"),
            entry(Show::Month, "This month").apart(),
            entry(Show::Year, "This year"),
            Entry::new("Choose dates", icon, move |window, cx| {
                dates.update(cx, |p, cx| p.choose_dates(window, cx));
            }),
        ];
        menu::select("meetings-filter", now.label(now_ms()), Rc::new(entries), c)
    }

    fn choose_dates(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let dialog = cx.new(|cx| DatesDialog::new(window, cx));
        let sub = cx.subscribe(&dialog, |p, _, picked: &Picked, cx| {
            p.all.dating = None;
            if let Some((from, to)) = picked.0 {
                p.set_show(Show::Dates(from, to), cx);
            }
            cx.notify();
        });
        self.all.dating = Some((dialog, sub));
        cx.notify();
    }

    fn all_items(&self, found: &Found, cx: &App) -> Vec<(Item, String)> {
        let hub = self.hub.read(cx);
        if hub.reading() || !hub.tables.contains_key("meetings") {
            return vec![(Item::Loading, "loading".into())];
        }
        let heard = self.heard.read(cx);
        let failed = heard.failed.is_some();
        let words = self.words(cx);
        let asking = !failed && !words.is_empty() && !heard.answered(&words, self.all.show.span(now_ms()));
        let mut out: Vec<(Item, String)> = match found {
            Found::Months(months) => dated(months, self.months_open(), key)
                .into_iter()
                .map(|(d, k)| (Item::Dated(d), k))
                .collect(),
            Found::Hits(hits) => {
                let rows = hits.iter().enumerate();
                rows.map(|(i, h)| (Item::Hit(i), format!("hit:{}", key(&h.meeting))))
                    .collect()
            }
        };
        if out.is_empty() && !asking && !failed {
            out.push((Item::Nothing, "nothing".into()));
        }
        if asking {
            out.push((Item::Asking, "asking".into()));
        }
        if failed && !words.is_empty() {
            out.insert(0, (Item::Failed, "failed".into()));
        }
        out
    }

    pub(super) fn all_page(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let fields = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .child(kit::search(&self.search, &c).flex_1().border_color(c.border_card))
            .child(self.filter_el(&c, cx));
        let found = self.found(cx);
        let (items, keys): (Vec<Item>, Vec<String>) = self.all_items(&found, cx).into_iter().unzip();
        self.page.set(keys.into_iter().map(|k| (k, None)).collect(), None);
        let words = self.words(cx);
        let list = self.page.view(cx.processor(move |p: &mut Self, i: usize, _, cx| {
            let c = Theme::of(cx).c;
            let first = if i == 0 { tokens::SPACE_8 } else { px(0.) };
            let el = match items[i] {
                Item::Loading => in_text(kit::loading("meetings-all-loading", 5), first),
                Item::Dated(d) => {
                    let Found::Months(months) = &*found else {
                        return div().into_any_element();
                    };
                    p.dated_el(months, d, i == 0, meeting_title, cx)
                }
                Item::Hit(j) => {
                    let Found::Hits(hits) = &*found else {
                        return div().into_any_element();
                    };
                    in_text(p.hit_el(&hits[j], &words, cx), first)
                }
                Item::Asking => in_text(under_title("Searching what was said\u{2026}", &c).py(px(10.)), first),
                Item::Failed => in_text(p.unheard_el(cx), first),
                Item::Nothing => in_text(p.nothing_el(cx), first),
            };
            el.when(i + 1 == items.len(), |d| d.pb(px(48.))).into_any_element()
        }));
        self.framed(None, self.under_fields(fields, list, &c), cx)
    }

    // One row of a list by month, where `says` is what a meeting's row says.
    pub(super) fn dated_el(
        &self,
        months: &[Month<Row>],
        at: Dated,
        first: bool,
        says: fn(&Row) -> String,
        cx: &mut Context<Self>,
    ) -> Div {
        let c = Theme::of(cx).c;
        match at {
            Dated::Month(m) => in_text(
                month_head(&months[m].label, &c),
                if first { tokens::SPACE_8 } else { GAP },
            ),
            Dated::Row(m, j) => {
                let row = &months[m].rows[j];
                in_text(self.day_row(row, says(row), cx), px(0.))
            }
            Dated::Fold => {
                let label = fold_label(months, self.months_open()).unwrap_or_default();
                in_text(
                    self.fold_line("meetings-older", label, |p, _, cx| p.open_month(cx), cx),
                    px(0.),
                )
            }
        }
    }

    fn hit_el(&self, hit: &Hit, words: &str, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let (m, why) = (&hit.meeting, hit.why.clone());
        let line = marked(&why.line(), if hit.why == Why::Name { "" } else { words }, &c);
        let line = div().truncate().child(line).into_any_element();
        let (id, to, said) = (format!("found-{}", key(m)), m.clone(), words.to_string());
        let row = two_lines(id.clone(), kit::cut(meeting_title(m)), Some(line), &c);
        let row = kit::stop(row, &c, cx)
            .cursor_pointer()
            .hover(|d| d.bg(c.list_hover))
            .child(day_at_end(m, &c))
            .on_click(cx.listener(move |p, _, window, cx| match &why {
                Why::Said(spot) => {
                    p.all.said.insert(key(&to), (said.clone(), spot.clone()));
                    p.go(View::Said(key(&to)), window, cx);
                }
                _ => p.open_meeting(&to, window, cx),
            }));
        menu::on_right_click(&id, row, self.meeting_menu(m, cx)).into_any_element()
    }

    fn unheard_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let why = self.heard.read(cx).failed.clone().unwrap_or_default();
        let retry = kit::button("heard-retry", "Retry", &c)
            .on_click(cx.listener(|p, _, _, cx| p.heard.update(cx, Heard::again)));
        kit::failed(format!("Could not search what was said: {why}"), Some(retry), &c).mb(tokens::SPACE_8)
    }

    // Says where it looked, and offers all months when the filter left some out.
    fn nothing_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let (show, query) = (self.all.show, self.query(cx));
        let words: Vec<String> = query.split_whitespace().map(str::to_string).collect();
        if words.is_empty() && show == Show::All {
            let text = "The meetings of your calendar show here once they have begun.";
            return self.hub.read(cx).empty_state("calendar", "No meetings yet", text, &c);
        }
        let all = (show != Show::All).then(|| {
            let label = if words.is_empty() {
                "Show all"
            } else {
                "Search all months"
            };
            press(
                "meetings-all-months",
                label,
                Look::Outlined,
                false,
                &c,
                cx,
                |p, _, cx| {
                    p.set_show(Show::All, cx);
                },
            )
        });
        let clear = (!words.is_empty()).then(|| {
            press(
                "meetings-clear",
                "Clear",
                Look::Plain,
                false,
                &c,
                cx,
                |p, window, cx| {
                    p.all.show = Show::All;
                    p.search.update(cx, |i, cx| i.set_value("", window, cx));
                    p.narrowed(cx);
                },
            )
        });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .pt(tokens::SPACE_8)
            .child(div().text_color(c.fg).child(show.nothing(&words, now_ms())))
            .child(div().flex().gap(tokens::SPACE_8).children(all).children(clear))
    }

    pub(super) fn was_said(&self, k: &str) -> bool {
        self.all.said.contains_key(k)
    }

    // The place in a meeting where the words were said.
    pub(super) fn said_page(&self, k: &str, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let (Some(m), Some((words, spot))) = (self.find(k, cx), self.all.said.get(k)) else {
            let gone = in_text(under_title("This meeting is gone", &c), px(32.));
            return self.framed(None, gone, cx);
        };
        let lines =
            spot.lines.iter().enumerate().map(|(i, (who, said))| {
                let here = i == spot.at;
                let name = (!who.is_empty()).then(|| {
                    div()
                        .flex_none()
                        .w(NAME_W)
                        .truncate()
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(c.fg_strong)
                        .child(first_name(who))
                });
                div()
                    .flex()
                    .gap(px(14.))
                    .mx(-px(10.))
                    .px(px(10.))
                    .py(px(7.))
                    .when(here, |d| d.bg(c.list_selected).rounded(tokens::R_CONTROL))
                    .children(name)
                    .child(div().flex_1().min_w_0().text_color(c.fg).child(marked(
                        said,
                        if here { words } else { "" },
                        &c,
                    )))
            });
        let day = starts(&m).map(|s| long_day(s, now_ms())).unwrap_or_default();
        let page = div()
            .child(kit::title(meeting_title(&m), &c).mb(tokens::SPACE_8))
            .child(under_title(format!("{day}, where \"{words}\" was mentioned"), &c).mb(GAP))
            .children(lines);
        let (to, at) = (k.to_string(), words.clone());
        let open = kit::button("said-open", "Open the meeting", &c).on_click(cx.listener(move |p, _, window, cx| {
            p.open_at(to.clone(), Some(at.clone()), window, cx);
        }));
        let page = kit::page("meeting-said", in_text(page, px(32.)).pb(px(48.)));
        self.framed(Some(open.into_any_element()), page, cx)
    }

    // What the page lists, for the test bridge.
    pub(super) fn all_state(&self, cx: &App) -> Vec<String> {
        match &*self.found(cx) {
            Found::Months(months) => {
                let open = months.iter().take(self.months_open());
                open.flat_map(|m| std::iter::once(m.label.clone()).chain(m.rows.iter().map(meeting_title)))
                    .collect()
            }
            Found::Hits(hits) => hits
                .iter()
                .map(|h| format!("{} | {}", meeting_title(&h.meeting), h.why.line()))
                .collect(),
        }
    }
}
