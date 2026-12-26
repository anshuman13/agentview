// The two cards about work that may be over: a finished meeting with what came out of it, and a task that may be done. The
// phone has the same in MeetingCards.kt.
use std::collections::HashSet;
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, parse_times, text};

use super::first::sentence;
use super::today::span_of;
use super::top::{Look, foot, press, reply_card, small, words};
use super::{Home, Said};
use crate::format::plural;
use crate::hub::meetings::rules::{State, actions_of, list_of, meeting_state};
use crate::hub::rows::{key, live, meeting_title, same_event};
use crate::hub::tasks::actions;
use crate::hub::tasks::parts::task_title;
use crate::hub::tasks::when::due_when;
use crate::theme::tokens::Colors;
use crate::theme::{keys, kit, tokens};
use crate::time::{at_time, now_ms};

const DAY: i64 = 24 * 3_600_000;

pub struct After {
    pub meeting: Row,
    // Those for you. The ones Mordin was sure of are tasks already.
    actions: Vec<Row>,
}

impl After {
    pub fn key(&self) -> String {
        format!("after:{}", key(&self.meeting))
    }

    pub fn ended(&self) -> i64 {
        span_of(&self.meeting).1
    }

    pub fn to_add(&self) -> Vec<Row> {
        let new = |r: &&Row| text(r, "status") == "suggested";
        self.actions.iter().filter(new).cloned().collect()
    }
}

// The meetings whose summary came in the last day.
pub fn after(meetings: &[Row], items: &[Row], now: i64) -> Vec<After> {
    let ready = |m: &&Row| {
        let ended = span_of(m).1;
        let at = parse_times(m.get("field_times")).get("summary").copied();
        ended > 0
            && ended <= now
            && now - at.unwrap_or(ended) < DAY
            && !text(m, "summary").trim().is_empty()
            && meeting_state(m, now) == State::Done
    };
    let mut ended: Vec<&Row> = live(meetings).filter(ready).collect();
    // The actions of a meeting on both calendars belong to work.
    ended.sort_by_key(|m| text(m, "profile") != "work");
    let mut once: Vec<&Row> = Vec::new();
    for m in ended {
        if !once.iter().any(|k| same_event(k, m)) {
            once.push(m);
        }
    }
    let mine = |r: &Row| matches!(text(r, "status"), "suggested" | "open") && text(r, "assignee").trim().is_empty();
    once.into_iter()
        .map(|m| After {
            meeting: m.clone(),
            actions: actions_of(items, m).into_iter().filter(mine).collect(),
        })
        .filter(|a| !a.actions.is_empty() || !list_of(text(&a.meeting, "decisions")).is_empty())
        .collect()
}

impl Home {
    pub(super) fn after_top(&self, a: &After, now: i64, rests: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        let decided: Vec<String> = list_of(text(&a.meeting, "decisions"))
            .iter()
            .map(|d| sentence(d))
            .collect();
        let line = if decided.is_empty() {
            String::new()
        } else {
            format!("You decided: {}", decided.join(" "))
        };
        let top = words(format!("{} is done", meeting_title(&a.meeting)), line, c);
        let to_add = a.to_add();
        let rows = a.actions.iter().map(|r| self.action(r, now, c, cx)).collect::<Vec<_>>();
        let card = (!rows.is_empty())
            .then(|| reply_card(format!("{} for you", plural(rows.len(), "action")), c).children(rows));
        let k = a.key();
        let adds = |id, label: &str, look, cx: &mut Context<Self>| {
            let (k, rows) = (k.clone(), to_add.clone());
            press(id, label.to_owned(), look, rests, c, cx, move |h, _, cx| {
                let picked = h.picked.take();
                let on = |r: &&Row| picked.as_ref().is_none_or(|p| p.contains(&key(r)));
                let rows: Vec<Row> = rows.iter().filter(on).cloned().collect();
                h.over(&k, &rows, true, cx);
            })
        };
        let picked = self.picked.as_ref();
        let buttons = match (picked, to_add.len()) {
            (Some(picked), _) => {
                let cancel = press("home-cancel", "Cancel", Look::Plain, rests, c, cx, |h, _, cx| {
                    h.picked = None;
                    cx.notify();
                });
                let label = if picked.is_empty() { "Add none" } else { "Add" };
                vec![cancel, adds("home-add", label, Look::Filled, cx)]
            }
            (None, 0) => vec![adds("home-ok", "OK", Look::Filled, cx)],
            (None, 1) => {
                let (k, rows) = (k.clone(), to_add.clone());
                let no = press(
                    "home-not-mine",
                    "Not mine",
                    Look::Plain,
                    rests,
                    c,
                    cx,
                    move |h, _, cx| {
                        h.over(&k, &rows, false, cx);
                    },
                );
                vec![no, adds("home-add", "Add", Look::Filled, cx)]
            }
            (None, n) => {
                let choose = press("home-choose", "Choose", Look::Plain, rests, c, cx, |h, _, cx| {
                    h.picked = Some(HashSet::new());
                    cx.notify();
                });
                let label = if n == 2 { "Add both" } else { "Add all" };
                vec![choose, adds("home-add", label, Look::Filled, cx)]
            }
        };
        top.children(card).child(foot(buttons))
    }

