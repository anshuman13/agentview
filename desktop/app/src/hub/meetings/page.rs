// One meeting: title, time and state line, links, my actions, actions to review, summary, decisions, prep before it
// starts, my notes with templates, people, the series, and the transcript with a search field.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Input, Textarea};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use serde_json::json;

use super::list::{back_bar, header, line, muted};
use super::rules::{
    State, action_count, actions_of, countdown, day_label, display_name, in_series, is_event, is_solo, links_of,
    list_of, meeting_empty, meeting_state, my_actions, open_questions, others_of, page_meta, people_of, pins_of,
    prior_with, starts,
};
use super::text::{agenda_markdown, notes_template_chips, to_markdown};
use super::{Meetings, Transcript, View};
use crate::hub::now_ms;
use crate::hub::rows::{key, meeting_title, shown_title};
use crate::hub::tasks::search::match_hits;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, tokens};
use crate::workspace::files::char_ranges;

fn section(label: impl Into<String>, c: &Colors) -> Div {
    div().flex().flex_col().pb(tokens::SPACE_12).child(header(label, c))
}

fn body_text(s: &str, c: &Colors) -> Div {
    div()
        .px(tokens::SPACE_8)
        .text_color(c.fg)
        .children(s.lines().map(|l| div().min_h(px(18.)).child(l.to_string())))
}

impl Meetings {
    fn action_row(&self, r: &Row, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let done = text(r, "status") == "done";
        let row = r.clone();
        let due = crate::hub::time::at_time(r.get("at")).map(|a| crate::hub::time::when(a, now_ms()));
        line(
            SharedString::from(format!("action-{}", key(r))),
            shown_title(r),
            due,
            &c,
        )
        .child(
            div()
                .id(SharedString::from(format!("action-done-{}", key(r))))
                .flex_none()
                .size(px(14.))
                .rounded_full()
                .border_1()
                .border_color(c.border_strong)
                .when(done, |d| d.bg(c.accent).border_color(c.accent))
                .hover(|d| d.border_color(c.accent))
                .on_click(cx.listener(move |p, _, _, cx| {
                    let to = if text(&row, "status") == "done" { "open" } else { "done" };
                    p.patch_item(&row, json!({ "status": to }), cx);
                    p.say(if to == "done" { "Done" } else { "Reopened" }, cx);
                })),
        )
    }

    fn review_row(&self, r: &Row, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let k = key(r);
        let (yes, no) = (r.clone(), r.clone());
        line(SharedString::from(format!("review-{k}")), shown_title(r), None, &c)
            .child(
                Button::new(SharedString::from(format!("accept-{k}")))
                    .label("Accept")
                    .xsmall()
                    .primary()
                    .on_click(cx.listener(move |p, _, _, cx| {
                        p.patch_item(&yes, json!({ "status": "open" }), cx);
                        p.say("Accepted", cx);
                    })),
            )
            .child(
                Button::new(SharedString::from(format!("dismiss-{k}")))
                    .label("Dismiss")
                    .xsmall()
                    .ghost()
                    .on_click(cx.listener(move |p, _, _, cx| {
                        p.patch_item(&no, json!({ "status": "dismissed" }), cx);
                        p.say("Dismissed", cx);
                    })),
            )
    }

    fn open_line(&self, id: String, label: String, meta: String, m: &Row, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let to = m.clone();
        line(SharedString::from(id), label, Some(meta), &c)
            .cursor_pointer()
            .hover(|d| d.bg(c.list_hover))
            .on_click(cx.listener(move |p, _, window, cx| p.open_meeting(&to, window, cx)))
    }

    // What to know before the meeting: open actions, decisions and open questions of the last two meetings with its
    // people or title.
    fn prep_el(&self, m: &Row, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let meetings = self.meetings(cx);
        let prior = prior_with(m, &meetings, self.items(cx));
        let questions: Vec<_> = open_questions(&meetings, now_ms())
            .into_iter()
            .filter(|q| prior.iter().any(|p| key(&p.meeting) == key(&q.meeting)))
            .collect();
        if prior.iter().all(|p| p.open.is_empty() && p.decisions.is_empty()) && questions.is_empty() {
            return None;
        }
        let meta = |pm: &Row| {
            format!(
                "{} · {}",
                meeting_title(pm),
                starts(pm).map(day_label).unwrap_or_default()
            )
        };
        let mut rows: Vec<Stateful<Div>> = Vec::new();
        for (i, p) in prior.iter().enumerate() {
            for (j, r) in p.open.iter().enumerate() {
                rows.push(self.open_line(
                    format!("prep-a{i}-{j}"),
                    shown_title(r),
                    meta(&p.meeting),
                    &p.meeting,
                    cx,
                ));
            }
        }
        for (i, p) in prior.iter().enumerate() {
            for (j, d) in p.decisions.iter().enumerate() {
                let first = d.lines().next().unwrap_or("").to_string();
                rows.push(self.open_line(format!("prep-d{i}-{j}"), first, meta(&p.meeting), &p.meeting, cx));
            }
        }
        for (i, q) in questions.iter().enumerate() {
            rows.push(self.open_line(format!("prep-q{i}"), q.text.clone(), meta(&q.meeting), &q.meeting, cx));
        }
        let actions: Vec<String> = prior.iter().flat_map(|p| p.open.iter().map(shown_title)).collect();
        let asked: Vec<String> = questions.iter().map(|q| q.text.clone()).collect();
        let agenda = agenda_markdown(m, &actions, &asked);
        Some(
            div()
                .flex()
                .flex_col()
                .pb(tokens::SPACE_12)
                .child(
                    header("Prep", &c).child(
                        Button::new("copy-agenda")
                            .label("Copy agenda")
                            .ghost()
                            .xsmall()
                            .on_click(cx.listener(move |p, _, _, cx| p.copy(agenda.clone(), "Agenda", cx))),
                    ),
                )
                .children(rows),
        )
    }

