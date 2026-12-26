// The question on Home about a task that kept sliding from day to day, or the line about many. Tasks asks the same.
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::Row;

use super::top::{Look, foot, press, words};
use super::{GoThrough, Home};
use crate::hub::rows::key;
use crate::hub::tasks::old::{self, Answer, Asks, DAYS};
use crate::hub::tasks::parts::task_title;
use crate::theme::menu::{self, Entry};
use crate::theme::tokens::Colors;
use crate::time::now_ms;

// The key of the line about many.
pub const OLD: &str = "old";

pub fn old_key(asks: &Asks) -> String {
    match asks {
        Asks::One(row) => format!("task:{}", key(row)),
        Asks::Many { .. } => OLD.into(),
    }
}

impl Home {
    pub(super) fn many_top(&self, now: i64, rests: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        let Some(Asks::Many { n, oldest }) = old::asks(self.hub.read(cx).rows("items")) else {
            return div();
        };
        let (head, line) = old::many_words(n, oldest, now);
        let go = press(
            "home-through",
            old::THROUGH,
            Look::Outlined,
            rests,
            c,
            cx,
            |_, _, cx| {
                cx.emit(GoThrough);
            },
        );
        words(head, line, c).child(foot([go]))
    }

    pub(super) fn old_top(&self, r: &Row, now: i64, rests: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        let row = Rc::new(r.clone());
        let answer = |id, label, answer: Answer| {
            let row = row.clone();
            press(id, label, Look::Outlined, rests, c, cx, move |h, _, cx| {
                h.act(answer.deed(std::slice::from_ref(&row), now_ms()), cx);
            })
        };
        let days = DAYS.into_iter().map(|(label, shift)| {
            let (home, row) = (cx.weak_entity(), row.clone());
            Entry::new(label, "", move |_, cx| {
                let deed = Answer::Another(shift).deed(std::slice::from_ref(&row), now_ms());
                let _ = home.update(cx, |h, cx| h.act(deed, cx));
            })
        });
        let day = menu::choices("home-old-day", "Another day", days.collect(), c).into_any_element();
        words(task_title(r), old::question(r, now), c).child(foot([
            answer("home-old-drop", "Drop it", Answer::Drop),
            day,
            answer("home-old-today", "Do it today", Answer::Today),
        ]))
    }
}
