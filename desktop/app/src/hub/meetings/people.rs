// The page of a person: commitments, open questions, decisions with them, their meetings, and what is between us (Slack,
// mail, tasks and Library claims).
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};

use super::Meetings;
use super::deeds::points_of;
use super::inbox::{claims_mentioning, person_inbox};
use super::list::{Part, Place, back_bar, group, header, titled};
use super::modes::{Block, Line, To};
use super::rules::{
    Decision, Question, commitments_of, decision_log, decisions_with, meetings_of, name_of, open_questions,
};
use super::text::decisions_markdown;
use crate::format::plural;
use crate::hub::Hub;
use crate::hub::long::in_column;
use crate::hub::rows::meeting_title;
use crate::hub::wiki::index::ago;
use crate::hub::wiki::rules::{page_of, page_title};
use crate::theme::{Theme, kit, tokens};
use crate::time::now_ms;

// The groups of a page that show all their rows, by their name in `opened`.
const DECISIONS: &str = "Decisions";
const MEETINGS: &str = "Meetings";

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
                    in_column(header(DECISIONS, &c).child(copy), tokens::SPACE_24)
                }
                PersonItem::Label(name) => in_column(header(name, &c), tokens::SPACE_24),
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
                PersonItem::Claims => in_column(div().children(p.section_el(&who.claims, cx)), tokens::SPACE_24),
            };
            el.when(i + 1 == items.len(), |d| d.pb(tokens::SPACE_48))
                .into_any_element()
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
        div().flex().flex_col().gap(tokens::SPACE_24).children(groups)
    }
}
