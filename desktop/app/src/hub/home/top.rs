// The one thing on top of Home: which it is, its words and its buttons.
use std::rc::Rc;

use gpui_kit::component::input::Textarea;
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, parse_times, text};

use super::first::{FULL, Kind, Meet, Need, OFFLINE, Waiting, asks, later, order};
use super::send::{Stage, can_reply, draft_of, you_decide};
use super::today::{Today, span_of};
use super::trouble::CALENDAR;
use super::{Home, OpenMeeting, OpenTask, Said, View};
use crate::chat::{answered_line, decided_line};
use crate::format::plural;
use crate::hub::Full;
use crate::hub::meetings::deeds::points_for;
use crate::hub::rows::{deleted, key, meeting_title};
use crate::hub::setup::rules::{Kind as Does, SetupRow};
use crate::hub::tasks::actions;
use crate::hub::tasks::parts::task_title;
use crate::hub::tasks::rules::task_origin;
use crate::needs::{Ask, Call};
use crate::protocol::ClientMessage;
use crate::store;
use crate::theme::menu::{self, Entry};
use crate::theme::rest;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, keys, kit, tokens};
use crate::time::{at_time, clock, now_ms};

const MIN: i64 = 60_000;
const ABSENT: &str = "As it was at";
// More of a message or a reply is read on its own page, so Home stays one page.
const LINES: usize = 4;
const REPLY_H: Pixels = px(200.);

#[derive(Clone, Copy)]
enum Look {
    Plain,
    Outlined,
    Filled,
}

// Who asks, by the first name when Slack gives the whole one.
pub fn who(r: &Row) -> &str {
    let name = people(r);
    if text(r, "source") == "slack" {
        name.split(' ').next().unwrap_or(name)
    } else {
        name
    }
}

fn people(r: &Row) -> &str {
    text(r, "people").split(" · ").next().unwrap_or_default().trim()
}

// Something a person asked for in Slack or mail. A date moves it to its day, as with any other task.
fn is_ask(r: &Row) -> bool {
    matches!(text(r, "status"), "open" | "suggested")
        && at_time(r.get("at")).is_none()
        && matches!(text(r, "source"), "slack" | "gmail" | "mail")
        && !text(r, "id").starts_with("said:")
        && !people(r).is_empty()
}

fn need_of(r: &Row) -> Option<Need> {
    if deleted(r) {
        return None;
    }
    let kind = if is_ask(r) {
        // Someone else does it.
        if text(r, "status") == "open" && !text(r, "assignee").is_empty() {
            return None;
        }
        if draft_of(r).is_some() {
            Kind::Drafted
        } else {
            Kind::Ask
        }
    } else if text(r, "status") == "suggested" {
        Kind::Confirm
    } else {
        return None;
    };
    let made = parse_times(r.get("field_times")).get("source").copied();
    Some(Need {
        key: format!("task:{}", key(r)),
        kind,
        at: made.unwrap_or_else(|| num(r, "updated_at")),
    })
}

fn web_link(m: &Row) -> Option<String> {
    let url = text(m, "calendar_url");
    (url.starts_with("https://") || url.starts_with("http://")).then(|| url.to_string())
}

// A part that broke, or the sign-in no chat starts without. One that was never set up can wait.
fn is_fault(r: &SetupRow) -> bool {
    r.state != "missing" || r.action.as_ref().is_some_and(|a| a.kind == Does::SignIn)
}

// "two points", as a person says it.
fn count_words(n: usize) -> String {
    const WORDS: [&str; 10] = [
        "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
    ];
    let word = WORDS
        .get(n.wrapping_sub(1))
        .map_or_else(|| n.to_string(), |w| (*w).to_owned());
    format!("{word} {}", if n == 1 { "point" } else { "points" })
}

fn meeting_head(m: &Row, joined: bool, now: i64) -> String {
    let (title, (starts, ends)) = (meeting_title(m), span_of(m));
    if joined && starts <= now {
        return format!("{title} is on until {}", clock(ends));
    }
    let minutes = |ms: i64| plural(usize::try_from(ms / MIN).unwrap_or(0), "minute");
    match starts - now {
        left if left > 0 => format!("{title} starts in {}", minutes(left + MIN - 1)),
        left if left > -MIN => format!("{title} starts now"),
        left => format!("{title} started {} ago", minutes(-left)),
    }
}

