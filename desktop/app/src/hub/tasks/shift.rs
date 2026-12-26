// What the page of one task asks of Tasks, and the choices of Move for a task or a selection: tonight, tomorrow, next
// week, a day from the calendar or no date.
use gpui_kit::*;
use hubstore::sync::Row;

use super::actions::{self, Deed, Shift};
use super::choices::Choices;
use super::date::{DateDialog, Picked};
use super::task::{TaskEvent, TaskPage};
use super::{MoveTask, Tasks, pickable};
use crate::hub::home::{OpenMeeting, sentence};
use crate::hub::memory::OpenSession;
use crate::hub::rows::{deleted, key};
use crate::theme::menu::Entry;
use crate::time::{at_time, now_ms};

impl Tasks {
    pub(super) fn task_event(
        &mut self,
        page: &Entity<TaskPage>,
        ev: &TaskEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match ev {
            TaskEvent::To(view) if *view == self.view => self.close_task(window, cx),
            TaskEvent::To(view) => self.show(*view, window, cx),
            TaskEvent::Did { deed, leaves } => {
                if *leaves {
                    // The arrows go on from the task beside it.
                    self.cursor = Some(page.read(cx).key.clone());
                    self.take_cursor(cx);
                    self.close_task(window, cx);
                }
                self.run(deed.clone(), cx);
            }
            TaskEvent::Became(deed) => {
                if let Some(new) = deed.changes.first() {
                    let mut row = new.row.clone();
                    row.extend(new.patch.clone());
                    self.open(&row, window, cx);
                }
                self.run(deed.clone(), cx);
            }
            TaskEvent::Move => self.move_task(window, cx),
            TaskEvent::Length => {
                let entries = TaskPage::lengths(page, cx);
                self.choose(entries, 0, window, cx);
            }
            TaskEvent::Repeat => {
                let entries = TaskPage::repeats(page, cx);
                self.choose(entries, 0, window, cx);
            }
            TaskEvent::Meeting(k) => cx.emit(OpenMeeting(k.clone())),
            TaskEvent::Chat(id) => cx.emit(OpenSession(id.clone())),
            TaskEvent::Give(ask) => cx.emit(ask.clone()),
            TaskEvent::Send(row, text) => {
                let k = key(row);
                let said = self.answers.update(cx, |a, cx| a.send(row.clone(), text.clone(), cx));
                let answers = self.answers.downgrade();
                let back = move |cx: &mut App| {
                    let _ = answers.update(cx, |a, cx| a.take_back(&k, cx));
                };
                self.note.say_back(said, Some(std::rc::Rc::new(back)));
                self.sending = true;
                cx.notify();
            }
        }
    }

    fn close_task(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.leave_task(cx);
        self.keep_card();
        self.focus.focus(window, cx);
        cx.notify();
    }

    // The chat could not be started.
    pub fn asked(&mut self, sent: Result<(), String>, cx: &mut Context<Self>) {
        if let Err(why) = sent {
            self.note.say(sentence(&why), Vec::new());
            cx.notify();
        }
    }

    // Undo of a change of account takes the row away that shows, and the other one is back.
    pub(super) fn follow_task(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(gone) = self.task.as_ref().map(|p| p.read(cx)).filter(|p| p.gone(cx)) else {
            return;
        };
        let id = gone.key.split_once(':').map_or("", |k| k.1).to_owned();
        let items = self.hub.read(cx).rows("items");
        let other = items
            .iter()
            .find(|r| hubstore::sync::text(r, "id") == id && !deleted(r));
        match other.cloned() {
            Some(row) => self.open(&row, window, cx),
            None => self.close_task(window, cx),
        }
    }

    fn move_task(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(row) = self.task.clone().and_then(|p| p.update(cx, |p, cx| p.saved(cx)))
            && pickable(&row)
        {
            self.choose_move(vec![row], window, cx);
        }
    }

    pub(super) fn move_key(&mut self, _: &MoveTask, window: &mut Window, cx: &mut Context<Self>) {
        if self.picked.is_some() {
            if self.is_old() {
                return self.choose_day(window, cx);
            }
            let rows = self.picked_rows(cx);
            self.choose_move(rows, window, cx);
        } else if self.task.is_some() {
            self.move_task(window, cx);
        } else if let Some(row) = self.cursor_row(cx).filter(pickable) {
            self.choose_move(vec![row], window, cx);
        }
    }

    pub(super) fn choose(&mut self, entries: Vec<Entry>, at: usize, window: &mut Window, cx: &mut Context<Self>) {
        let foot = self.picked.is_some();
        let choices = cx.new(|cx| Choices::new(&entries, at, foot, window, cx));
        let sub = cx.subscribe(&choices, |t, _, _: &DismissEvent, cx| {
            t.choosing = None;
            cx.notify();
        });
        self.choosing = Some((choices, sub));
        cx.notify();
    }

    // Enter takes Tomorrow.
    pub(super) fn choose_move(&mut self, rows: Vec<Row>, window: &mut Window, cx: &mut Context<Self>) {
        if rows.is_empty() {
            return;
        }
        let now = now_ms();
        let me = cx.weak_entity();
        let shift = |label: &'static str, to: Shift| {
            let (me, rows) = (me.clone(), rows.clone());
            Entry::new(label, "", move |_, cx| {
                let _ = me.update(cx, |t, cx| t.moved(&rows, to.deed(&rows, now_ms()), cx));
            })
        };
        let tonight = Shift::Tonight.at(now).is_some_and(|at| at > now);
        let mut entries: Vec<Entry> = tonight
            .then(|| shift("Tonight 19:00", Shift::Tonight))
            .into_iter()
            .collect();
        let tomorrow = entries.len();
        entries.push(shift("Tomorrow", Shift::Tomorrow).note("Enter"));
        entries.push(shift("Next week", Shift::NextWeek));
        let (page, picked) = (me.clone(), rows.clone());
        entries.push(Entry::new("Pick a date and time", "", move |window, cx| {
            let _ = page.update(cx, |t, cx| t.pick_date(picked.clone(), window, cx));
        }));
        if rows.iter().any(|r| at_time(r.get("at")).is_some()) {
            entries.push(shift("No date", Shift::NoDate).apart());
        }
        self.choose(entries, tomorrow, window, cx);
    }

    fn pick_date(&mut self, rows: Vec<Row>, window: &mut Window, cx: &mut Context<Self>) {
        let dialog = cx.new(|cx| DateDialog::new(window, cx));
        let sub = cx.subscribe(&dialog, move |t, _, picked: &Picked, cx| {
            t.dating = None;
            if let Some(at) = picked.0 {
                t.moved(&rows, actions::reschedule(&rows, Some(at), now_ms()), cx);
            }
            cx.notify();
        });
        self.dating = Some((dialog, sub));
        cx.notify();
    }

    // From the list the cursor stays where it was, on the task that takes the place of the moved one.
    fn moved(&mut self, rows: &[Row], deed: Deed, cx: &mut Context<Self>) {
        self.picked = None;
        if let ([row], None) = (rows, &self.task) {
            self.cursor = Some(key(row));
            self.take_cursor(cx);
        }
        self.run(deed, cx);
    }
}
