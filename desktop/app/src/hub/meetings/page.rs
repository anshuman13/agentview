// One meeting under its held title. Before it and while it runs come Prep and the notes, after it the summary, the
// decisions, the actions, the notes and the transcript. A part without content does not show; what can be added stands as
// a button at the end.
use std::ops::Range;
use std::rc::Rc;

use gpui_kit::component::input::Textarea;
use gpui_kit::component::text::TextView;
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};

use super::acts::add_line;
use super::deeds::{points_for, said_line};
use super::groups::{calendar_url, join_url};
use super::list::{Part, back_bar, group, header, muted, titled, wrapped};
use super::rules::{
    Prior, Question, State, actions_of, display_name, first_name, host, is_call, is_solo, links_of, list_of,
    meeting_state, my_actions, no_summary, open_questions, others_of, page_time, people_count, people_of, pins_of,
    prior_with, starts, to_review,
};
use super::text::{NOTES_TEMPLATES, agenda_markdown, notes_template_chips, to_markdown};
use super::{ACTIONS, Meetings, NOTES, Transcript, View};
use crate::format::plural;
use crate::hub::long::{card_row, in_column};
use crate::hub::rows::{key, meeting_title, written};
use crate::hub::tasks::parts::task_title;
use crate::hub::tasks::search::match_hits;
use crate::theme::kit::Tip as _;
use crate::theme::menu::{self, Entry};
use crate::theme::{Theme, kit, tokens};
use crate::time::{now_ms, week_day};
use crate::workspace::files::char_ranges;

// Between two parts of the page.
const GAP: Pixels = px(28.);
// The key of Prep among the groups that show all their rows.
const PREP: &str = "Prep";

// The last two meetings with the same people or title, and what is still open from them.
pub struct Prep {
    prior: Vec<Prior>,
    questions: Vec<Question>,
    // Points that wait for this meeting.
    points: Vec<Row>,
}

pub struct Said {
    lines: Vec<(Range<usize>, Vec<usize>)>,
}

impl Meetings {
    // A row with something said in a meeting. It opens the meeting, at the line itself when that is a decision.
    pub(super) fn said_in(
        &self,
        id: &str,
        said: &str,
        under: String,
        m: &Row,
        decision: bool,
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let (to, line) = (m.clone(), decision.then(|| said.trim().to_string()));
        kit::stop(kit::row(SharedString::from(id.to_string()), &c), &c, cx)
            .child(wrapped(said.to_string(), Some(under), &c))
            .on_click(cx.listener(move |p, _, window, cx| match &line {
                Some(line) => p.open_decision(key(&to), line.clone(), window, cx),
                None => p.open_meeting(&to, window, cx),
            }))
    }