fn full_head(f: &Full) -> String {
    let who = match f.accounts {
        1 => "Your account is",
        2 => "Both accounts are",
        _ => "All accounts are",
    };
    format!("{who} full until {}", clock(f.until))
}

// "The work calendar does not sync: no answer" is what is wrong and why.
fn fault_words(r: &SetupRow, checked: Option<i64>) -> (String, String) {
    let (head, why) = r.text.split_once(": ").unwrap_or((&r.text, ""));
    let at = checked.filter(|_| r.id.starts_with(CALENDAR));
    let line = at.map(|at| {
        format!(
            "Meetings are as they were at {}. New ones are missing until then.",
            clock(at)
        )
    });
    (head.to_owned(), line.unwrap_or_else(|| crate::format::capital(why)))
}

impl Home {
    // The keys of what needs you, the first one on top. None until it is known.
    pub(super) fn order(&self, t: &Today, cx: &App) -> Option<Vec<String>> {
        let (hub, now) = (self.hub.read(cx), now_ms());
        let offline = hub.unsynced.is_some();
        let setup = self.setup.read(cx);
        let known = !hub.reading() && setup.known && self.needs.read(cx).calls().is_some();
        if !offline && !known {
            return None;
        }
        let (faults, missing): (Vec<_>, Vec<_>) = setup.rows().iter().partition(|r| is_fault(r));
        let gone = |r: &&Row| !self.sent.contains(&key(r));
        let mut needs: Vec<Need> = hub.rows("items").iter().filter(gone).filter_map(need_of).collect();
        let mut away = self.kept.away.clone();
        for r in hub.rows("items") {
            if let Some(until) = at_time(r.get("snoozed_until")) {
                away.insert(format!("task:{}", key(r)), until);
            }
        }
        needs.extend(self.needs.read(cx).calls().into_iter().flatten().map(|c| Need {
            key: format!("chat:{}", c.row),
            kind: Kind::Chat,
            at: c.at,
        }));
        needs.extend(missing.iter().map(|r| Need {
            key: r.id.clone(),
            kind: Kind::Setup,
            at: 0,
        }));
        let meetings = t.all.iter().map(|m| {
            let (starts, ends) = span_of(m);
            Meet {
                key: key(m),
                starts,
                ends,
                link: web_link(m).is_some(),
                joined: self.kept.joined.contains_key(&key(m)),
            }
        });
        let mut out = order(
            &Waiting {
                offline,
                full: hub.full(now).is_some(),
                connections: faults.iter().map(|r| r.id.clone()).collect(),
                meetings: meetings.collect(),
                needs,
                away,
            },
            now,
        );
        // What you write or send now keeps its place.
        if let Some(busy) = self.busy_with().map(|r| format!("task:{}", key(r)))
            && let Some(i) = out.iter().position(|k| *k == busy)
        {
            out[..=i].rotate_right(1);
        }
        Some(out)
    }

    pub(super) fn now_page(&mut self, t: &Today, now: i64, window: &mut Window, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let column = super::list::column();
        let Some(order) = self.order(t, cx) else {
            return column;
        };
        let first = order.first().cloned();
        let top = first
            .as_deref()
            .and_then(|k| self.top(k, t, now, &c, window, cx))
            .unwrap_or_else(|| self.quiet(t, now, &c));
        column
            .child(div().pt(tokens::SPACE_4).pb(px(26.)).child(top))
            .child(self.day_rows(t, first.as_deref(), now, cx))
    }

    fn quiet(&self, t: &Today, now: i64, c: &Colors) -> Div {
        let empty = "Nothing is planned for today. Write in the chat what you want to get done.";
        let line = self.trouble.back(now).or_else(|| t.day.is_empty().then_some(empty));
        words("Nothing needs you now", line.unwrap_or_default(), c)
    }