    fn notes_el(&self, m: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let empty = self.notes.read(cx).value().trim().is_empty();
        let chips = empty.then(|| {
            let picks = Default::default();
            div()
                .flex()
                .gap(tokens::SPACE_4)
                .px(tokens::SPACE_8)
                .pb(tokens::SPACE_4)
                .children(notes_template_chips(m, &picks).into_iter().map(|(k, _)| {
                    let label = super::text::NOTES_TEMPLATES
                        .iter()
                        .find(|t| t.0 == k)
                        .map_or(k, |t| t.1);
                    Button::new(SharedString::from(format!("template-{k}")))
                        .label(label)
                        .ghost()
                        .xsmall()
                        .on_click(cx.listener(move |p, _, window, cx| p.use_template(k, window, cx)))
                }))
        });
        section("My notes", &c)
            .children(chips)
            .child(div().px(tokens::SPACE_8).child(Textarea::new(&self.notes)))
            .child(
                div().flex().px(tokens::SPACE_4).pt(tokens::SPACE_4).child(
                    Button::new("save-notes")
                        .label("Save notes")
                        .ghost()
                        .xsmall()
                        .on_click(cx.listener(|p, _, _, cx| {
                            p.save_notes(cx);
                            p.say("Notes saved", cx);
                        })),
                ),
            )
    }

    fn transcript_el(&self, m: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let open = self.transcript_open;
        let row = m.clone();
        let mut sec = div().flex().flex_col().pb(tokens::SPACE_12).child(
            header("Transcript", &c).child(
                Button::new("transcript-toggle")
                    .label(if open { "Hide" } else { "Show" })
                    .ghost()
                    .xsmall()
                    .on_click(cx.listener(move |p, _, _, cx| p.toggle_transcript(&row, cx))),
            ),
        );
        if !open {
            return sec;
        }
        let k = key(m);
        let got = self.transcript.as_ref().filter(|(at, _)| *at == k).map(|t| &t.1);
        sec = match got {
            None | Some(Transcript::Loading) => sec.child(muted("Loading", &c)),
            Some(Transcript::Failed(e)) => {
                let row = m.clone();
                sec.child(muted(format!("Could not load the transcript: {e}"), &c))
                    .child(
                        div().px(tokens::SPACE_4).child(
                            Button::new("transcript-retry")
                                .label("Retry")
                                .xsmall()
                                .on_click(cx.listener(move |p, _, _, cx| p.load_transcript(&row, cx))),
                        ),
                    )
            }
            Some(Transcript::Text(None)) => sec.child(muted("No transcript kept for this meeting", &c)),
            Some(Transcript::Text(Some(t))) => {
                let q = self.transcript_query.read(cx).value().trim().to_string();
                let mut hits_n = 0;
                let lines: Vec<Div> = t
                    .lines()
                    .map(|l| {
                        let hits = if q.is_empty() { Vec::new() } else { match_hits(l, &q) };
                        hits_n += usize::from(!hits.is_empty());
                        div()
                            .min_h(px(18.))
                            .child(StyledText::new(l.to_string()).with_highlights(char_ranges(l, &hits, c.accent)))
                    })
                    .collect();
                sec.child(
                    div()
                        .flex()
                        .items_center()
                        .gap(tokens::SPACE_8)
                        .px(tokens::SPACE_8)
                        .pb(tokens::SPACE_8)
                        .child(div().flex_1().child(Input::new(&self.transcript_query).small()))
                        .when(!q.is_empty(), |d| {
                            d.child(
                                div()
                                    .text_size(tokens::TEXT_SMALL)
                                    .text_color(c.fg_muted)
                                    .child(format!("{hits_n} lines")),
                            )
                        }),
                )
                .child(
                    div()
                        .px(tokens::SPACE_8)
                        .font_family(tokens::FONT_CODE)
                        .text_size(tokens::TEXT_SMALL)
                        .children(lines),
                )
            }
        };
        sec
    }

