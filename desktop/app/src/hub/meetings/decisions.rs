// What the meetings decided, one group per meeting. An older decision knows the later one of its series that may have
// changed it. The week draws its decisions from here; the pages of Decisions are in decided.rs.
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::time::Duration;

use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use serde_json::json;

use super::find::held;
use super::rules::{attends, decision_log, display_name, first_name, people_of, series_title, shares_guests};
use super::{Meetings, View};
use crate::hub::long::card_row;
use crate::hub::rows::{deleted, key, meeting_title};
use crate::hub::tasks::actions::Deed;
use crate::hub::tasks::search::parse_query;
use crate::hub::undo::Change;
use crate::hub::wiki::claims::{DecisionKey, decision_key, may_change, state, title_words};
use crate::hub::wiki::never_store::never_store;
use crate::hub::wiki::rules::{new_fact, new_page, next_sort, page_title, sections};
use crate::theme::kit::Tip as _;
use crate::theme::menu::{self, Entry};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};
use crate::time::{day, now_ms, week_day};

// How long the decision a meeting was opened at stays marked.
const MARKED: Duration = Duration::from_secs(2);

// The later decision that may have changed one, and its meeting by row key.
#[derive(Debug, Clone, PartialEq)]
pub struct Newer {
    pub meeting: String,
    pub text: String,
    pub at: i64,
}

pub struct Said {
    pub text: String,
    low: String,
    pub newer: Option<Newer>,
}

// The decisions of one meeting.
pub struct Group {
    pub key: String,
    pub meeting: Row,
    pub title: String,
    pub at: i64,
    people: Vec<String>,
    series: String,
    // The title and the people in lower case: a word in them is in every decision of the meeting.
    hay: String,
    pub said: Vec<Said>,
}

fn series_key(title: &str) -> String {
    let series = series_title(title);
    if series.is_empty() {
        title.trim().to_lowercase()
    } else {
        series
    }
}

// Newest meeting first.
pub fn groups(meetings: &[Row]) -> Vec<Group> {
    let mut out: Vec<Group> = Vec::new();
    for d in decision_log(meetings) {
        let k = key(&d.meeting);
        let said = Said {
            low: d.text.to_lowercase(),
            text: d.text,
            newer: None,
        };
        match out.last_mut() {
            Some(g) if g.key == k => g.said.push(said),
            _ => {
                let title = meeting_title(&d.meeting);
                let people: Vec<String> = people_of(&d.meeting).iter().map(|p| display_name(p)).collect();
                out.push(Group {
                    key: k,
                    at: d.at,
                    series: series_key(text(&d.meeting, "title")),
                    hay: format!("{title} {}", people.join(" ")).to_lowercase(),
                    title,
                    people,
                    meeting: d.meeting,
                    said: vec![said],
                });
            }
        }
    }
    mark_changed(&mut out);
    out
}

// Finds for each decision the newest later one of its series that the Library's drift rule would hold against it.
fn mark_changed(groups: &mut [Group]) {
    let mut series: HashMap<(String, String), Vec<usize>> = HashMap::new();
    for (i, g) in groups.iter().enumerate().filter(|(_, g)| !g.series.is_empty()) {
        let of = (text(&g.meeting, "profile").to_string(), g.series.clone());
        series.entry(of).or_default().push(i);
    }
    let keys: Vec<Vec<DecisionKey>> = groups
        .iter()
        .map(|g| g.said.iter().map(|s| decision_key(&s.text, &g.title)).collect())
        .collect();
    let mut found: Vec<(usize, usize, Newer)> = Vec::new();
    for ((_, name), members) in &series {
        let title = title_words(name);
        for (n, &old) in members.iter().enumerate() {
            for (j, own) in keys[old].iter().enumerate() {
                let newer = members[..n].iter().find_map(|&i| {
                    let (g, was) = (&groups[i], &groups[old]);
                    if g.at <= was.at {
                        return None;
                    }
                    let hit = keys[i].iter().position(|k| may_change(k, &own.words, &title))?;
                    shares_guests(&g.people, &was.people).then(|| Newer {
                        meeting: g.key.clone(),
                        text: g.said[hit].text.clone(),
                        at: g.at,
                    })
                });
                found.extend(newer.map(|newer| (old, j, newer)));
            }
        }
    }
    for (i, j, newer) in found {
        groups[i].said[j].newer = Some(newer);
    }
}