    // What to know before the meeting: points to raise, then the open actions, open questions and decisions of the last
    // two meetings with its people or title.
    fn prep_el(&self, m: &Row, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let prep = self.prep.get((self.hub.read(cx).stamp(), key(m)), || {
            let meetings = self.meetings(cx);
            let prior = prior_with(m, meetings, self.items(cx));
            let questions = open_questions(meetings, now)
                .into_iter()
                .filter(|q| prior.iter().any(|p| key(&p.meeting) == key(&q.meeting)))
                .collect();
            Prep {
                points: points_for(m, self.items(cx), meetings),
                prior,
                questions,
            }
        });
        let Prep {
            prior,
            questions,
            points,
        } = &*prep;
        let title = meeting_title(m);
        let from = |what: &str, of: &Row| {
            let day = starts(of).map(|s| week_day(s, now)).unwrap_or_default();
            let of = meeting_title(of);
            if of == title {
                format!("{what} {day}")
            } else {
                format!("{what} {day} in {of}")
            }
        };
        let raise_to = self.raise_to(m, None, cx);
        let mut rows = self.point_rows(points, false, cx);
        for (i, p) in prior.iter().enumerate() {
            for (j, r) in p.open.iter().enumerate() {
                let id = format!("prep-a{i}-{j}");
                let under = from("Open since", &p.meeting);
                let row = self.said_in(&id, &task_title(r), under, &p.meeting, false, cx);
                rows.push(Part::with_menu(&id, row, self.action_menu(r, &p.meeting, cx)));
            }
        }
        for (i, q) in questions.iter().enumerate() {
            let id = format!("prep-q{i}");
            let row = self.said_in(&id, &q.text, from("Asked", &q.meeting), &q.meeting, false, cx);
            rows.push(self.said_row(&id, row, &q.text, m, &raise_to, cx));
        }
        for (i, p) in prior.iter().enumerate() {
            for (j, d) in p.decisions.iter().enumerate() {
                let id = format!("prep-d{i}-{j}");
                let row = self.said_in(&id, d, from("Decided", &p.meeting), &p.meeting, true, cx);
                rows.push(self.said_row(&id, row, d, m, &raise_to, cx));
            }
        }
        if rows.is_empty() {
            return None;
        }
        let actions: Vec<String> = prior.iter().flat_map(|p| p.open.iter().map(task_title)).collect();
        let asked: Vec<String> = questions.iter().map(|q| q.text.clone()).collect();
        let to_raise: Vec<String> = points
            .iter()
            .map(|r| {
                let who = first_name(&display_name(text(r, "people")));
                format!("{who}: {}", task_title(r))
            })
            .collect();
        let agenda = agenda_markdown(m, &to_raise, &actions, &asked);
        let copy = kit::action("copy-agenda", "Copy agenda", "copy", &c)
            .on_click(cx.listener(move |p, _, _, cx| p.copy(agenda.clone(), "Agenda", cx)));
        let rows = self.folded(PREP, rows, cx);
        Some(group(header(PREP, &c).child(copy), rows, &c))
    }

    // Shows a part that is empty, with the focus in its field.
    fn open_part(&mut self, part: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.opened.insert(part.to_string());
        let field = if part == NOTES {
            self.notes.input.focus_handle(cx)
        } else {
            self.action.input.focus_handle(cx)
        };
        field.focus(window, cx);
        cx.notify();
    }

    // The notes, which save by themselves. Empty ones show only before the meeting, or when asked for.
    fn notes_el(&self, m: &Row, ahead: bool, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let empty = self.notes.text(cx).trim().is_empty();
        let clash = self.notes.line(
            "meeting-notes-line",
            text(m, "notes"),
            &written(m, "notes", now_ms()),
            cx.listener(|p, pick, window, cx| p.settle_notes(*pick, window, cx)),
            &c,
            cx,
        );
        if empty && !ahead && clash.is_none() && !self.opened.contains(NOTES) {
            return None;
        }
        let chips = empty.then(|| {
            let picks = Default::default();
            div()
                .flex()
                .gap(tokens::SPACE_6)
                .children(notes_template_chips(m, &picks).into_iter().map(|(k, _)| {
                    let label = NOTES_TEMPLATES.iter().find(|t| t.0 == k).map_or(k, |t| t.1);
                    kit::chip(SharedString::from(format!("template-{k}")), label, false, &c)
                        .on_click(cx.listener(move |p, _, window, cx| p.use_template(k, window, cx)))
                }))
        });
        let saved = self.saved.is_some().then(|| div().flex_none().child("Saved"));
        let head = header("Notes", &c).children(saved).children(self.unmade_el(m, cx));
        let field = kit::card(&c)
            .p(tokens::SPACE_4)
            .child(Textarea::new(&self.notes.input).appearance(false))
            .children(clash);
        Some(kit::group(head, field).children(chips))
    }

    // The transcript's lines as ranges of its text, with what the search found in each.
    fn said(&self, m: &Row, cx: &App) -> Option<(Rc<Said>, &str)> {
        let k = key(m);
        let (_, got) = self
            .transcript
            .as_ref()
            .filter(|(at, _)| *at == k && self.transcript_open)?;
        let Transcript::Text(Some(t)) = got else { return None };
        let q = self.transcript_query.read(cx).value().trim().to_string();
        let said = self.said.get((k, t.len(), q.clone()), || {
            let start = |l: &str| l.as_ptr() as usize - t.as_ptr() as usize;
            let lines = t.lines().map(|l| {
                let hits = if q.is_empty() { Vec::new() } else { match_hits(l, &q) };
                (start(l)..start(l) + l.len(), hits)
            });
            Said { lines: lines.collect() }
        });
        Some((said, t))
    }

