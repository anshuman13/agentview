// Travel: the trips (current and upcoming, then archived), a trip's itinerary, checklist, receipts and notes, the
// trip and home address sheets, Find in calendar and Ask Claude. Data comes from the server's travel routes; the
// page opens on the trip under way or the next one until Back shows the list.
pub mod data;
pub mod rules;
#[cfg(test)]
mod tests;
mod view;

use std::time::Duration;

use gpui_kit::component::input::{InputEvent, InputState, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use crate::held::{Field, Unsaved};
use crate::hub::now_ms;
use crate::hub::time::local;
use crate::hub::wiki::AskChat;
use crate::net::Api;
use crate::shell::wake::{self, Scope};
use crate::sidebar::Page;
use data::{CheckItem, Receipt, TravelData, Trip};

actions!(travel, [Back]);

const CONTEXT: &str = "Travel";
pub const FOLD: usize = 5;

pub fn init(cx: &mut App) {
    cx.bind_keys([KeyBinding::new("escape", Back, Some(CONTEXT))]);
}

pub fn today() -> String {
    local(now_ms()).date().to_string()
}

#[derive(Clone, PartialEq)]
pub enum Sheet {
    // A new trip (None) or an edit of the trip.
    Trip(Option<String>),
    Home,
}

pub struct Travel {
    api: Api,
    pub focus: FocusHandle,
    pub data: Option<TravelData>,
    pub error: Option<String>,
    busy: bool,
    // The trip picked; with none, the trip under way or the next one shows until `listed`.
    open: Option<String>,
    listed: bool,
    // The trip's Checklist, Receipts or Notes page.
    pub sub: Option<&'static str>,
    pub all: bool,
    pub archived_open: bool,
    pub receipts_all: bool,
    pub finding: bool,
    pub confirm: bool,
    pub menu: bool,
    pub sheet: Option<Sheet>,
    // The sheet's save runs; it stays open until the server took it.
    saving: bool,
    pub name: Entity<InputState>,
    pub from: Entity<InputState>,
    pub to: Entity<InputState>,
    pub home: Entity<InputState>,
    pub notes: Field<TextareaState>,
    pub note: Option<String>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<AskChat> for Travel {}

pub fn notes_key(trip: &str) -> String {
    format!("trip:{trip}:notes")
}

impl Travel {
    pub fn new(api: Api, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let field = |p: &'static str, window: &mut Window, cx: &mut Context<Self>| {
            cx.new(|cx| InputState::new(window, cx).placeholder(p))
        };
        let name = field("Trip, such as Stockholm offsite", window, cx);
        let from = field("From, YYYY-MM-DD", window, cx);
        let to = field("To, YYYY-MM-DD", window, cx);
        let home = field("Street, city", window, cx);
        let notes = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(8, 24)
                .placeholder("Booking codes, addresses")
        });
        let enter = |t: &mut Self, ev: &InputEvent, cx: &mut Context<Self>| {
            if matches!(ev, InputEvent::PressEnter { .. }) {
                t.save_sheet(cx);
            }
        };
        let own = cx.entity();
        let subs = vec![
            // Every load ends in a notify, and a field can only be filled with the window at hand.
            cx.observe_in(&own, window, |t, _, window, cx| {
                if let Some(notes) = t.noted().map(|n| n.notes.clone()) {
                    t.notes.follow(&notes, window, cx);
                }
            }),
            cx.subscribe(&name, move |t, _, ev: &InputEvent, cx| enter(t, ev, cx)),
            cx.subscribe(&from, move |t, _, ev: &InputEvent, cx| enter(t, ev, cx)),
            cx.subscribe(&to, move |t, _, ev: &InputEvent, cx| enter(t, ev, cx)),
            cx.subscribe(&home, move |t, _, ev: &InputEvent, cx| enter(t, ev, cx)),
            cx.subscribe(&notes, |t, _, ev: &InputEvent, cx| {
                if matches!(ev, InputEvent::Blur) {
                    t.save_notes(cx);
                }
            }),
        ];
        Self {
            api,
            focus: cx.focus_handle(),
            data: None,
            error: None,
            busy: false,
            open: None,
            listed: false,
            sub: None,
            all: false,
            archived_open: false,
            receipts_all: false,
            finding: false,
            confirm: false,
            menu: false,
            sheet: None,
            saving: false,
            name,
            from,
            to,
            home,
            notes: Field::new(notes),
            note: None,
            _subs: subs,
        }
    }

    // Loads the trips; while Claude reads a receipt it loads again in 5 s.
    pub fn load(&mut self, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        self.busy = true;
        let api = self.api.clone();
        cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move { api.travel() }).await;
            let reading = got
                .as_ref()
                .is_ok_and(|d| d.receipts.iter().any(|r| r.read == "pending"));
            let _ = this.update(cx, |t, cx| {
                t.busy = false;
                match got {
                    Ok(d) => {
                        t.data = Some(d);
                        t.error = None;
                    }
                    Err(e) => t.error = Some(e),
                }
                cx.notify();
            });
            if reading {
                wake::wait(Duration::from_secs(5), Scope::Page(Page::Travel), cx).await;
                let _ = this.update(cx, |t, cx| t.load(cx));
            }
        })
        .detach();
    }

    // The trip shown: the picked one, else the one under way or next until Back showed the list.
    pub fn trip(&self) -> Option<&Trip> {
        let d = self.data.as_ref()?;
        let id = match &self.open {
            Some(id) => id.clone(),
            None if self.listed => return None,
            None => rules::next_trip(&d.trips, &today())?.id,
        };
        d.trips.iter().find(|t| t.id == id)
    }

    pub fn receipts_of(&self, trip: &str) -> Vec<Receipt> {
        self.data
            .as_ref()
            .map(|d| d.receipts.iter().filter(|r| r.trip_id == trip).cloned().collect())
            .unwrap_or_default()
    }

    pub fn open_trip(&mut self, id: String, window: &mut Window, cx: &mut Context<Self>) {
        self.open = Some(id);
        self.sub = None;
        self.receipts_all = false;
        self.confirm = false;
        self.focus.focus(window, cx);
        cx.notify();
    }

    pub fn open_sub(&mut self, sub: &'static str, window: &mut Window, cx: &mut Context<Self>) {
        if sub == "Notes" {
            let (id, notes) = self.trip().map(|t| (t.id.clone(), t.notes.clone())).unwrap_or_default();
            self.notes.fill(notes_key(&id), &notes, window, cx);
        }
        self.sub = Some(sub);
        cx.notify();
    }

    pub fn back(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.save_notes(cx);
        if self.sheet.take().is_none() && self.sub.take().is_none() {
            self.open = None;
            self.listed = true;
            self.confirm = false;
            self.note = None;
        }
        self.focus.focus(window, cx);
        cx.notify();
    }

    // Escape closes the menu or the delete question before it leaves the page.
    fn back_key(&mut self, _: &Back, window: &mut Window, cx: &mut Context<Self>) {
        if std::mem::take(&mut self.menu) || std::mem::take(&mut self.confirm) {
            cx.notify();
        } else {
            self.back(window, cx);
        }
    }

    pub fn say(&mut self, text: impl Into<String>, cx: &mut Context<Self>) {
        self.note = Some(text.into());
        cx.notify();
    }

    // Runs a call in the background, then says its outcome and loads the trips again.
    fn run<T: Send + 'static>(
        &mut self,
        call: impl FnOnce(Api) -> Result<T, String> + Send + 'static,
        done: impl FnOnce(&mut Self, Result<T, String>, &mut Context<Self>) + 'static,
        cx: &mut Context<Self>,
    ) {
        let api = self.api.clone();
        cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move { call(api) }).await;
            let _ = this.update(cx, |t, cx| {
                done(t, got, cx);
                t.load(cx);
            });
        })
        .detach();
    }

    pub fn find(&mut self, cx: &mut Context<Self>) {
        if self.finding {
            return;
        }
        self.finding = true;
        cx.notify();
        self.run(
            |api| api.travel_scan(),
            |t, got, cx| {
                t.finding = false;
                let text = match got {
                    Ok((a, u)) => rules::scan_text(a, u),
                    Err(e) => format!("Calendar not read: {e}"),
                };
                t.say(text, cx);
            },
            cx,
        );
    }

    pub fn open_sheet(&mut self, sheet: Sheet, window: &mut Window, cx: &mut Context<Self>) {
        self.note = None;
        match &sheet {
            Sheet::Home => {
                let home = self.data.as_ref().map(|d| d.home.clone()).unwrap_or_default();
                self.home.update(cx, |i, cx| i.set_value(home, window, cx));
                self.home.read(cx).focus_handle(cx).focus(window, cx);
            }
            Sheet::Trip(id) => {
                let t = id
                    .as_ref()
                    .and_then(|id| self.data.as_ref()?.trips.iter().find(|t| &t.id == id))
                    .cloned()
                    .unwrap_or_default();
                for (input, v) in [(&self.name, t.name), (&self.from, t.from), (&self.to, t.to)] {
                    input.update(cx, |i, cx| i.set_value(v, window, cx));
                }
                self.name.read(cx).focus_handle(cx).focus(window, cx);
            }
        }
        self.sheet = Some(sheet);
        cx.notify();
    }

    pub fn save_sheet(&mut self, cx: &mut Context<Self>) {
        let Some(sheet) = self.sheet.clone().filter(|_| !self.saving) else {
            return;
        };
        let value = |i: &Entity<InputState>, cx: &Context<Self>| i.read(cx).value().trim().to_string();
        match sheet {
            Sheet::Home => {
                let home = value(&self.home, cx);
                self.saving = true;
                self.run(
                    move |api| api.travel_home(&home),
                    |t, got, cx| {
                        t.saving = false;
                        if got.is_ok() {
                            t.sheet = None;
                        }
                        t.say(
                            got.map_or_else(
                                |e| format!("Home address not saved: {e}"),
                                |()| "Home address saved".into(),
                            ),
                            cx,
                        );
                    },
                    cx,
                );
            }
            Sheet::Trip(id) => {
                let (name, from) = (value(&self.name, cx), value(&self.from, cx));
                let to = value(&self.to, cx);
                let day = |d: &str| d.is_empty() || d.parse::<jiff::civil::Date>().is_ok();
                if name.is_empty() || !day(&from) || !day(&to) {
                    self.say("A trip needs a name, and dates as YYYY-MM-DD", cx);
                    return;
                }
                let to = if to.is_empty() || to < from { from.clone() } else { to };
                let mut body = json!({ "name": name, "from": from, "to": to });
                if let Some(id) = &id {
                    body["id"] = Value::from(id.clone());
                }
                self.saving = true;
                self.run(
                    move |api| api.travel_save(&body),
                    |t, got, cx| {
                        t.saving = false;
                        match got {
                            Ok(trip) => {
                                t.sheet = None;
                                t.note = None;
                                t.open = Some(trip.id);
                                t.listed = false;
                                cx.notify();
                            }
                            Err(e) => t.say(format!("Trip not saved: {e}"), cx),
                        }
                    },
                    cx,
                );
            }
        }
        cx.notify();
    }

    // The trip whose notes the field shows.
    fn noted(&self) -> Option<&Trip> {
        self.trip().filter(|t| self.notes.key() == notes_key(&t.id))
    }

    pub fn settle_notes(&mut self, mine: bool, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(notes) = self.noted().map(|t| t.notes.clone()) {
            self.notes.settle(&notes, mine, window, cx);
            self.save_notes(cx);
            cx.notify();
        }
    }

    // Keeps typed notes that the server does not have in the file, so Notes opened again shows them.
    pub fn hold_notes(&mut self, cx: &mut Context<Self>) {
        if let Some(notes) = self.noted().map(|t| t.notes.clone()) {
            self.notes.hold(&notes, cx);
        }
    }

    fn save_notes(&mut self, cx: &mut Context<Self>) {
        let Some(t) = self.noted().filter(|_| self.sub == Some("Notes")).cloned() else {
            return;
        };
        let text = self.notes.take(&t.notes, |s| s.trim().to_string(), cx);
        self.hold_notes(cx);
        let Some(text) = text else {
            return;
        };
        let (id, base, sent) = (t.id.clone(), self.notes.base().to_string(), text.clone());
        self.run(
            move |api| {
                // The trips shown can be old: notes changed since are not written over, nor are the name and dates.
                let now = api.travel()?.trips.into_iter().find(|x| x.id == t.id);
                let now = now.ok_or("Trip not found")?;
                if now.notes != base && now.notes != sent {
                    return Ok(None);
                }
                let body = json!({ "id": now.id, "name": now.name, "from": now.from, "to": now.to, "notes": sent });
                api.travel_save(&body).map(Some)
            },
            move |t, got, cx| match got {
                Err(e) => t.say(format!("Notes not saved, they are kept here: {e}"), cx),
                // The load that follows shows the other text.
                Ok(None) => {}
                Ok(Some(saved)) => {
                    Unsaved::landed(&notes_key(&id), &text, cx);
                    if let Some(held) = t.data.as_mut().and_then(|d| d.trips.iter_mut().find(|x| x.id == id)) {
                        held.notes = saved.notes;
                    }
                    cx.notify();
                }
            },
            cx,
        );
    }

    fn item(&mut self, trip: &str, id: &str) -> Option<&mut CheckItem> {
        let trip = self.data.as_mut()?.trips.iter_mut().find(|t| t.id == trip)?;
        trip.checklist.iter_mut().find(|c| c.id == id)
    }

    // Ticks a checklist item at once; a failed save puts it back.
    pub fn flip(&mut self, trip: String, id: String, cx: &mut Context<Self>) {
        let Some(item) = self.item(&trip, &id) else {
            return;
        };
        item.done = !item.done;
        let done = item.done;
        cx.notify();
        let (of, at) = (trip.clone(), id.clone());
        self.run(
            move |api| api.travel_check(&trip, &id, done),
            move |t, got, cx| {
                if let Err(e) = got {
                    if let Some(item) = t.item(&of, &at) {
                        item.done = !done;
                    }
                    t.say(format!("Checklist not saved: {e}"), cx);
                }
            },
            cx,
        );
    }

    pub fn delete(&mut self, cx: &mut Context<Self>) {
        let Some(id) = self.trip().map(|t| t.id.clone()) else {
            return;
        };
        self.confirm = false;
        let gone = id.clone();
        self.run(
            move |api| api.travel_delete(&id),
            move |t, got, cx| match got {
                Err(e) => t.say(format!("Trip not deleted: {e}"), cx),
                Ok(()) => {
                    Unsaved::forget(&notes_key(&gone), cx);
                    if t.trip().is_some_and(|shown| shown.id == gone) {
                        t.open = None;
                        t.listed = true;
                        t.sub = None;
                    }
                    if let Some(d) = &mut t.data {
                        d.trips.retain(|x| x.id != gone);
                    }
                }
            },
            cx,
        );
        cx.notify();
    }

    pub fn ask(&mut self, cx: &mut Context<Self>) {
        let Some(t) = self.trip().cloned() else { return };
        let receipts = self.receipts_of(&t.id);
        let home = self.data.as_ref().map(|d| d.home.clone()).unwrap_or_default();
        let profile = if rules::trip_kind(&t) == "work" {
            "work"
        } else {
            "personal"
        };
        cx.emit(AskChat {
            text: rules::trip_ask(&t, &receipts, &home),
            profile: profile.into(),
            id: None,
        });
    }

    pub fn asked(&mut self, sent: Result<(), String>, _: &mut Window, cx: &mut Context<Self>) {
        if let Err(e) = sent {
            self.say(e, cx);
        }
    }

    pub fn copy_summary(&mut self, cx: &mut Context<Self>) {
        let Some(t) = self.trip().cloned() else { return };
        let text = rules::summary(&t, &self.receipts_of(&t.id));
        cx.write_to_clipboard(ClipboardItem::new_string(text));
        self.say("Summary copied", cx);
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let day = today();
        let (active, archived) = self
            .data
            .as_ref()
            .map(|d| rules::split_trips(&d.trips, &day))
            .unwrap_or_default();
        let names = |l: &[Trip]| l.iter().map(|t| t.name.clone()).collect::<Vec<_>>();
        json!({
            "trips": names(&active),
            "archived": names(&archived),
            "open": self.trip().map(|t| &t.name),
            "sub": self.sub,
            "sheet": self.sheet.as_ref().map(|s| match s { Sheet::Home => "home", Sheet::Trip(None) => "new", Sheet::Trip(Some(_)) => "edit" }),
            "finding": self.finding,
            "error": self.error,
            "notes": (self.sub == Some("Notes")).then(|| self.notes.text(cx)),
            "unsavedNotes": Unsaved::count("trip:", cx),
            "note": self.note,
        })
    }
}