// A meeting by its place among the groups, with the places of its decisions that are shown.
pub type Kept = (usize, Vec<usize>);

// The groups that have a hit, by index, each with its decisions that show. A word can be in the decision, the meeting's
// title or a name.
pub fn narrow(groups: &[Group], query: &str) -> Vec<Kept> {
    let q = parse_query(query);
    let words: Vec<String> = q.words.into_iter().chain(q.tags).chain(q.people).collect();
    let mut out = Vec::new();
    for (i, g) in groups.iter().enumerate() {
        let rest: Vec<&String> = words.iter().filter(|w| !g.hay.contains(w.as_str())).collect();
        let hit = |j: &usize| rest.iter().all(|w| g.said[*j].low.contains(w.as_str()));
        let said: Vec<usize> = (0..g.said.len()).filter(hit).collect();
        if !said.is_empty() {
            out.push((i, said));
        }
    }
    out
}

// The decisions with every word in them or in their meeting's title, of meetings with every person: the group and the
// decision by index, newest first.
pub fn with_words(groups: &[Group], words: &[String], people: &[String]) -> Vec<(usize, usize)> {
    if words.is_empty() && people.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    for (i, g) in groups.iter().enumerate().filter(|(_, g)| attends(&g.meeting, people)) {
        let title = g.title.to_lowercase();
        let rest: Vec<&String> = words.iter().filter(|w| !title.contains(w.as_str())).collect();
        let hit = |j: &usize| rest.iter().all(|w| g.said[*j].low.contains(w.as_str()));
        out.extend((0..g.said.len()).filter(hit).map(|j| (i, j)));
    }
    out
}

// The decisions of these meetings: the group and the decision by index, newest meeting first.
pub fn decided_in(groups: &[Group], meetings: &[Row]) -> Vec<(usize, usize)> {
    let keys: HashSet<String> = meetings.iter().map(key).collect();
    let own = groups.iter().enumerate().filter(|(_, g)| keys.contains(&g.key));
    own.flat_map(|(i, g)| (0..g.said.len()).map(move |j| (i, j))).collect()
}

// "Ada, Grace +1".
pub(super) fn who(people: &[String]) -> String {
    let two: Vec<String> = people.iter().take(2).map(|p| first_name(p)).collect();
    match people.len() {
        n if n > 2 => format!("{} +{}", two.join(", "), n - 2),
        _ => two.join(", "),
    }
}

fn low_words(t: &str) -> Vec<String> {
    t.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(str::to_string)
        .collect()
}

// Proposes the decision as a claim on the Library page its text or its meeting names, the longest title first. Without
// one it proposes a page with the meeting's name too.
pub fn to_library(said: &str, m: &Row, pages: &[Row], now: i64) -> Deed {
    let (title, profile) = (meeting_title(m), text(m, "profile"));
    let hay = low_words(&format!("{title} {said}"));
    let kept = |p: &&Row| !deleted(p) && matches!(state(p), None | Some("live" | "proposed"));
    let named = pages
        .iter()
        .filter(|p| kept(p) && text(p, "profile") == profile)
        .filter_map(|p| {
            let words = low_words(text(p, "title"));
            let all = !words.is_empty() && words.iter().all(|w| hay.contains(w));
            all.then_some((words.len(), p))
        })
        .max_by_key(|(n, _)| *n);
    let mut changes = Vec::new();
    let (page, name) = if let Some((_, p)) = named {
        (text(p, "id").to_string(), page_title(p))
    } else {
        let id = uuid::Uuid::new_v4().to_string();
        let page = new_page(id.clone(), &title, next_sort(&sections(pages)), profile, now);
        changes.push(Change::added("pages", page, json!({ "state": "proposed" })));
        (id, title.clone())
    };
    let mut source = json!({ "kind": "meeting", "label": title });
    let url = text(m, "calendar_url");
    if url.starts_with("https://") {
        source["url"] = json!(url);
    }
    let fact = new_fact(uuid::Uuid::new_v4().to_string(), said, Some(&page), profile, now);
    let sources = json!([source]).to_string();
    changes.push(Change::added("facts", fact, json!({ "sources": sources })));
    Deed {
        said: format!("Proposed on {name}"),
        changes,
    }
}