    fn top(
        &mut self,
        k: &str,
        t: &Today,
        now: i64,
        c: &Colors,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Option<Div> {
        let rests = self.rest.of(k, cx);
        if k == OFFLINE {
            return Some(self.offline(rests, c, cx));
        }
        if k == FULL {
            let full = self.hub.read(cx).full(now)?.clone();
            return Some(self.full(&full, rests, c, cx));
        }
        if let Some(m) = t.meeting(k) {
            return Some(self.meeting(m, now, rests, c, cx));
        }
        if let Some(call) = self
            .needs
            .read(cx)
            .calls()
            .into_iter()
            .flatten()
            .find(|x| k.strip_prefix("chat:") == Some(&x.row))
        {
            let call = call.clone();
            return Some(self.chat(k, &call, rests, c, cx));
        }
        if let Some(r) = self.setup.read(cx).rows().iter().find(|r| r.id == k).cloned() {
            return Some(self.fault(&r, c, cx));
        }
        let task = k.strip_prefix("task:")?;
        let row = self.hub.read(cx).rows("items").iter().find(|r| key(r) == task)?.clone();
        Some(if is_ask(&row) {
            self.ask(&row, rests, c, window, cx)
        } else {
            self.confirm(&row, rests, c, cx)
        })
    }

    fn offline(&self, rests: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        let at = self.hub.read(cx).synced_at;
        let runs = if self.kept.mac.is_empty() {
            String::new()
        } else {
            " Mordin runs there.".to_owned()
        };
        let line = at.map_or_else(|| runs.trim().to_owned(), |at| format!("{ABSENT} {}.{runs}", clock(at)));
        let retry = press("home-retry", "Retry", Look::Outlined, rests, c, cx, |h, _, cx| {
            h.hub.update(cx, |hub, cx| hub.sync(cx));
            h.setup.update(cx, |s, cx| s.read(cx));
        });
        words(format!("{} does not answer", self.mac()), line, c).child(foot([retry]))
    }

    fn full(&self, full: &Full, rests: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        let show = (!full.waits.is_empty()).then(|| {
            press(
                "home-waits",
                "Show what waits",
                Look::Outlined,
                rests,
                c,
                cx,
                |h, window, cx| {
                    h.show(View::Waits, window, cx);
                },
            )
        });
        let line = "Slack, meetings and routines wait. They go on by themselves then.";
        words(full_head(full), line, c).children(show.map(|b| foot([b])))
    }

    fn meeting(&self, m: &Row, now: i64, rests: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        let k = key(m);
        let joined = self.kept.joined.contains_key(&k);
        let hub = self.hub.read(cx);
        let points = points_for(m, hub.rows("items"), hub.rows("meetings")).len();
        let line = if points == 0 {
            String::new()
        } else {
            format!("You have {} for it.", count_words(points))
        };
        let (label, look) = if points == 0 {
            ("Open the meeting", Look::Plain)
        } else {
            ("Open the points", Look::Plain)
        };
        let opens = k.clone();
        let open = press("home-points", label, look, rests, c, cx, move |_, _, cx| {
            cx.emit(OpenMeeting(opens.clone()));
        });
        let join = web_link(m).filter(|_| !joined).map(|url| {
            press("home-join", "Join", Look::Filled, rests, c, cx, move |h, _, cx| {
                cx.open_url(&url);
                h.kept.joined.insert(k.clone(), now_ms());
                h.kept.save(now_ms());
                cx.notify();
            })
        });
        words(meeting_head(m, joined, now), line, c).child(foot([open].into_iter().chain(join)))
    }

    fn fault(&self, r: &SetupRow, c: &Colors, cx: &mut Context<Self>) -> Div {
        let scan = r.id.strip_prefix("scan:").unwrap_or_default();
        let scans = &self.hub.read(cx).scans;
        let checked = scans.iter().find(|s| s["scan"] == scan).and_then(|s| s["ok"].as_i64());
        let (head, line) = fault_words(r, checked);
        let name = if r.id.starts_with(CALENDAR) {
            "The calendar".to_owned()
        } else {
            head.clone()
        };
        let later = self
            .later("home-later", r.id.clone(), name, None, cx)
            .into_any_element();
        let act = self.setup.update(cx, |s, cx| s.act_el(r, Some(later), c, cx));
        words(head, line, c).child(act.pt(tokens::SPACE_12))
    }

    fn chat(&self, k: &str, call: &Call, rests: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        let head = if call.question {
            format!("{} has a question", call.title)
        } else {
            format!("{} waits for you", call.title)
        };
        let later = self.later("home-later", k.to_owned(), call.title.clone(), None, cx);
        let later = later.into_any_element();
        let answer = |id: &'static str, label: &str, look, line: String, msg: ClientMessage, cx: &mut Context<Self>| {
            let call = call.clone();
            press(id, label.to_owned(), look, rests, c, cx, move |h, _, cx| {
                h.answer(&call, line.clone(), msg.clone(), cx);
            })
        };
        let buttons = match &call.ask {
            Ask::Pick { id, question, options } => {
                let mut pick = |n: usize, name, look| {
                    let option = options.get(n)?;
                    let msg = ClientMessage::Answer {
                        id: id.clone(),
                        answers: [(question.clone(), option.clone())].into(),
                    };
                    Some(answer(name, option, look, answered_line([option.as_str()]), msg, cx))
                };
                let (first, other) = (pick(0, "home-pick", Look::Filled), pick(1, "home-other", Look::Plain));
                other.into_iter().chain([later]).chain(first).collect()
            }
            Ask::Allow { id, title } => {
                let mut decide = |allow: bool, name, label, look| {
                    let msg = ClientMessage::Permission {
                        id: id.clone(),
                        allow,
                        always: false,
                        note: None,
                    };
                    answer(name, label, look, decided_line("", title, allow, false), msg, cx)
                };
                let (no, yes) = (
                    decide(false, "home-deny", "Deny", Look::Plain),
                    decide(true, "home-allow", "Allow", Look::Filled),
                );
                vec![no, later, yes]
            }
            Ask::Open => {
                let row = call.row.clone();
                let open = press("home-chat", "Open chat", Look::Filled, rests, c, cx, move |h, _, cx| {
                    h.needs.update(cx, |n, cx| n.open(&row, cx));
                });
                vec![later, open]
            }
        };
        words(head, call.text.clone(), c)
            .children(call.ask.id().and_then(|id| self.why_not(id, c, cx)))
            .child(foot(buttons))
    }

