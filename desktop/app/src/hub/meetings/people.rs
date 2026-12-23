// The series page (when it is next, what is open across it, what it decided, its meetings) and the person page (commitments, open
// questions, decisions with them, their meetings, and what is between us: Slack, mail, tasks and Library claims).
use std::collections::HashMap;
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};

use super::Meetings;
use super::decisions::{decided_in, said_key};
use super::deeds::points_of;
use super::inbox::{claims_mentioning, person_inbox};
use super::list::{Part, Place, back_bar, group, header, titled};
use super::modes::{Block, Line, To};
use super::rules::{
    Decision, Question, State, cadence_of, commitments_of, decision_log, decisions_with, list_of, meeting_state,
    meetings_of, name_of, next_in_series, open_questions, people_count, series_meetings, series_people, starts,
};
use super::text::decisions_markdown;
use crate::format::plural;
use crate::hub::Hub;
use crate::hub::long::in_column;
use crate::hub::rows::{key, meeting_title};
use crate::hub::tasks::parts::task_title;
use crate::hub::wiki::index::ago;
use crate::hub::wiki::rules::{page_of, page_title};
use crate::theme::{Theme, kit, tokens};
use crate::time::{clock, day_end, day_start, now_ms, week_day};

// The groups of a page that show all their rows, by their name in `opened`.
const DECISIONS: &str = "Decisions";
const MEETINGS: &str = "Meetings";