// What was decided, for the pages that show it.
pub struct Log {
    pub groups: Vec<Group>,
}

impl Log {
    // The meetings of a stretch of time, by their place in `groups`.
    pub fn within(&self, from: i64, to: i64) -> Vec<usize> {
        let inside = |i: &usize| (from..to).contains(&self.groups[*i].at);
        (0..self.groups.len()).filter(inside).collect()
    }
}

pub(super) fn said_key(g: &Group, j: usize) -> String {
    format!("{}#{j}", g.key)
}

impl Meetings {
    pub(super) fn log(&self, cx: &App) -> Rc<Log> {
        let (hub, now) = (self.hub.read(cx), now_ms());
        self.log.get(hub.stamp(), || Log {
            groups: groups(&held(hub.rows("meetings"), now)),
        })
    }

    // Opens a meeting at one of its decisions, which is marked for a moment.
    pub fn open_decision(&mut self, k: String, said: String, window: &mut Window, cx: &mut Context<Self>) {
        self.go(View::Meeting(k), window, cx);
        self.page.ask_part();
        self.mark(said, cx);
    }

    // Marks a line of the open meeting for a moment.
    pub(super) fn mark(&mut self, line: String, cx: &mut Context<Self>) {
        let fade = cx.spawn(async move |this, cx| {
            cx.background_executor().timer(MARKED).await;
            let _ = this.update(cx, |p, cx| {
                p.marked = None;
                cx.notify();
            });
        });
        self.marked = Some((line, fade));
    }

    pub(super) fn open_log_key(&mut self, k: &str, window: &mut Window, cx: &mut Context<Self>) {
        let log = self.log(cx);
        let said = k.rsplit_once('#').and_then(|(of, j)| {
            let g = log.groups.iter().find(|g| g.key == of)?;
            Some((g, g.said.get(j.parse::<usize>().ok()?)?))
        });
        if let Some((g, s)) = said {
            self.open_decision(g.key.clone(), s.text.clone(), window, cx);
        }
    }

    fn add_to_library(&mut self, said: &str, m: &Row, cx: &mut Context<Self>) {
        if let Some(kind) = never_store(said) {
            return self.say(format!("Not saved: it contains {kind}"), cx);
        }
        let deed = to_library(said, m, self.hub.read(cx).rows("pages"), now_ms());
        self.run(deed, cx);
    }

    pub(super) fn log_menu(&self, g: &Group, said: &str, cx: &Context<Self>) -> Rc<Vec<Entry>> {
        let (words, k) = (said.to_string(), g.key.clone());
        let copy = move |p: &mut Self, _: &mut Window, cx: &mut Context<Self>| p.copy(words.clone(), "Decision", cx);
        let open = move |p: &mut Self, window: &mut Window, cx: &mut Context<Self>| {
            p.go(View::Meeting(k.clone()), window, cx);
        };
        let (words, m) = (said.to_string(), g.meeting.clone());
        let add = move |p: &mut Self, _: &mut Window, cx: &mut Context<Self>| p.add_to_library(&words, &m, cx);
        Rc::new(vec![
            self.entry("Copy", "copy", copy, cx),
            self.entry("Open meeting", "arrow-right", open, cx),
            self.entry("Add to Library", "book", add, cx),
        ])
    }

    // The meeting's name, day and people over its decisions.
    pub(super) fn log_group(&self, g: &Group, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let (day, people) = (week_day(g.at, now_ms()), who(&g.people));
        let meta = if people.is_empty() {
            day
        } else {
            format!("{day} \u{b7} {people}")
        };
        let k = g.key.clone();
        div()
            .id(SharedString::from(format!("decisions-of-{}", g.key)))
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .min_h(px(24.))
            .px(tokens::SPACE_4)
            .rounded(tokens::R_ROW)
            .cursor_pointer()
            .hover(|d| d.bg(c.card_hover))
            .child(
                div()
                    .min_w_0()
                    .truncate()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(g.title.clone()),
            )
            .child(
                div()
                    .flex_none()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(meta),
            )
            .when(g.people.len() > 2, |d| d.tip(g.people.join(", ")))
            .on_click(cx.listener(move |p, _, window, cx| p.go(View::Meeting(k.clone()), window, cx)))
    }