    pub fn page_el(&self, m: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let items = self.items(cx);
        let all = actions_of(items, m);
        let mine = my_actions(&all);
        let review: Vec<Row> = all
            .iter()
            .filter(|r| text(r, "status") == "suggested")
            .cloned()
            .collect();
        let pins = pins_of(&all);
        let count = action_count(items, m);
        let state = meeting_state(m, now);
        let event = is_event(m);
        let meta = page_meta(m, event);
        let decisions = list_of(text(m, "decisions"));
        let people = people_of(m);
        let others = others_of(m);
        let series = in_series(&self.meetings(cx)).contains(&key(m));
        let link = Some(text(m, "calendar_url").to_string()).filter(|u| u.starts_with("https://"));
        let md = to_markdown(m, &all);
        let head = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .px(tokens::SPACE_8)
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .text_size(tokens::TEXT_TITLE)
                    .text_color(c.fg_strong)
                    .child(meeting_title(m)),
            )
            .children(link.map(|url| {
                Button::new("meeting-calendar")
                    .label(if state == State::Live && !event {
                        "Join"
                    } else {
                        "Calendar"
                    })
                    .xsmall()
                    .when(state == State::Live, ButtonVariants::primary)
                    .on_click(move |_, _, cx| cx.open_url(&url))
            }))
            .child(
                Button::new("meeting-copy")
                    .label("Copy")
                    .ghost()
                    .xsmall()
                    .on_click(cx.listener(move |p, _, _, cx| p.copy(md.clone(), "Meeting", cx))),
            );
        let mut page = div()
            .flex()
            .flex_col()
            .child(back_bar(if event { "Event" } else { "Meetings" }, cx))
            .child(head)
            .when(!meta.is_empty(), |d| d.child(muted(meta, &c)))
            .when(state != State::Done, |d| {
                d.children(countdown(m, now).map(|t| muted(t, &c)))
            });
        let links = links_of(m);
        if !links.is_empty() {
            let rows = links.into_iter().enumerate().map(|(i, (title, url))| {
                let to = url.clone();
                line(("link", i), title, Some(url), &c)
                    .cursor_pointer()
                    .hover(|d| d.bg(c.list_hover))
                    .on_click(move |_, _, cx| cx.open_url(&to))
            });
            page = page.child(section("Links", &c).children(rows));
        }
        if event || !mine.is_empty() || review.is_empty() {
            let mut sec = section("My actions", &c);
            if count.total > 0 {
                sec = div()
                    .flex()
                    .flex_col()
                    .pb(tokens::SPACE_12)
                    .child(header("My actions", &c).child(format!("{} of {} done", count.done, count.total)));
            }
            if mine.is_empty() {
                let (title, hint) = meeting_empty(state, false);
                sec = sec.child(muted(format!("{title}. {hint}"), &c));
            }
            let rows: Vec<_> = mine.iter().map(|r| self.action_row(r, cx)).collect();
            page = page.child(sec.children(rows));
        }
        if event {
            return page.child(self.notes_el(m, cx));
        }
        if !review.is_empty() {
            let rows: Vec<_> = review.iter().map(|r| self.review_row(r, cx)).collect();
            page = page.child(section(format!("To review ({})", review.len()), &c).children(rows));
        }
        let summary = text(m, "summary").trim().to_string();
        page = page.child(if summary.is_empty() {
            let (title, hint) = meeting_empty(state, true);
            section("Summary", &c).child(muted(format!("{title}. {hint}"), &c))
        } else {
            section("Summary", &c).child(body_text(&summary, &c))
        });
        if !pins.is_empty() {
            page = page.child(
                section("Pinned", &c).children(
                    pins.iter()
                        .enumerate()
                        .map(|(i, r)| line(("pin", i), shown_title(r), None, &c)),
                ),
            );
        }
        if !decisions.is_empty() {
            page = page.child(
                section("Decisions", &c).children(
                    decisions
                        .iter()
                        .enumerate()
                        .map(|(i, d)| line(("decision", i), d.clone(), None, &c)),
                ),
            );
        }
        if matches!(state, State::Upcoming | State::Live) && !is_solo(m) {
            page = page.children(self.prep_el(m, cx));
        }
        page = page.child(self.notes_el(m, cx));
        if !others.is_empty() {
            page = page.child(
                section("They took on", &c).children(
                    others
                        .iter()
                        .enumerate()
                        .map(|(i, (who, what))| line(("other", i), what.clone(), Some(display_name(who)), &c)),
                ),
            );
        }
        if !people.is_empty() {
            let rows: Vec<_> = people
                .iter()
                .enumerate()
                .map(|(i, p)| {
                    let name = p.clone();
                    line(("person", i), display_name(p), None, &c)
                        .cursor_pointer()
                        .hover(|d| d.bg(c.list_hover))
                        .on_click(cx.listener(move |pg, _, window, cx| {
                            pg.go(View::Person(name.clone()), window, cx);
                        }))
                })
                .collect();
            page = page.child(section(format!("People ({})", people.len()), &c).children(rows));
        }
        if series {
            let to = m.clone();
            page = page.child(
                div().flex().px(tokens::SPACE_4).pb(tokens::SPACE_12).child(
                    Button::new("open-series")
                        .label("Open series")
                        .ghost()
                        .xsmall()
                        .on_click(cx.listener(move |p, _, window, cx| p.open_series(&to, window, cx))),
                ),
            );
        }
        if matches!(state, State::Done | State::Waiting | State::Missing) {
            page = page.child(self.transcript_el(m, cx));
        }
        page
    }
}