    // The transcript's heading, which opens it, and what stands above the lines or in for them.
    fn transcript_head(&self, m: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let open = self.transcript_open;
        let row = m.clone();
        let (tip, icon) = if open {
            ("Hide the transcript", "chevron-down")
        } else {
            ("Show the transcript", "chevron-right")
        };
        let head = kit::stop(header("Transcript", &c).id("transcript-toggle"), &c, cx)
            .rounded(tokens::R_ROW)
            .cursor_pointer()
            .hover(|d| d.bg(c.card_hover))
            .child(kit::icon(icon, px(14.), c.fg_muted))
            .tip(tip)
            .on_click(cx.listener(move |p, _, _, cx| p.toggle_transcript(&row, cx)));
        let head = div().child(head);
        if !open {
            return head;
        }
        let k = key(m);
        let got = self.transcript.as_ref().filter(|(at, _)| *at == k).map(|t| &t.1);
        let body = match got {
            None | Some(Transcript::Loading) => kit::loading("transcript-loading", 3),
            Some(Transcript::Failed(e)) => {
                let row = m.clone();
                let retry = kit::button("transcript-retry", "Retry", &c)
                    .on_click(cx.listener(move |p, _, _, cx| p.load_transcript(&row, cx)));
                kit::failed(format!("Could not load the transcript: {e}"), Some(retry), &c)
            }
            Some(Transcript::Text(None)) => kit::empty("No transcript kept for this meeting", &c),
            Some(Transcript::Text(Some(_))) => {
                let searched = !self.transcript_query.read(cx).value().trim().is_empty();
                let found = self.said(m, cx).filter(|_| searched).map(|(said, _)| {
                    let n = said.lines.iter().filter(|(_, hits)| !hits.is_empty()).count();
                    div()
                        .flex_none()
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child(plural(n, "line"))
                });
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .child(kit::search(&self.transcript_query, &c))
                    .children(found)
            }
        };
        kit::group(head, body)
    }

    // The meeting under its held title as a list: all above the transcript in one row, the transcript's lines, and the way
    // to its series.
    pub fn page_list(&mut self, m: Row, cx: &mut Context<Self>) -> Div {
        let notes = self.notes.input.focus_handle(cx);
        let mut rows = vec![("page".to_string(), Some(notes))];
        let kept = self.transcript_open || meeting_state(&m, now_ms()) == State::Done;
        if kept {
            rows.push(("transcript".into(), Some(self.transcript_query.focus_handle(cx))));
        }
        let first = rows.len();
        // The number of lines, and once they are there the one a hit opens at.
        let (lines, at) = match self.said(&m, cx) {
            None => (0, None),
            Some((said, t)) => {
                let line = |i: usize| (i, t[said.lines[i].0.clone()].trim().to_string());
                let at = self.jump.as_ref().map(|words| said_line(t, words).map(line));
                (said.lines.len(), at)
            }
        };
        let mut cursor = None;
        if let Some(at) = at {
            self.jump = None;
            self.page.ask();
            if let Some((i, line)) = at {
                cursor = Some(first + i);
                self.mark(line, cx);
            }
        }
        rows.extend((0..lines).map(|i| (format!("line:{i}"), None)));
        if self.is_series(&m, cx) {
            rows.push(("series".into(), None));
        }
        let n = rows.len();
        self.page.set(rows, cursor);
        let head = self.head_el(&m, cx);
        let list = self.page.view(cx.processor(move |p: &mut Self, i: usize, _, cx| {
            let el = if i == 0 {
                in_column(p.page_el(&m, cx), tokens::SPACE_4)
            } else if i < first {
                in_column(p.transcript_head(&m, cx), GAP)
            } else if i < first + lines {
                p.line_row(&m, i - first, lines, cx)
            } else {
                in_column(p.series_link(&m, cx), GAP)
            };
            el.when(i + 1 == n, |d| d.pb(px(48.))).into_any_element()
        }));
        kit::held(head, list)
    }