    // Why the last answer did not arrive.
    fn why_not(&self, id: &str, c: &Colors, cx: &App) -> Option<Div> {
        let why = self.store.read(cx).not_sent(id)?;
        Some(small(format!("Not sent: {why}"), c.err).pt(tokens::SPACE_8))
    }

    // It goes out once its Undo is over, and the next thing comes up at once.
    fn answer(&mut self, call: &Call, line: String, msg: ClientMessage, cx: &mut Context<Self>) {
        let Some(id) = call.ask.id().map(str::to_owned) else {
            return;
        };
        let said = match line.strip_prefix("Answered: ") {
            Some(option) => format!("{} goes on: {}", call.title, lower(option)),
            None => line.clone(),
        };
        self.store.update(cx, |s, cx| {
            s.hold(&id, call.chat.clone(), line, store::Go::Chat(msg), cx);
        });
        let store = self.store.downgrade();
        let back = move |cx: &mut App| {
            let _ = store.update(cx, |s, cx| s.take_back(&id, cx));
        };
        cx.emit(Said {
            text: said,
            back: Some(Rc::new(back)),
        });
        cx.notify();
    }

    fn ask(&self, r: &Row, rests: bool, c: &Colors, window: &mut Window, cx: &mut Context<Self>) -> Div {
        let (head, line) = asks(who(r), people(r), &task_title(r), text(r, "text"));
        let top = words(head, line, c);
        let mine = |x: &&Row| key(x) == key(r);
        if self.sending.as_ref().map(|s| &s.row).filter(mine).is_some() {
            return self.sending_el(top, r, c, cx);
        }
        if self.writing.as_ref().filter(mine).is_some() {
            return self.writing_el(top, c, window, cx);
        }
        let later = self.later("home-later", String::new(), who(r).to_owned(), Some(r.clone()), cx);
        let later = later.into_any_element();
        let row = r.clone();
        let write = |label: &'static str, look, cx: &mut Context<Self>| {
            let row = row.clone();
            press("home-write", label, look, rests, c, cx, move |h, window, cx| {
                h.write(&row, window, cx)
            })
        };
        let Some(draft) = draft_of(r) else {
            let main = if can_reply(r) {
                write("Write a reply", Look::Filled, cx)
            } else {
                press("home-task", "Open task", Look::Filled, rests, c, cx, move |_, _, cx| {
                    cx.emit(OpenTask(row.clone()));
                })
            };
            return top.child(foot([later, main]));
        };
        let decide = you_decide(r);
        let (edit, send) = if decide {
            (Look::Filled, Look::Outlined)
        } else {
            (Look::Outlined, Look::Filled)
        };
        let edit = write("Edit", edit, cx);
        let (row, body) = (r.clone(), draft.clone());
        let send = press("home-send", "Send", send, rests, c, cx, move |h, _, cx| {
            h.send(row.clone(), body.clone(), cx);
        });
        let label = if decide {
            "Suggested reply, you decide"
        } else {
            "Your reply"
        };
        let buttons = if decide {
            [later, send, edit]
        } else {
            [later, edit, send]
        };
        top.child(reply_card(label, c).child(shown(&draft)))
            .child(foot(buttons))
    }

    fn writing_el(&self, top: Div, c: &Colors, _: &mut Window, cx: &mut Context<Self>) -> Div {
        let empty = self.reply.text(cx).trim().is_empty();
        let cancel = press("home-cancel", "Cancel", Look::Plain, false, c, cx, |h, window, cx| {
            h.stop_writing(window, cx);
        });
        let send = press("home-send", "Send", Look::Filled, empty, c, cx, |h, window, cx| {
            h.send_written(window, cx);
        });
        let field = Textarea::new(&self.reply.input).appearance(false);
        top.child(reply_card("Your reply", c).child(div().mx(-tokens::SPACE_12).child(field)))
            .child(foot([cancel, send]))
    }

    fn sending_el(&self, top: Div, r: &Row, c: &Colors, cx: &mut Context<Self>) -> Div {
        let Some(s) = &self.sending else { return top };
        let card = reply_card("Your reply", c).child(shown(&s.text));
        let top = top.child(card);
        match &s.stage {
            Stage::Waits => {
                let undo = press("home-undo", "Undo", Look::Outlined, false, c, cx, |h, _, cx| {
                    h.take_back(cx)
                });
                let line = format!("It goes to {} in {} seconds.", who(r), store::UNDO.as_secs());
                top.child(small(line, c.fg_muted).pt(tokens::SPACE_12))
                    .child(foot([undo]))
            }
            Stage::Goes => top.child(small("Sending", c.fg_muted).pt(tokens::SPACE_12)),
            Stage::Failed(why) => {
                let (row, body, wrote) = (r.clone(), s.text.clone(), r.clone());
                let edit = press(
                    "home-write",
                    "Edit",
                    Look::Outlined,
                    false,
                    c,
                    cx,
                    move |h, window, cx| {
                        h.write(&wrote, window, cx);
                    },
                );
                let again = press(
                    "home-send",
                    "Send again",
                    Look::Filled,
                    false,
                    c,
                    cx,
                    move |h, _, cx| {
                        h.send(row.clone(), body.clone(), cx);
                    },
                );
                top.child(small(why.clone(), c.err).pt(tokens::SPACE_12))
                    .child(foot([edit, again]))
            }
        }
    }

    fn confirm(&self, r: &Row, rests: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        let title = task_title(r);
        let meeting = Some(text(r, "meeting_id")).filter(|m| !m.is_empty());
        let meeting = meeting.map(|m| format!("{}:{m}", text(r, "profile")));
        let meetings = self.hub.read(cx).rows("meetings");
        let titles = |k: &str| meetings.iter().find(|m| key(m) == k).map(meeting_title);
        let from = task_origin(meeting.as_deref(), text(r, "source"), text(r, "people"), &title, titles);
        let line = if from.is_empty() {
            "Mordin found this task.".to_owned()
        } else {
            format!("Mordin found this task in {}.", from.replace(" · ", " from "))
        };
        let later = self.later("home-later", String::new(), title.clone(), Some(r.clone()), cx);
        let later = later.into_any_element();
        let (no, yes) = (r.clone(), r.clone());
        let no = press(
            "home-not-mine",
            "Not mine",
            Look::Plain,
            rests,
            c,
            cx,
            move |h, _, cx| {
                h.act(actions::dismiss(&no), cx);
            },
        );
        let yes = press("home-add", "Add", Look::Filled, rests, c, cx, move |h, _, cx| {
            h.act(actions::accept(&yes), cx);
        });
        words(title, line, c).child(foot([no, later, yes]))
    }

    // Later with its times. `row` is put off on every device; the rest, by its key, only here.
    fn later(
        &self,
        id: &'static str,
        k: String,
        name: String,
        row: Option<Row>,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let home = cx.weak_entity();
        let entries = later(now_ms()).into_iter().map(|(label, at)| {
            let (home, k, name, row) = (home.clone(), k.clone(), name.clone(), row.clone());
            Entry::new(label, "", move |_, cx| {
                let _ = home.update(cx, |h, cx| h.put_off(&k, &name, row.as_ref(), at, cx));
            })
            .note(clock(at))
        });
        menu::choices(id, "Later", entries.collect())
    }
}

