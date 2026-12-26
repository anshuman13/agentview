// The Decisions pages: the five meetings that decided something last, all decisions by month with a search, and a
// decision that was changed later.
use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};

use super::decisions::{Group, Newer, Said, said_key};
use super::find::{Latest, Month, fold_label, held, latest, long_day, months};
use super::frame::{Dated, dated, day_at_end, marked, section, two_lines, under_title};
use super::rules::starts;
use super::{Meetings, View};
use crate::hub::long::in_text;
use crate::hub::rows::{key, meeting_title};
use crate::theme::menu;
use crate::theme::press::{edged, press};
use crate::theme::{Theme, kit, tokens};
use crate::time::now_ms;

// A decision by its place: the meeting in the log and the line in it.
type At = (usize, usize);

pub(super) fn search_field(window: &mut Window, cx: &mut Context<Meetings>) -> (Entity<InputState>, Subscription) {
    let field = cx.new(|cx| InputState::new(window, cx).placeholder("Find a decision, a meeting or a person"));
    let sub = cx.subscribe(&field, |p: &mut Meetings, _, ev: &InputEvent, cx| {
        if let InputEvent::Change = ev {
            p.opened.clear();
            p.page.top();
            cx.notify();
        }
    });
    (field, sub)
}

#[derive(Clone, Copy)]
enum Item {
    Dated(Dated),
    Nothing,
}

impl Meetings {
    fn no_decisions(&self, cx: &App) -> Div {
        self.hub.read(cx).empty_state(
            "checklist",
            "No decisions yet",
            "Decisions from your meeting summaries appear here.",
            &Theme::of(cx).c,
        )
    }

    fn decisions_loading(&self, cx: &App) -> bool {
        let hub = self.hub.read(cx);
        hub.reading() || !hub.tables.contains_key("meetings")
    }

    pub(super) fn decisions_page(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        if self.decisions_loading(cx) {
            let page = in_text(kit::loading("decisions-loading", 5), tokens::SPACE_32);
            return self.framed(None, page, cx);
        }
        let now = now_ms();
        let lines = latest(&held(self.meetings(cx), now), now);
        let any = !self.log(cx).groups.is_empty();
        let rows: Vec<AnyElement> = lines.iter().map(|l| self.latest_el(l, cx)).collect();
        let empty = rows.is_empty();
        let all = any.then(|| {
            self.fold_line(
                "decisions-all",
                "All decisions",
                |p, window, cx| {
                    p.decisions.update(cx, |i, cx| i.set_value("", window, cx));
                    p.go(View::AllDecisions, window, cx);
                },
                cx,
            )
        });
        let page = div()
            .child(kit::item_title("Decisions", &c).mb(tokens::SPACE_8))
            .child(under_title("What was decided last, one line for each meeting.", &c).mb(tokens::SPACE_16))
            .when(empty && !any, |d| d.child(self.no_decisions(cx)))
            .children(rows)
            .children(all);
        self.framed(
            None,
            kit::page("decisions", in_text(page, tokens::SPACE_32).pb(tokens::SPACE_48)),
            cx,
        )
    }

    fn latest_el(&self, line: &Latest, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let (m, made) = match line {
            Latest::Decided(m) => {
                let log = self.log(cx);
                let Some(g) = log.groups.iter().find(|g| g.key == key(m)) else {
                    return div().into_any_element();
                };
                return self.decision_el(g, 0, "", true, cx);
            }
            Latest::Waiting(m) => (m, true),
            // One that is made again counts as on its way.
            Latest::Missing(m) => (m, self.reading.contains(&key(m))),
        };
        let (icon, color, under) = if made {
            ("history", c.fg_muted, "The summary is not ready yet")
        } else {
            ("error", c.err, "The summary could not be made")
        };
        let icon = kit::icon(icon, tokens::ICON_ROW, color).into_any_element();
        let id = format!("unmade-{}", key(m));
        let row = two_lines(
            id,
            Some(icon),
            kit::cut(meeting_title(m)),
            Some(under.into_any_element()),
            &c,
        );
        if made {
            return row.child(day_at_end(m, &c)).into_any_element();
        }
        let again = m.clone();
        let retry = kit::button(SharedString::from(format!("retry-{}", key(m))), "Retry", &c)
            .on_click(cx.listener(move |p, _, _, cx| p.read_again(&again, cx)));
        row.child(retry).into_any_element()
    }