    fn action(&self, r: &Row, now: i64, c: &Colors, cx: &mut Context<Self>) -> AnyElement {
        let new = text(r, "status") == "suggested";
        let end = if new {
            at_time(r.get("at")).map_or_else(|| "No date".to_owned(), |at| due_when(at, now))
        } else {
            "Already in your tasks".to_owned()
        };
        let k = key(r);
        let id = ElementId::Name(format!("home-action-{k}").into());
        let tick = self.picked.as_ref().filter(|_| new).map(|p| p.contains(&k));
        let cells = [
            kit::cut(task_title(r)).flex_1().min_w_0().into_any_element(),
            small(end, c.fg_muted).flex_none().into_any_element(),
        ];
        let Some(on) = tick else {
            return kit::still_row(id).px_0().children(cells).into_any_element();
        };
        keys::stop(kit::row(id, c).px_0(), c, cx)
            .child(kit::check(on, c))
            .children(cells)
            .on_click(cx.listener(move |h, _, _, cx| {
                let picked = h.picked.get_or_insert_default();
                if !picked.remove(&k) {
                    picked.insert(k.clone());
                }
                cx.notify();
            }))
            .into_any_element()
    }

    // You are done with a meeting: its actions become tasks or go, and its card stays away. Undo brings both back.
    fn over(&mut self, k: &str, rows: &[Row], add: bool, cx: &mut Context<Self>) {
        let now = now_ms();
        self.kept.away.insert(k.to_owned(), now + DAY);
        self.kept.save(now);
        let of = |r: &Row| if add { actions::accept(r) } else { actions::dismiss(r) };
        let said = match (add, rows.len()) {
            (false, _) => "Dismissed".to_owned(),
            (true, 0) => return cx.notify(),
            (true, 1) => "Added to your tasks".to_owned(),
            (true, n) => format!("Added {} to your tasks", plural(n, "action")),
        };
        let changes: Vec<_> = rows.iter().flat_map(|r| of(r).changes).collect();
        self.hub.update(cx, |hub, cx| hub.apply(&changes, cx));
        let (home, hub, k) = (cx.weak_entity(), self.hub.downgrade(), k.to_owned());
        let back = move |cx: &mut App| {
            let _ = hub.update(cx, |hub, cx| hub.take_back(changes.clone(), cx));
            let _ = home.update(cx, |h, cx| {
                h.kept.away.remove(&k);
                h.kept.save(now_ms());
                cx.notify();
            });
        };
        cx.emit(Said {
            text: said,
            back: Some(Rc::new(back)),
        });
        cx.notify();
    }

    pub(super) fn unsure_top(&self, r: &Row, why: &str, rests: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        let (no, yes) = (r.clone(), r.clone());
        let buttons = [
            press(
                "home-not-done",
                "Not done",
                Look::Outlined,
                rests,
                c,
                cx,
                move |h, _, cx| {
                    h.act(actions::not_done(&no), cx);
                },
            ),
            press("home-done", "Done", Look::Filled, rests, c, cx, move |h, _, cx| {
                h.tick(&yes, cx);
            }),
        ];
        let line = if why.is_empty() { String::new() } else { sentence(why) };
        words("Is this done?", line, c)
            .child(small(format!("Your task {}", task_title(r)), c.fg_muted).pt(tokens::SPACE_4))
            .child(foot(buttons))
    }
}
