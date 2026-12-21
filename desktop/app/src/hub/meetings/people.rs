// The series page (cadence, people, what is open across it, its occurrences) and the person page (commitments, open
// questions, decisions with them, their meetings).
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};

use super::Meetings;
use super::list::{back_bar, header, line, muted};
use super::rules::{
    State, cadence_of, commitments_of, day_label, decision_log, decisions_with, list_of, meeting_state, meetings_of,
    name_of, next_in_series, open_questions, series_meetings, series_people, starts,
};
use super::text::decisions_markdown;
use crate::hub::now_ms;
use crate::hub::rows::{key, meeting_title, shown_title};
use crate::hub::time::clock;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, tokens};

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
        .font_weight(FontWeight::BOLD)
        .text_color(c.fg_strong)
        .child(s)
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

    pub fn series_el(&self, profile: &str, series: &str, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let meetings = self.meetings(cx);
        let members = series_meetings(&meetings, profile, series, now);
        let page = div().flex().flex_col().child(back_bar(self.back_label(), cx));
        let Some(first) = members.first() else {
            return page.child(muted("No meetings", &c));
        };
        let mut open: Vec<(Row, Row)> = Vec::new();
        for m in members.iter().rev() {
            let mut rows: Vec<Row> = self
                .items(cx)
                .iter()
                .filter(|r| {
                    hubstore::sync::num(r, "deleted") == 0
                        && text(r, "status") == "open"
                        && text(r, "profile") == profile
                        && text(r, "meeting_id") == text(m, "id")
                })
                .cloned()
                .collect();
            rows.sort_by_key(|r| hubstore::sync::num(r, "updated_at"));
            open.extend(rows.into_iter().map(|r| (m.clone(), r)));
        }
        let next = next_in_series(&meetings, profile, series, now);
        let people = series_people(&members);
        let chips: Vec<String> = cadence_of(&members)
            .map(str::to_string)
            .into_iter()
            .chain((!people.is_empty()).then(|| {
                if people.len() == 1 {
                    "1 person".to_string()
                } else {
                    format!("{} people", people.len())
                }
            }))
            .collect();
        let head = div()
            .flex()
            .items_center()
            .child(div().flex_1().child(title(meeting_title(first), &c)))
            .children(next.map(|n| {
                Button::new("open-next")
                    .label("Open next")
                    .primary()
                    .xsmall()
                    .on_click(cx.listener(move |p, _, window, cx| p.open_meeting(&n, window, cx)))
            }));
        let open_rows: Vec<_> = open
            .iter()
            .enumerate()
            .map(|(i, (m, r))| {
                self.meeting_link(
                    format!("series-open-{i}"),
                    shown_title(r),
                    starts(m).map(day_label),
                    m,
                    cx,
                )
            })
            .collect();
        let occurrences: Vec<_> = members
            .iter()
            .enumerate()
            .map(|(i, m)| {
                let decisions = list_of(text(m, "decisions")).len();
                let left = open.iter().filter(|(x, _)| key(x) == key(m)).count();
                let meta: Vec<String> = [
                    (decisions > 0).then(|| plural(decisions, "decision")),
                    (left > 0).then(|| format!("{left} open")),
                ]
                .into_iter()
                .flatten()
                .collect();
                let s = starts(m).unwrap_or(0);
                let el = self.meeting_link(
                    format!("occurrence-{i}"),
                    format!("{}, {}", day_label(s), clock(s)),
                    Some(meta.join(", ")),
                    m,
                    cx,
                );
                if meeting_state(m, now) == State::Missing {
                    el.opacity(0.6)
                } else {
                    el
                }
            })
            .collect();
        page.child(head)
            .child(muted(chips.join(" · "), &c))
            .child(header("Open across the series", &c))
            .when(open_rows.is_empty(), |d| d.child(muted("Nothing open", &c)))
            .children(open_rows)
            .child(header(format!("Occurrences ({})", members.len()), &c))
            .children(occurrences)
    }

    pub fn person_el(&self, person: &str, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let meetings = self.meetings(cx);
        let shown = name_of(&meetings, person);
        let mine = meetings_of(&meetings, person);
        let email = person.contains('@').then(|| person.trim().to_string());
        let commitments = commitments_of(&meetings, person);
        let questions: Vec<_> = open_questions(&mine, now);
        let decisions = decisions_with(decision_log(&meetings), person);
        let md = decisions_markdown(&decisions);
        let sub = match &email {
            Some(e) => format!("{e} · {}", plural(mine.len(), "meeting")),
            None => plural(mine.len(), "meeting"),
        };
        let commit_rows: Vec<_> = commitments
            .iter()
            .enumerate()
            .map(|(i, (m, what))| self.meeting_link(format!("commit-{i}"), what.clone(), Some(meeting_title(m)), m, cx))
            .collect();
        let question_rows: Vec<_> = questions
            .iter()
            .enumerate()
            .map(|(i, q)| {
                self.meeting_link(
                    format!("question-{i}"),
                    q.text.clone(),
                    Some(meeting_title(&q.meeting)),
                    &q.meeting,
                    cx,
                )
            })
            .collect();
        let decision_rows: Vec<_> = decisions
            .iter()
            .take(20)
            .enumerate()
            .map(|(i, d)| {
                self.meeting_link(
                    format!("pdecision-{i}"),
                    d.text.clone(),
                    Some(meeting_title(&d.meeting)),
                    &d.meeting,
                    cx,
                )
            })
            .collect();
        let meeting_rows: Vec<_> = mine.iter().map(|m| self.meeting_row(m, false, cx)).collect();
        div()
            .flex()
            .flex_col()
            .child(back_bar(self.back_label(), cx))
            .child(title(shown, &c))
            .child(muted(sub, &c))
            .when(!commit_rows.is_empty(), |d| {
                d.child(header(format!("Commitments ({})", commit_rows.len()), &c))
                    .children(commit_rows)
            })
            .when(!question_rows.is_empty(), |d| {
                d.child(header(format!("Open questions ({})", question_rows.len()), &c))
                    .children(question_rows)
            })
            .when(!decision_rows.is_empty(), |d| {
                d.child(
                    header(format!("Decisions ({})", decisions.len()), &c).child(
                        Button::new("copy-decisions")
                            .label("Copy")
                            .ghost()
                            .xsmall()
                            .on_click(cx.listener(move |p, _, _, cx| p.copy(md.clone(), "Decisions", cx))),
                    ),
                )
                .children(decision_rows)
            })
            .child(header(format!("Meetings ({})", mine.len()), &c))
            .when(mine.is_empty(), |d| d.child(muted("No meetings", &c)))
            .children(meeting_rows)
    }
}