    // Line `i` of the `n` lines of the transcript.
    fn line_row(&self, m: &Row, i: usize, n: usize, cx: &App) -> Div {
        let c = Theme::of(cx).c;
        let said = self.said(m, cx);
        let line = said.as_ref().and_then(|(s, t)| {
            let (at, hits) = s.lines.get(i)?;
            Some((&t[at.clone()], hits.as_slice()))
        });
        let (l, hits) = line.unwrap_or_default();
        let (top, last) = (i == 0, i + 1 == n);
        let marked = self.marked.as_ref().is_some_and(|(said, _)| said == l.trim());
        let row = div()
            .px(kit::ROW_PAD)
            .when(top, |d| d.pt(tokens::SPACE_8))
            .when(last, |d| d.pb(tokens::SPACE_8))
            .when(marked, |d| d.bg(c.accent_soft))
            .font_family(tokens::FONT_CODE)
            .text_size(tokens::TEXT_SMALL)
            .child(
                div()
                    .min_h(px(18.))
                    .child(StyledText::new(l.to_string()).with_highlights(char_ranges(l, hits, c.accent))),
            );
        let above = if top { tokens::SPACE_8 } else { px(0.) };
        in_column(card_row(row.into_any_element(), top, last, None, &c), above)
    }

    fn series_link(&self, m: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let to = m.clone();
        let link = kit::stop(kit::more_link("open-series", "Open series", &c), &c, cx)
            .rounded(tokens::R_ROW)
            .on_click(cx.listener(move |p, _, window, cx| p.open_series(&to, window, cx)));
        div().flex().child(link)
    }

    // Back, the title with Join, Copy and Calendar, and under it the time and who is in it.
    fn head_el(&self, m: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let join = join_url(m, now)
            .map(|url| kit::primary("meeting-join", "Join", "play", &c).on_click(move |_, _, cx| cx.open_url(&url)));
        let calendar = calendar_url(m).map(|url| {
            kit::icon_button("meeting-calendar", "calendar", &c)
                .tip("Open in calendar")
                .on_click(move |_, _, cx| cx.open_url(&url))
        });
        let md = to_markdown(m, &actions_of(self.items(cx), m));
        let copy = kit::icon_button("meeting-copy", "copy", &c)
            .tip("Copy as Markdown")
            .on_click(cx.listener(move |p, _, _, cx| p.copy(md.clone(), "Meeting", cx)));
        let title = kit::title_bar(meeting_title(m), None, &c)
            .children(join)
            .child(copy)
            .children(calendar);

        let people = people_of(m);
        let mut names: Vec<String> = Vec::new();
        let mut entries: Vec<Entry> = Vec::new();
        for p in &people {
            let name = display_name(p);
            let who = p.clone();
            let open = move |pg: &mut Self, window: &mut Window, cx: &mut Context<Self>| {
                pg.go(View::Person(who.clone()), window, cx);
            };
            entries.push(self.entry(name.clone(), "person", open, cx));
            names.push(name);
        }
        let mut at = page_time(m, now);
        let count = (!people.is_empty()).then(|| {
            let label = people_count(people.len());
            menu::count("meeting-people", label, names.join(", "), entries, c.fg_muted)
        });
        if count.is_some() && !at.is_empty() {
            at.push_str(" \u{b7}");
        }
        let under = div()
            .flex()
            .items_center()
            .text_color(c.fg_muted)
            .child(div().min_w_0().truncate().child(at))
            .children(count);
        let title = div().flex().flex_col().child(title).child(under);
        titled(back_bar(self.back_label(), cx), title)
    }

    fn summary_el(&self, m: &Row, state: State, cx: &App) -> Option<Div> {
        let c = Theme::of(cx).c;
        let summary = text(m, "summary").trim().to_string();
        if summary.is_empty() {
            let due = matches!(state, State::Done | State::Waiting | State::Missing);
            return due.then(|| muted(no_summary(state), &c).px(tokens::SPACE_4));
        }
        let id = ElementId::Name(format!("summary-{}", key(m)).into());
        let body = kit::card(&c)
            .px(kit::ROW_PAD)
            .py(tokens::SPACE_12)
            .text_color(c.fg)
            .child(TextView::markdown(id, summary));
        Some(kit::group(header("Summary", &c), body))
    }