#[derive(Clone, Copy)]
enum SeriesItem {
    Open,
    Label(&'static str),
    // The day of a meeting over its decisions.
    Day(usize),
    // A decision of a group, and whether it is the first and the last row of its card.
    Decision(usize, usize, bool, bool),
    // Under the last decision that shows, with how many there are.
    All(usize),
    Meeting(usize),
    Empty,
}

#[derive(Clone, Copy)]
enum PersonItem {
    // All above the decisions.
    Head,
    Label(&'static str),
    Decision(usize),
    Meeting(usize),
    // The last row of a card, with how many rows its group has and how many show.
    All(&'static str, usize, usize),
    Claims,
}

pub struct Series {
    // Newest first, with how many open actions each has.
    members: Vec<Row>,
    left: Vec<usize>,
    // The open actions with their meeting, oldest meeting first.
    open: Vec<(Row, Row)>,
    // Its decisions by their place in the log.
    decided: Vec<(usize, usize)>,
    next: Option<Row>,
    people: usize,
}

pub struct Person {
    shown: String,
    commitments: Vec<(Row, String)>,
    questions: Vec<Question>,
    decisions: Vec<Decision>,
    mine: Vec<Row>,
    points: Vec<Row>,
    // What waits between us, above the rest of the page.
    pub(super) between: Vec<Block>,
    pub(super) claims: Block,
}

// Their Slack DM, what waits on me, mail they have not answered and the open tasks with their name.
fn between(person: &str, hub: &Hub) -> Vec<Block> {
    let inbox = person_inbox(person, hub.rows("items"), hub.rows("chats"), hub.rows("briefs"));
    let link = |url: &str| {
        if url.starts_with("https://") {
            To::Link(url.into())
        } else {
            To::Nothing
        }
    };
    let dm = inbox.dm.iter().map(|d| {
        let at = num(d, "last_at");
        let last = if at > 0 { ago(at) } else { String::new() };
        let said = text(d, "summary").lines().next().unwrap_or("");
        Line::new(said, last, link(text(d, "url")))
    });
    let mail = inbox
        .mail
        .iter()
        .map(|w| Line::new(w.subject.clone(), format!("sent {}", ago(w.sent_at)), link(&w.url)));
    let tasks = inbox.tasks.iter().map(|r| Line::task(r, now_ms()));
    let mut out = vec![
        Block::new("Slack DM", dm),
        Block::new(
            "Waiting on you",
            inbox.asks.iter().chain(&inbox.promises).map(Line::ask),
        ),
        Block::new("Unanswered mail", mail),
        Block::new("Open tasks", tasks),
    ];
    out.retain(|b| !b.lines.is_empty());
    out
}

impl Meetings {
    fn series_of(&self, profile: &str, series: &str, cx: &App) -> Rc<Series> {
        let key_ = (self.hub.read(cx).stamp(), profile.to_string(), series.to_string());
        self.series.get(key_, || {
            let (meetings, now) = (self.meetings(cx), now_ms());
            let members = series_meetings(meetings, profile, series, now);
            let mut by_meeting: HashMap<&str, Vec<&Row>> = HashMap::new();
            for r in self.items(cx) {
                if num(r, "deleted") == 0
                    && text(r, "status") == "open"
                    && text(r, "profile") == profile
                    && !text(r, "meeting_id").is_empty()
                {
                    by_meeting.entry(text(r, "meeting_id")).or_default().push(r);
                }
            }
            let mut open: Vec<(Row, Row)> = Vec::new();
            for m in members.iter().rev() {
                let mut rows = by_meeting.get(text(m, "id")).cloned().unwrap_or_default();
                rows.sort_by_key(|r| num(r, "updated_at"));
                open.extend(rows.into_iter().map(|r| (m.clone(), r.clone())));
            }
            Series {
                left: members
                    .iter()
                    .map(|m| by_meeting.get(text(m, "id")).map_or(0, Vec::len))
                    .collect(),
                next: next_in_series(meetings, profile, series, now),
                people: series_people(&members).len(),
                decided: decided_in(&self.log(cx).groups, &members),
                open,
                members,
            }
        })
    }

    // The series as a list: what is open across it, its decisions by meeting, then its meetings.
    pub fn series_list(&self, profile: String, series: String, cx: &mut Context<Self>) -> Div {
        let (s, log) = (self.series_of(&profile, &series, cx), self.log(cx));
        let mut rows = Vec::new();
        if !s.open.is_empty() {
            rows.push((SeriesItem::Open, "open".to_string()));
        }
        let n = s.decided.len();
        let shown = self.shown_in(DECISIONS, n);
        if n > 0 {
            rows.push((SeriesItem::Label(DECISIONS), "decisions".into()));
        }
        for (at, &(g, j)) in s.decided[..shown].iter().enumerate() {
            let first = at == 0 || s.decided[at - 1].0 != g;
            if first {
                rows.push((SeriesItem::Day(g), format!("day:{}", log.groups[g].key)));
            }
            let last = if at + 1 == shown {
                shown == n
            } else {
                s.decided[at + 1].0 != g
            };
            let k = said_key(&log.groups[g], j);
            rows.push((SeriesItem::Decision(g, j, first, last), k));
        }
        if shown < n {
            rows.push((SeriesItem::All(n), "all".into()));
        }
        if s.members.is_empty() {
            rows.push((SeriesItem::Empty, "empty".into()));
        } else {
            rows.push((SeriesItem::Label(MEETINGS), "meetings".into()));
        }
        let members = s.members.iter().enumerate();
        rows.extend(members.map(|(i, m)| (SeriesItem::Meeting(i), key(m))));
        let (items, rows): (Vec<_>, Vec<_>) = rows.into_iter().map(|(i, k)| (i, (k, None))).unzip();
        self.page.set(rows, None);
        let head = self.series_title(&s, cx);
        let list = self.page.view(cx.processor(move |p: &mut Self, i: usize, _, cx| {
            let c = Theme::of(cx).c;
            let gap = if i == 0 { tokens::SPACE_4 } else { px(28.) };
            let el = match items[i] {
                SeriesItem::Open => in_column(p.series_open(&s, cx), gap),
                SeriesItem::Label(name) => in_column(header(name, &c), gap),
                SeriesItem::Day(g) => {
                    let under_label = matches!(items[i - 1], SeriesItem::Label(_));
                    let above = if under_label { tokens::SPACE_4 } else { tokens::SPACE_16 };
                    let day = week_day(log.groups[g].at, now_ms());
                    let day = div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(day);
                    in_column(day, above)
                }
                SeriesItem::Decision(g, j, first, last) => {
                    let above = if first { tokens::SPACE_8 } else { px(0.) };
                    in_column(p.log_row(&log.groups[g], j, (first, last), "", cx), above)
                }
                SeriesItem::All(n) => in_column(Part::plain(p.all_row(DECISIONS, n, cx)).draw(1, 2, &c), px(0.)),
                SeriesItem::Empty => in_column(kit::empty("No meetings", &c), gap),
                SeriesItem::Meeting(i) => {
                    let above = if i == 0 { tokens::SPACE_8 } else { px(0.) };
                    in_column(p.occurrence(&s, i, cx).draw(i, s.members.len(), &c), above)
                }
            };
            el.when(i + 1 == items.len(), |d| d.pb(px(48.))).into_any_element()
        }));
        kit::held(head, list)
    }

    fn occurrence(&self, s: &Series, i: usize, cx: &mut Context<Self>) -> Part {
        let c = Theme::of(cx).c;
        let (m, left) = (&s.members[i], s.left[i]);
        let decisions = list_of(text(m, "decisions")).len();
        let missing = meeting_state(m, now_ms()) == State::Missing;
        let under: Vec<String> = [
            (decisions > 0).then(|| plural(decisions, "decision")),
            (left > 0).then(|| format!("{left} open")),
            missing.then(|| "Not recorded".to_string()),
        ]
        .into_iter()
        .flatten()
        .collect();
        let at = starts(m).unwrap_or(0);
        let to = m.clone();
        let id = format!("occurrence-{i}");
        let row = kit::stop(kit::row(SharedString::from(id.clone()), &c), &c, cx)
            .child(kit::lines(week_day(at, now_ms()), Some(under.join(" · ")), &c))
            .child(kit::end(clock(at), c.fg_muted))
            .on_click(cx.listener(move |p, _, window, cx| p.open_meeting(&to, window, cx)));
        Part::with_menu(&id, row, self.meeting_menu(m, cx))
    }

    fn series_title(&self, s: &Series, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let back = back_bar(self.back_label(), cx);
        let Some(first) = s.members.first() else {
            return back;
        };
        let people = (s.people > 0).then(|| people_count(s.people));
        let next = s.next.as_ref().and_then(starts).map(|at| {
            let now = now_ms();
            let day = match day_start(at) {
                d if d == day_start(now) => "today".to_string(),
                d if d == day_end(now) => "tomorrow".to_string(),
                _ => week_day(at, now),
            };
            format!("Next {day} {}", clock(at))
        });
        let sub: Vec<String> = cadence_of(&s.members)
            .map(str::to_string)
            .into_iter()
            .chain(people)
            .chain(next)
            .collect();
        let next = s.next.clone().map(|n| {
            kit::primary("open-next", "Open next", "arrow-right", &c)
                .on_click(cx.listener(move |p, _, window, cx| p.open_meeting(&n, window, cx)))
        });
        let head = kit::title_bar(meeting_title(first), Some(sub.join(" · ")), &c).children(next);
        titled(back, head)
    }

    fn series_open(&self, s: &Series, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let mut rows = Vec::new();
        for (i, (m, r)) in s.open.iter().enumerate() {
            let id = format!("series-open-{i}");
            let day = starts(m).map(|s| week_day(s, now_ms())).unwrap_or_default();
            let row = self.said_in(&id, &task_title(r), format!("Open since {day}"), m, false, cx);
            rows.push(Part::with_menu(&id, row, self.action_menu(r, m, cx)));
        }
        let rows = self.folded("Still open", rows, cx);
        group(header("Still open", &c), rows, &c)
    }

    pub(super) fn person_of(&self, person: &str, cx: &App) -> Rc<Person> {
        self.person.get((self.hub.read(cx).stamp(), person.to_string()), || {
            let hub = self.hub.read(cx);
            let meetings = self.meetings(cx);
            let mine = meetings_of(meetings, person);
            let shown = name_of(meetings, person);
            let facts = claims_mentioning(hub.rows("facts"), &shown);
            let page = |f: &Row| {
                let id = page_of(f)?;
                hub.rows("pages").iter().find(|p| text(p, "id") == id).map(page_title)
            };
            let claims = facts.iter().map(|f| Line::claim(f, page(f).unwrap_or_default()));
            Person {
                between: between(person, hub),
                claims: Block::new("In the Library", claims),
                shown,
                commitments: commitments_of(meetings, person),
                questions: open_questions(&mine, now_ms()),
                decisions: decisions_with(decision_log(meetings), person),
                points: points_of(self.items(cx), meetings, person, now_ms()),
                mine,
            }
        })
    }

    // Points for a person go to the profile of their newest meeting.
    pub(super) fn person_profile(&self, person: &str, cx: &App) -> String {
        let who = self.person_of(person, cx);
        who.mine.first().map_or("work", |m| text(m, "profile")).to_string()
    }

    // How many of the `n` rows of a group show.
    fn shown_in(&self, group: &str, n: usize) -> usize {
        if self.opened.contains(group) {
            n
        } else {
            n.min(kit::FOLD)
        }
    }

    // The person as a list: all above the decisions in one row, then those, their meetings and what the Library says.
    pub fn person_list(&self, person: String, cx: &mut Context<Self>) -> Div {
        let who = self.person_of(&person, cx);
        let mut rows = vec![(PersonItem::Head, "page".to_string())];
        let mut add = |name: &'static str, n: usize, item: fn(usize) -> PersonItem| {
            if n == 0 {
                return;
            }
            let shown = self.shown_in(name, n);
            rows.push((PersonItem::Label(name), format!("label:{name}")));
            rows.extend((0..shown).map(|i| (item(i), format!("{name}:{i}"))));
            if shown < n {
                rows.push((PersonItem::All(name, n, shown), format!("all:{name}")));
            }
        };
        add(DECISIONS, who.decisions.len(), PersonItem::Decision);
        add(MEETINGS, who.mine.len(), PersonItem::Meeting);
        if !who.claims.lines.is_empty() {
            rows.push((PersonItem::Claims, "claims".into()));
        }
        let (items, rows): (Vec<_>, Vec<_>) = rows.into_iter().map(|(i, k)| (i, (k, None))).unzip();
        self.page.set(rows, None);
        let head = self.person_title(&person, &who, cx);
        let list = self.page.view(cx.processor(move |p: &mut Self, i: usize, _, cx| {
            let c = Theme::of(cx).c;
            // The rows of a group's card, with its Show all.
            let card = |row: Part, i: usize, name: &str, n: usize| {
                let shown = p.shown_in(name, n);
                let above = if i == 0 { tokens::SPACE_8 } else { px(0.) };
                in_column(row.draw(i, shown + usize::from(shown < n), &c), above)
            };
            let el = match items[i] {
                PersonItem::Head => in_column(p.person_head(&person, &who, cx), tokens::SPACE_4),
                PersonItem::Label(DECISIONS) => {
                    let md = decisions_markdown(&who.decisions);
                    let copy = kit::action("copy-decisions", "Copy", "copy", &c)
                        .on_click(cx.listener(move |p, _, _, cx| p.copy(md.clone(), "Decisions", cx)));
                    in_column(header(DECISIONS, &c).child(copy), px(28.))
                }
                PersonItem::Label(name) => in_column(header(name, &c), px(28.)),
                PersonItem::Decision(i) => {
                    let d = &who.decisions[i];
                    let id = format!("pdecision-{i}");
                    let row = p.said_in(&id, &d.text, meeting_title(&d.meeting), &d.meeting, true, cx);
                    let row = p.said_row(&id, row, &d.text, &d.meeting, std::slice::from_ref(&person), cx);
                    card(row, i, DECISIONS, who.decisions.len())
                }
                PersonItem::Meeting(i) => {
                    let row = p.meeting_row(&who.mine[i], Place::Other, cx);
                    card(row, i, MEETINGS, who.mine.len())
                }
                PersonItem::All(name, n, at) => card(Part::plain(p.all_row(name, n, cx)), at, name, n),
                PersonItem::Claims => in_column(div().children(p.section_el(&who.claims, cx)), px(28.)),
            };
            el.when(i + 1 == items.len(), |d| d.pb(px(48.))).into_any_element()
        }));
        kit::held(head, list)
    }

    fn person_title(&self, person: &str, who: &Person, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let count = plural(who.mine.len(), "meeting");
        let sub = if person.contains('@') {
            format!("{} · {count}", person.trim())
        } else {
            count
        };
        titled(
            back_bar(self.back_label(), cx),
            kit::title_bar(who.shown.clone(), Some(sub), &c),
        )
    }

    fn person_head(&self, person: &str, who: &Person, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let to = [person.to_string()];
        let mut groups: Vec<Div> = who.between.iter().filter_map(|b| self.section_el(b, cx)).collect();
        let mut said = Vec::new();
        for (i, (m, what)) in who.commitments.iter().enumerate() {
            let id = format!("commit-{i}");
            let row = self.said_in(&id, what, meeting_title(m), m, false, cx);
            said.push(self.said_row(&id, row, what, m, &to, cx));
        }
        if !said.is_empty() {
            let rows = self.folded("Commitments", said, cx);
            groups.push(group(header("Commitments", &c), rows, &c));
        }
        groups.push(self.raise_el(&who.shown, &who.points, cx));
        let mut asked = Vec::new();
        for (i, q) in who.questions.iter().enumerate() {
            let (id, m) = (format!("question-{i}"), &q.meeting);
            let row = self.said_in(&id, &q.text, meeting_title(m), m, false, cx);
            asked.push(self.said_row(&id, row, &q.text, m, &to, cx));
        }
        if !asked.is_empty() {
            let rows = self.folded("Open questions", asked, cx);
            groups.push(group(header("Open questions", &c), rows, &c));
        }
        div().flex().flex_col().gap(px(28.)).children(groups)
    }
}