    fn newer_el(&self, id: &str, newer: &Newer, c: &Colors, cx: &mut Context<Self>) -> Stateful<Div> {
        let to = newer.clone();
        div()
            .id(SharedString::from(format!("newer-{id}")))
            .flex()
            .gap(tokens::SPACE_4)
            .text_size(tokens::TEXT_SMALL)
            .cursor_pointer()
            .child(
                div()
                    .flex_none()
                    .text_color(c.fg_muted)
                    .child(format!("Decided again {}:", day(newer.at, now_ms()))),
            )
            .child(
                div()
                    .min_w_0()
                    .truncate()
                    .text_color(c.accent)
                    .child(newer.text.clone()),
            )
            .on_click(cx.listener(move |p, _, window, cx| {
                cx.stop_propagation();
                p.open_decision(to.meeting.clone(), to.text.clone(), window, cx);
            }))
    }

    pub(super) fn log_row(
        &self,
        g: &Group,
        j: usize,
        (first, last): (bool, bool),
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let c = Theme::of(cx).c;
        let (id, s) = (said_key(g, j), &g.said[j]);
        let entries = self.log_menu(g, &s.text, cx);
        let newer = s.newer.as_ref().map(|n| self.newer_el(&id, n, &c, cx));
        let at = id.clone();
        let chosen = self.view == View::List && self.cursor.as_ref() == Some(&id);
        let row = self
            .stop(kit::row(SharedString::from(id.clone()), &c), cx)
            .when(chosen, |d| kit::at(d, Some(&self.focus), &c))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .gap(tokens::SPACE_2)
                    .child(
                        div()
                            .line_clamp(3)
                            .text_ellipsis()
                            .text_color(if s.newer.is_some() { c.fg_muted } else { c.fg_strong })
                            .child(s.text.clone()),
                    )
                    .children(newer),
            )
            .child(menu::button(&id, entries.clone()))
            .on_click(cx.listener(move |p, _, window, cx| {
                p.cursor = Some(at.clone());
                p.open_log_key(&at, window, cx);
            }));
        let row = card_row(row.into_any_element(), first, last, Some(kit::ROW_PAD), &c);
        menu::on_right_click(&id, row, entries)
    }
}

#[cfg(test)]
mod tests {
    use hubstore::sync::{Row, text};
    use serde_json::json;

    use super::{decided_in, groups, narrow, to_library, who};
    use crate::hub::meetings::rules::series_meetings;
    use crate::hub::wiki::rules::new_page;
    use crate::time::parse;

    // A Tuesday.
    fn now() -> i64 {
        parse("2026-12-22T12:00:00").unwrap()
    }

    fn meeting(id: &str, title: &str, at: &str, people: &[&str], decisions: &[&str]) -> Row {
        let row = json!({
            "id": id, "profile": "work", "deleted": 0, "title": title, "starts_at": parse(at).unwrap(),
            "people": json!(people).to_string(), "decisions": json!(decisions).to_string(),
        });
        row.as_object().unwrap().clone()
    }

    const TEAM: [&str; 3] = ["Ada Lovelace", "grace.hopper@example.com", "Alan Turing"];

    #[test]
    fn a_search_looks_at_the_decision_the_meeting_and_the_people() {
        let ms = [
            meeting(
                "sync",
                "Platform sync",
                "2026-12-21T10:00:00",
                &TEAM,
                &["Freeze deploys", " ", "Buy a database"],
            ),
            meeting(
                "shops",
                "Store rollout",
                "2026-12-20T10:00:00",
                &["Ada Lovelace"],
                &["Freeze the list"],
            ),
            meeting("none", "Lunch", "2026-12-21T12:00:00", &TEAM, &[]),
        ];
        let log = groups(&ms);
        assert_eq!(who(&log[0].people), "Ada, Grace +1");
        assert_eq!(narrow(&log, "freeze"), [(0, vec![0]), (1, vec![0])]);
        // A title or a person keeps all decisions of the meeting, and the words can be spread over all three.
        assert_eq!(narrow(&log, "PLATFORM"), [(0, vec![0, 1])]);
        assert_eq!(narrow(&log, "hopper database"), [(0, vec![1])]);
        assert!(narrow(&log, "printer").is_empty());
    }