    fn decisions_el(&self, m: &Row, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let decisions = list_of(text(m, "decisions"));
        let raise_to = self.raise_to(m, None, cx);
        let mut rows = Vec::new();
        for (i, d) in decisions.iter().enumerate().filter(|(_, d)| !d.trim().is_empty()) {
            let id = format!("decision-{i}");
            let mut row = kit::still_row(SharedString::from(id.clone())).child(wrapped(d.clone(), None, &c));
            if self.marked.as_ref().is_some_and(|(said, _)| said == d.trim()) {
                row = self.page.mark(row).bg(c.accent_soft);
            }
            rows.push(self.said_row(&id, row, d, m, &raise_to, cx));
        }
        (!rows.is_empty()).then(|| group(header("Decisions", &c), rows, &c))
    }

    // What the others in the meeting said they would do.
    fn others_el(&self, m: &Row, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let mut rows = Vec::new();
        for (i, (who, what)) in others_of(m).iter().enumerate() {
            let id = format!("other-{i}");
            let row = kit::still_row(SharedString::from(id.clone()))
                .child(wrapped(what.clone(), None, &c))
                .child(kit::meta(display_name(who), c.fg_muted));
            let to = self.raise_to(m, Some(who), cx);
            rows.push(self.said_row(&id, row, what, m, &to, cx));
        }
        (!rows.is_empty()).then(|| group(header("They took on", &c), rows, &c))
    }

    // The documents of the meeting. Its call is behind Join.
    fn links_el(&self, m: &Row, cx: &App) -> Option<Div> {
        let c = Theme::of(cx).c;
        let mut rows = Vec::new();
        for (i, (title, url)) in links_of(m).into_iter().filter(|(_, url)| !is_call(url)).enumerate() {
            let row = kit::stop(kit::row(("link", i), &c), &c, cx)
                .child(kit::lines(title, None, &c))
                .child(kit::meta(host(&url).to_string(), c.fg_muted))
                .on_click(move |_, _, cx| cx.open_url(&url));
            rows.push(Part::plain(row));
        }
        (!rows.is_empty()).then(|| group(header("Links", &c), rows, &c))
    }

    // Everything of the meeting but its title and transcript.
    fn page_el(&self, m: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let state = meeting_state(m, now_ms());
        let ahead = matches!(state, State::Upcoming | State::Live);
        let all = actions_of(self.items(cx), m);

        let mut pins = Vec::new();
        for r in &pins_of(&all) {
            pins.push(self.pin_row(r, &c, cx));
        }
        let mut mine = Vec::new();
        for r in &my_actions(&all) {
            mine.push(self.action_row(r, m, cx));
        }
        let adding = self.opened.contains(ACTIONS) || !self.action.text(cx).trim().is_empty();
        if adding {
            mine.push(Part::plain(add_line("action-field", "add", &self.action.input, &c)));
        }
        let mut review = Vec::new();
        for r in &to_review(&all) {
            review.push(self.review_row(r, m, cx));
        }
        let part = |label: &str, rows: Vec<Part>| (!rows.is_empty()).then(|| group(header(label, &c), rows, &c));

        let prep = if ahead && !is_solo(m) {
            self.prep_el(m, cx)
        } else {
            None
        };
        let notes = self.notes_el(m, ahead, cx);
        let mut adds = Vec::new();
        if !adding {
            let add = kit::action("add-action", "Add an action", "add", &c);
            adds.push(add.on_click(cx.listener(|p, _, window, cx| p.open_part(ACTIONS, window, cx))));
        }
        if notes.is_none() {
            let add = kit::action("add-notes", "Write notes", "add", &c);
            adds.push(add.on_click(cx.listener(|p, _, window, cx| p.open_part(NOTES, window, cx))));
        }
        let (first, last) = if ahead { (notes, None) } else { (None, notes) };
        div()
            .flex()
            .flex_col()
            .gap(GAP)
            .children(prep)
            .children(first)
            .children(self.summary_el(m, state, cx))
            .children(part("Pinned", pins))
            .children(self.decisions_el(m, cx))
            .children(part("My actions", mine))
            .children(part("To review", review))
            .children(self.others_el(m, cx))
            .children(last)
            .children(self.links_el(m, cx))
            .when(!adds.is_empty(), |d| {
                d.child(div().flex().ml(-tokens::SPACE_4).gap(tokens::SPACE_4).children(adds))
            })
    }
}
