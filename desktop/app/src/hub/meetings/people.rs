// The series page (cadence, people, what is open across it, its occurrences) and the person page (commitments, open
// questions, decisions with them, their meetings, and what is between us: Slack, mail, tasks and Library claims).
use std::collections::HashMap;
use std::rc::Rc;

use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};

use super::Meetings;
use super::deeds::points_of;
use super::inbox::{claims_mentioning, person_inbox};
use super::list::{back_bar, header, line, muted};
use super::modes::{Block, Line, To};
use super::rules::{
    Decision, Question, State, cadence_of, commitments_of, decision_log, decisions_with, list_of, meeting_state,
    meetings_of, name_of, next_in_series, open_questions, series_meetings, series_people, starts,
};
use super::text::decisions_markdown;
use crate::hub::long::in_column;
use crate::hub::menu;
use crate::hub::rows::{key, meeting_title, shown_title};
use crate::hub::time::{clock, week_day};
use crate::hub::wiki::index::ago;
use crate::hub::wiki::rules::{page_of, page_title};
use crate::hub::{Hub, now_ms};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

const DECISIONS_SHOWN: usize = 20;
const BLOCK_SHOWN: usize = 5;
// The key of a person's decisions among the sections that show all.
const DECISIONS: &str = "Decisions";

#[derive(Clone, Copy)]
enum PersonItem {
    Head,
    Decision(usize),
    AllDecisions,
    Meetings,
    Meeting(usize),
    Claims,
}

fn plural(n: usize, one: &str) -> String {
    if n == 1 {
        format!("1 {one}")
    } else {
        format!("{n} {one}s")
    }
}

fn title(s: String, c: &Colors) -> Div {
    div()
        .text_size(tokens::TEXT_LARGE_TITLE)
        .font_weight(FontWeight::MEDIUM)
        .text_color(c.fg_strong)
        .child(s)
}

pub struct Series {
    // Newest first, with how many open actions each has.
    members: Vec<Row>,
    left: Vec<usize>,
    // The open actions with their meeting, oldest meeting first.
    open: Vec<(Row, Row)>,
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
        Block::new("Slack DM", BLOCK_SHOWN, dm).uncounted(),
        Block::new(
            "Waiting on you",
            BLOCK_SHOWN,
            inbox.asks.iter().chain(&inbox.promises).map(Line::ask),
        ),
        Block::new("Unanswered mail", BLOCK_SHOWN, mail),
        Block::new("Open tasks", BLOCK_SHOWN, tasks),
    ];
    out.retain(|b| !b.lines.is_empty());
    out
}