    // The hub looks for the notes of the meeting once more and writes the summary.
    fn read_again(&mut self, m: &Row, cx: &mut Context<Self>) {
        let k = key(m);
        if !self.reading.insert(k.clone()) {
            return;
        }
        let api = self.hub.read(cx).api();
        let (profile, id) = (text(m, "profile").to_string(), text(m, "id").to_string());
        cx.spawn(async move |this, cx| {
            let got = cx
                .background_spawn(async move { api.hub_read_transcript(&profile, &id) })
                .await;
            let _ = this.update(cx, |p, cx| {
                p.reading.remove(&k);
                match got {
                    Ok(0) => p.say("No notes were found for this meeting", cx),
                    Ok(_) => p.hub.update(cx, |h, cx| h.sync(cx)),
                    Err(e) => p.say(format!("Could not make the summary: {e}"), cx),
                }
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }

    // Line `j` of a meeting's decisions. It opens the meeting there, or what became of it when it was changed later.
    pub(super) fn decision_el(
        &self,
        g: &Group,
        j: usize,
        query: &str,
        named: bool,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let c = Theme::of(cx).c;
        let (id, s) = (said_key(g, j), &g.said[j]);
        let under = named.then(|| div().truncate().child(marked(&g.title, query, &c)).into_any_element());
        let said = div().line_clamp(2).text_ellipsis().child(marked(&s.text, query, &c));
        let to = if s.newer.is_some() {
            Some(View::Changed(g.key.clone(), s.text.clone()))
        } else {
            None
        };
        let (k, words) = (g.key.clone(), s.text.clone());
        let row = kit::stop(two_lines(format!("decision-{id}"), None, said, under, &c), &c, cx)
            .cursor_pointer()
            .hover(|d| d.bg(c.list_hover))
            .child(day_at_end(&g.meeting, &c))
            .on_click(cx.listener(move |p, _, window, cx| match &to {
                Some(view) => p.go(view.clone(), window, cx),
                None => p.open_decision(k.clone(), words.clone(), window, cx),
            }));
        menu::on_right_click(&id, row, self.log_menu(g, &s.text, cx)).into_any_element()
    }

    // The decisions that have the words, by month.
    fn decided_months(&self, cx: &App) -> Vec<Month<At>> {
        let log = self.log(cx);
        let query = self.decisions.read(cx).value().trim().to_string();
        let kept = super::decisions::narrow(&log.groups, &query);
        let rows = kept
            .into_iter()
            .flat_map(|(i, said)| said.into_iter().map(move |j| (i, j)));
        months(rows, |(i, _)| log.groups[*i].at, now_ms())
    }

    pub(super) fn all_decisions_page(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        if self.decisions_loading(cx) {
            let page = in_text(kit::loading("decisions-loading", 5), tokens::SPACE_32);
            return self.framed(None, page, cx);
        }
        let (log, months) = (self.log(cx), self.decided_months(cx));
        let query = self.decisions.read(cx).value().trim().to_string();
        // Only the newest month is open; a search shows all it found.
        let open = if query.is_empty() {
            self.months_open() - 1
        } else {
            months.len()
        };
        let rows = dated(&months, open, |(i, j)| said_key(&log.groups[*i], *j));
        let mut rows: Vec<(Item, String)> = rows.into_iter().map(|(d, k)| (Item::Dated(d), k)).collect();
        if rows.is_empty() {
            rows.push((Item::Nothing, "nothing".into()));
        }
        let (items, keys): (Vec<Item>, Vec<String>) = rows.into_iter().unzip();
        self.page.set(keys.into_iter().map(|k| (k, None)).collect(), None);
        let list = self.page.view(cx.processor(move |p: &mut Self, i: usize, _, cx| {
            let c = Theme::of(cx).c;
            let el = match items[i] {
                Item::Dated(Dated::Month(m)) => in_text(
                    section(months[m].label.clone(), &c),
                    if i == 0 { tokens::SPACE_4 } else { tokens::SPACE_24 },
                ),
                Item::Dated(Dated::Row(m, r)) => {
                    let (g, j) = months[m].rows[r];
                    in_text(p.decision_el(&log.groups[g], j, &query, true, cx), px(0.))
                }
                Item::Dated(Dated::Fold) => {
                    let label = fold_label(&months, open).unwrap_or_default();
                    let line = p.fold_line("decisions-older", label, |p, _, cx| p.open_month(cx), cx);
                    in_text(line, px(0.))
                }
                Item::Nothing if query.is_empty() => in_text(p.no_decisions(cx), tokens::SPACE_8),
                Item::Nothing => in_text(p.no_decision(&query, cx), tokens::SPACE_16),
            };
            el.when(i + 1 == items.len(), |d| d.pb(tokens::SPACE_48))
                .into_any_element()
        }));
        let field = kit::search(&self.decisions, &c);
        self.framed(None, self.under_fields(field, list, &c), cx)
    }

    fn no_decision(&self, query: &str, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let words = if query.contains(' ') {
            "these words"
        } else {
            "this word"
        };
        let clear = press("decisions-clear", "Clear", edged, false, cx, |p, window, cx| {
            p.decisions.update(cx, |i, cx| i.set_value("", window, cx));
        });
        div()
            .flex()
            .flex_col()
            .items_start()
            .gap(tokens::SPACE_16)
            .child(div().text_color(c.fg).child(format!("No decision has {words}.")))
            .child(clear)
    }

    // The decision that `said` in this meeting became.
    fn newer(&self, k: &str, said: &str, cx: &App) -> Option<Newer> {
        let log = self.log(cx);
        let g = log.groups.iter().find(|g| g.key == k)?;
        g.said.iter().find(|s: &&Said| s.text == said)?.newer.clone()
    }

    // A decision that was changed later, over the one that took its place.
    pub(super) fn changed_page(&self, k: &str, said: &str, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let of = self.find(k, cx).map(|m| {
            let day = starts(&m).map(|s| long_day(s, now)).unwrap_or_default();
            format!("{}, {day}", meeting_title(&m))
        });
        let newer = self.newer(k, said, cx).map(|n| {
            let head = format!("Decided again on {}", long_day(n.at, now));
            let row = div()
                .id("decided-again")
                .debug_selector(|| "decided-again".into())
                .border_1()
                .border_color(c.border)
                .rounded(tokens::R_CARD)
                .px(tokens::SPACE_12)
                .py(tokens::SPACE_12)
                .my(tokens::SPACE_12)
                .cursor_pointer()
                .hover(|d| d.bg(c.card_hover))
                .child(div().text_color(c.fg_muted).child(head))
                .child(div().text_color(c.fg_strong).child(n.text.clone()));
            kit::stop(row, &c, cx).on_click(cx.listener(move |p, _, window, cx| {
                p.open_decision(n.meeting.clone(), n.text.clone(), window, cx);
            }))
        });
        let page = div()
            .child(kit::item_title(said.to_string(), &c).mb(tokens::SPACE_8))
            .children(of.map(|of| under_title(of, &c)))
            .children(newer);
        self.framed(
            None,
            kit::page("decision-changed", in_text(page, tokens::SPACE_32).pb(tokens::SPACE_48)),
            cx,
        )
    }
}