    #[test]
    fn a_later_decision_of_the_series_may_change_one() {
        let old = "Move the nightly import to 03:00";
        let new = "Start the nightly import at 01:30";
        let at = |day: u8| format!("2026-12-{day:02}T10:00:00");
        // What the older decision says of the newer one, for another title, day or guests of the newer meeting.
        let newer = |title: &str, day: u8, people: &[&str]| {
            let ms = [
                meeting("old", "Platform sync 1", &at(14), &TEAM, &["Buy a printer", old]),
                meeting("new", title, &at(day), people, &[new]),
            ];
            let log = groups(&ms);
            assert!(log.iter().all(|g| g.key != "work:new" || g.said[0].newer.is_none()));
            let g = log.iter().find(|g| g.key == "work:old").unwrap();
            assert_eq!(g.said[0].newer, None);
            g.said[1].newer.as_ref().map(|n| (n.meeting.clone(), n.text.clone()))
        };
        assert_eq!(
            newer("Platform sync 2", 21, &TEAM),
            Some(("work:new".into(), new.into()))
        );
        assert_eq!(newer("Import review", 21, &TEAM), None);
        assert_eq!(newer("Platform sync 2", 14, &TEAM), None);
        assert_eq!(newer("Platform sync 2", 21, &["Mary Shaw"]), None);
    }

    #[test]
    fn a_series_page_has_only_its_own_decisions() {
        let (sync, at) = ("Platform sync", |day: u8| format!("2026-12-{day:02}T10:00:00"));
        let mut home = [
            meeting("home-1", sync, &at(14), &TEAM, &["Paint the shed"]),
            meeting("home-2", sync, &at(21), &TEAM, &["Buy paint"]),
        ];
        for m in &mut home {
            m.insert("profile".into(), json!("home"));
        }
        let mut ms = vec![
            meeting("old", sync, &at(14), &TEAM, &["Freeze deploys"]),
            meeting(
                "new",
                "Platform sync 2",
                &at(21),
                &TEAM,
                &["Buy a database", "Drop the printers"],
            ),
            meeting("other", "Store rollout", &at(18), &TEAM, &["Call every shop"]),
            meeting("other-2", "Store rollout", &at(11), &TEAM, &["Start small"]),
        ];
        ms.extend(home);
        let log = groups(&ms);
        let said = |profile: &str, title: &str| -> Vec<&str> {
            let members = series_meetings(&ms, profile, title, now());
            let own = decided_in(&log, &members);
            own.iter().map(|&(i, j)| log[i].said[j].text.as_str()).collect()
        };
        assert_eq!(
            said("work", "platform sync"),
            ["Buy a database", "Drop the printers", "Freeze deploys"]
        );
        assert_eq!(said("home", "platform sync"), ["Buy paint", "Paint the shed"]);
    }

    #[test]
    fn a_decision_goes_to_the_page_it_names() {
        let page = |id: &str, title: &str| new_page(id.into(), title, 1., "work", 0);
        let m = meeting("m", "Platform sync", "2026-12-21T10:00:00", &TEAM, &[]);
        let pages = [
            page("short", "Import"),
            page("long", "Nightly import"),
            page("part", "Form"),
        ];
        let on = |said: &str| to_library(said, &m, &pages, now());
        let deed = on("Start the nightly import at 01:30");
        assert_eq!(deed.said, "Proposed on Nightly import");
        assert_eq!(deed.changes.len(), 1);
        assert_eq!(text(&deed.changes[0].row, "page_id"), "long");
        // Without a page for it, one with the meeting's name is proposed too.
        let deed = on("Buy a printer");
        let tables: Vec<&str> = deed.changes.iter().map(|c| c.table).collect();
        assert_eq!(tables, ["pages", "facts"]);
        assert_eq!(text(&deed.changes[1].row, "page_id"), text(&deed.changes[0].row, "id"));
    }
}