impl Meetings {
    fn meeting_link(
        &self,
        id: String,
        label: String,
        meta: Option<String>,
        m: &Row,
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let to = m.clone();
        line(SharedString::from(id), label, meta, &c)
            .cursor_pointer()
            .hover(|d| d.bg(c.card_hover))
            .on_click(cx.listener(move |p, _, window, cx| p.open_meeting(&to, window, cx)))
    }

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
                open,
                members,
            }
        })
    }

    // The series as a list: all above its occurrences in one row, then those.
    pub fn series_list(&self, profile: String, series: String, cx: &mut Context<Self>) -> List {
        let s = self.series_of(&profile, &series, cx);
        let mut rows = vec![("page".to_string(), None)];
        rows.extend(s.members.iter().map(|m| (key(m), None)));
        let n = rows.len();
        self.page.set(rows, None);
        self.page.view(cx.processor(move |p: &mut Self, i: usize, _, cx| {
            let el = match i.checked_sub(1) {
                None => in_column(p.series_head(&s, cx), px(36.)),
                Some(i) => in_column(p.occurrence(&s, i, cx), px(0.)),
            };
            el.when(i + 1 == n, |d| d.pb(px(48.))).into_any_element()
        }))
    }

    fn occurrence(&self, s: &Series, i: usize, cx: &mut Context<Self>) -> Stateful<Div> {
        let (m, left) = (&s.members[i], s.left[i]);
        let decisions = list_of(text(m, "decisions")).len();
        let meta: Vec<String> = [
            (decisions > 0).then(|| plural(decisions, "decision")),
            (left > 0).then(|| format!("{left} open")),
        ]
        .into_iter()
        .flatten()
        .collect();
        let at = starts(m).unwrap_or(0);
        let label = format!("{}, {}", week_day(at, now_ms()), clock(at));
        self.meeting_link(format!("occurrence-{i}"), label, Some(meta.join(", ")), m, cx)
            .when(meeting_state(m, now_ms()) == State::Missing, |d| d.opacity(0.6))
    }

    fn series_head(&self, s: &Series, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let page = div().flex().flex_col().child(back_bar(self.back_label(), cx));
        let Some(first) = s.members.first() else {
            return page.child(muted("No meetings", &c));
        };
        let chips: Vec<String> = cadence_of(&s.members)
            .map(str::to_string)
            .into_iter()
            .chain((s.people > 0).then(|| {
                if s.people == 1 {
                    "1 person".to_string()
                } else {
                    format!("{} people", s.people)
                }
            }))
            .collect();
        let head = div()
            .flex()
            .items_center()
            .child(div().flex_1().child(title(meeting_title(first), &c)))
            .children(s.next.clone().map(|n| {
                Button::new("open-next")
                    .label("Open next")
                    .primary()
                    .xsmall()
                    .on_click(cx.listener(move |p, _, window, cx| p.open_meeting(&n, window, cx)))
            }));
        let open_rows: Vec<_> = s
            .open
            .iter()
            .enumerate()
            .map(|(i, (m, r))| {
                self.meeting_link(
                    format!("series-open-{i}"),
                    shown_title(r),
                    starts(m).map(|s| week_day(s, now_ms())),
                    m,
                    cx,
                )
            })
            .collect();
        page.child(head)
            .child(muted(chips.join(" · "), &c))
            .child(header("Open across the series", &c))
            .when(open_rows.is_empty(), |d| d.child(muted("Nothing open", &c)))
            .children(open_rows)
            .child(header(format!("Occurrences ({})", s.members.len()), &c))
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
                claims: Block::new("In the Library", BLOCK_SHOWN, claims),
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

    // The person as a list: all above the decisions in one row, then those and their meetings.
    pub fn person_list(&self, person: String, cx: &mut Context<Self>) -> List {
        let who = self.person_of(&person, cx);
        let total = who.decisions.len();
        let shown = if self.opened.contains(DECISIONS) {
            total
        } else {
            total.min(DECISIONS_SHOWN)
        };
        let mut rows = vec![(PersonItem::Head, "page".to_string())];
        rows.extend((0..shown).map(|i| (PersonItem::Decision(i), format!("decision:{i}"))));
        if shown < total {
            rows.push((PersonItem::AllDecisions, "all-decisions".into()));
        }
        rows.push((PersonItem::Meetings, "meetings".into()));
        rows.extend(
            who.mine
                .iter()
                .enumerate()
                .map(|(i, m)| (PersonItem::Meeting(i), key(m))),
        );
        if !who.claims.lines.is_empty() {
            rows.push((PersonItem::Claims, "claims".into()));
        }
        let (items, rows): (Vec<_>, Vec<_>) = rows.into_iter().map(|(i, k)| (i, (k, None))).unzip();
        self.page.set(rows, None);
        self.page.view(cx.processor(move |p: &mut Self, i: usize, _, cx| {
            let c = Theme::of(cx).c;
            let el = match items[i] {
                PersonItem::Head => in_column(p.person_head(&person, &who, cx), px(36.)),
                PersonItem::Decision(i) => {
                    let d = &who.decisions[i];
                    let title = Some(meeting_title(&d.meeting));
                    let id = format!("pdecision-{i}");
                    let row = p.meeting_link(id.clone(), d.text.clone(), title, &d.meeting, cx);
                    let to = [person.clone()];
                    in_column(p.said_row(&id, row, &d.text, &d.meeting, &to, cx), px(0.))
                }
                PersonItem::AllDecisions => {
                    let more = kit::more_row("all-decisions", format!("Show all {total}"), &c)
                        .pl(tokens::SPACE_8)
                        .rounded(tokens::R_DIALOG)
                        .on_click(cx.listener(|p, _, _, cx| {
                            p.opened.insert(DECISIONS.into());
                            cx.notify();
                        }));
                    in_column(more, px(0.))
                }
                PersonItem::Meetings => in_column(
                    div()
                        .child(header(format!("Meetings ({})", who.mine.len()), &c))
                        .when(who.mine.is_empty(), |d| d.child(muted("No meetings", &c))),
                    px(0.),
                ),
                PersonItem::Claims => in_column(div().children(p.section_el(&who.claims, cx)), px(0.)),
                PersonItem::Meeting(i) => {
                    let m = &who.mine[i];
                    let row = p.meeting_row(m, false, cx);
                    let menu = p.meeting_menu(m, cx);
                    in_column(menu::on_right_click(&format!("meeting-{}", key(m)), row, menu), px(0.))
                }
            };
            el.when(i + 1 == items.len(), |d| d.pb(px(48.))).into_any_element()
        }))
    }

    fn person_head(&self, person: &str, who: &Person, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let Person {
            shown,
            commitments,
            questions,
            decisions,
            mine,
            points,
            between,
            claims: _,
        } = who;
        let to = [person.to_string()];
        let email = person.contains('@').then(|| person.trim().to_string());
        let md = decisions_markdown(decisions);
        let sub = match &email {
            Some(e) => format!("{e} · {}", plural(mine.len(), "meeting")),
            None => plural(mine.len(), "meeting"),
        };
        let commit_rows: Vec<_> = commitments
            .iter()
            .enumerate()
            .map(|(i, (m, what))| {
                let id = format!("commit-{i}");
                let row = self.meeting_link(id.clone(), what.clone(), Some(meeting_title(m)), m, cx);
                self.said_row(&id, row, what, m, &to, cx)
            })
            .collect();
        let question_rows: Vec<_> = questions
            .iter()
            .enumerate()
            .map(|(i, q)| {
                let (id, m) = (format!("question-{i}"), &q.meeting);
                let row = self.meeting_link(id.clone(), q.text.clone(), Some(meeting_title(m)), m, cx);
                self.said_row(&id, row, &q.text, m, &to, cx)
            })
            .collect();
        let between: Vec<Div> = between.iter().filter_map(|b| self.section_el(b, cx)).collect();
        div()
            .flex()
            .flex_col()
            .child(back_bar(self.back_label(), cx))
            .child(title(shown.clone(), &c))
            .child(muted(sub, &c))
            .children(between)
            .when(!commit_rows.is_empty(), |d| {
                d.child(header(format!("Commitments ({})", commit_rows.len()), &c))
                    .children(commit_rows)
            })
            .child(self.raise_el(shown, points, cx))
            .when(!question_rows.is_empty(), |d| {
                d.child(header(format!("Open questions ({})", question_rows.len()), &c))
                    .children(question_rows)
            })
            .when(!decisions.is_empty(), |d| {
                d.child(
                    header(format!("Decisions ({})", decisions.len()), &c).child(
                        Button::new("copy-decisions")
                            .label("Copy")
                            .ghost()
                            .xsmall()
                            .on_click(cx.listener(move |p, _, _, cx| p.copy(md.clone(), "Decisions", cx))),
                    ),
                )
            })
    }
}