fn lower(text: &str) -> String {
    let mut c = text.chars();
    let first = c.next().map(|f| f.to_lowercase().collect::<String>());
    // "ISO dates" keeps its capitals.
    if c.clone().next().is_some_and(char::is_uppercase) {
        return text.to_owned();
    }
    first.map_or_else(String::new, |f| f + c.as_str())
}

fn small(text: impl Into<SharedString>, color: Hsla) -> Div {
    div().text_size(tokens::TEXT_SMALL).text_color(color).child(text.into())
}

fn words(head: impl Into<SharedString>, line: impl Into<SharedString>, c: &Colors) -> Div {
    let line: SharedString = line.into();
    let line = (!line.is_empty()).then(|| {
        div()
            .pt(tokens::SPACE_4)
            .text_color(c.fg_muted)
            .line_clamp(LINES)
            .child(line)
    });
    div()
        .flex()
        .flex_col()
        .child(kit::title(head, c).line_clamp(2))
        .children(line)
}

fn reply_card(label: &'static str, c: &Colors) -> Div {
    kit::card(c)
        .mt(px(14.))
        .px(tokens::SPACE_16)
        .py(px(14.))
        .gap(tokens::SPACE_4)
        .child(small(label, c.fg_muted))
}

fn shown(reply: &str) -> Stateful<Div> {
    div()
        .id("home-reply")
        .max_h(REPLY_H)
        .overflow_y_scroll()
        .child(reply.to_owned())
}

fn foot(buttons: impl IntoIterator<Item = AnyElement>) -> Div {
    div()
        .flex()
        .flex_wrap()
        .items_center()
        .gap(tokens::SPACE_8)
        .pt(px(14.))
        .children(buttons)
}

fn press(
    id: &'static str,
    label: impl Into<SharedString>,
    look: Look,
    rests: bool,
    c: &Colors,
    cx: &Context<Home>,
    on: impl Fn(&mut Home, &mut Window, &mut Context<Home>) + 'static,
) -> AnyElement {
    let button = match look {
        Look::Plain => kit::quiet_button(id, label, c),
        Look::Outlined => kit::button(id, label, c),
        Look::Filled => kit::primary(id, label, "", c),
    };
    let ring = c.focus;
    let button = button
        .debug_selector(|| id.into())
        .tab_index(0)
        .key_context(keys::CONTROL)
        .focus_visible(move |d| d.border_1().border_color(ring));
    rest::unless(rests, button, |b| {
        b.on_click(cx.listener(move |h, _, window, cx| on(h, window, cx)))
    })
    .into_any_element()
}
