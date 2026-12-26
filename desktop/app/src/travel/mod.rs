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

use crate::held::{Field, Pick, Unsaved};
use crate::hub::wiki::AskChat;
use crate::net::Api;
use crate::page_text::PageText;
use crate::shell::history::{PageScroll, Spot};
use crate::shell::wake::{self, Scope};
use crate::sidebar::Page;
use crate::time::{local, now_ms};
use data::{CheckItem, Receipt, TravelData, Trip};

actions!(travel, [Back]);

const CONTEXT: &str = "Travel";
pub const FOLD: usize = crate::theme::kit::FOLD;
// A trip's own pages.
const SUBS: [&str; 3] = ["Checklist", "Receipts", "Notes"];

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
    // Asks before the open trip is deleted.
    pub confirm: bool,
    // The days of a trip under way that are over show too.
    pub over_open: bool,
    pub sheet: Option<Sheet>,
    // The sheet's save runs; it stays open until the server took it.
    saving: bool,
    pub name: Field<InputState>,
    pub from: Field<InputState>,
    pub to: Field<InputState>,
    pub home: Field<InputState>,
    pub notes: Field<TextareaState>,
    pub note: Option<String>,
    scroll: PageScroll,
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
        let enter = |t: &mut Self, ev: &InputEvent, cx: &mut Context<Self>| match ev {
            InputEvent::PressEnter { .. } => t.save_sheet(cx),
            InputEvent::Blur => t.stash_sheet(cx),
            _ => {}
        };
        let own = cx.entity();
        let subs = vec![
            // Every load ends in a notify, and a field can only be filled with the window at hand.
            cx.observe_in(&own, window, |t, _, window, cx| {
                if let Some(notes) = t.noted().map(|n| n.notes.clone()) {
                    t.notes.follow(&notes, window, cx);
                }
                let rows = t.sheet_rows();
                for (field, row) in t.sheet_fields().into_iter().zip(rows) {
                    field.follow(&row, window, cx);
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
            over_open: false,
            sheet: None,
            saving: false,
            name: Field::new(name),
            from: Field::new(from),
            to: Field::new(to),
            home: Field::new(home),
            notes: Field::new(notes),
            note: None,
            scroll: PageScroll::default(),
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
        self.over_open = false;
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
        self.stash_sheet(cx);
        if self.sheet.take().is_none() && self.sub.take().is_none() {
            self.open = None;
            self.listed = true;
            self.confirm = false;
            self.note = None;
        }
        self.focus.focus(window, cx);
        cx.notify();
    }

    // Escape closes the form before it leaves the page.
    fn back_key(&mut self, _: &Back, window: &mut Window, cx: &mut Context<Self>) {
        if self.sheet.is_some() {
            self.cancel_sheet(window, cx);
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

    fn sheet_fields(&mut self) -> Vec<&mut Field<InputState>> {
        match self.sheet {
            None => vec![],
            Some(Sheet::Home) => vec![&mut self.home],
            Some(Sheet::Trip(_)) => vec![&mut self.name, &mut self.from, &mut self.to],
        }
    }

    // What the open form's fields hold on the server, in the order of `sheet_fields`; all empty for a new trip.
    pub fn sheet_rows(&self) -> Vec<String> {
        let data = self.data.as_ref();
        match &self.sheet {
            None => vec![],
            Some(Sheet::Home) => vec![data.map(|d| d.home.clone()).unwrap_or_default()],
            Some(Sheet::Trip(id)) => {
                let trip = id
                    .as_ref()
                    .and_then(|id| data?.trips.iter().find(|t| &t.id == id))
                    .cloned()
                    .unwrap_or_default();
                vec![trip.name, trip.from, trip.to]
            }
        }
    }

    // Keeps what is typed in the open form.
    fn stash_sheet(&mut self, cx: &mut App) {
        for field in self.sheet_fields() {
            field.stash(cx);
        }
    }

    // Escape and Cancel give the form up.
    pub fn cancel_sheet(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        for field in self.sheet_fields() {
            field.clear(window, cx);
        }
        self.sheet = None;
        self.focus.focus(window, cx);
        cx.notify();
    }

    // Settles one field of the form; saving stays with Save.
    pub fn settle_sheet(&mut self, i: usize, pick: Pick, window: &mut Window, cx: &mut Context<Self>) {
        let rows = self.sheet_rows();
        if let (Some(field), Some(row)) = (self.sheet_fields().into_iter().nth(i), rows.get(i)) {
            field.settle(row, pick, window, cx);
            field.input.focus_handle(cx).focus(window, cx);
        }
        cx.notify();
    }

    // The form was saved: it closes, unless another one is open by now.
    fn sheet_saved(&mut self, sheet: &Sheet, keys: &[String], cx: &mut Context<Self>) {
        for key in keys {
            Unsaved::forget(key, cx);
        }
        if self.sheet.as_ref() == Some(sheet) {
            self.sheet = None;
        }
    }

    pub fn open_sheet(&mut self, sheet: Sheet, window: &mut Window, cx: &mut Context<Self>) {
        self.note = None;
        self.stash_sheet(cx);
        let of = match &sheet {
            Sheet::Home => "home".to_string(),
            Sheet::Trip(id) => format!("trip-form:{}", id.as_deref().unwrap_or("new")),
        };
        self.sheet = Some(sheet);
        let rows = self.sheet_rows();
        for (i, (field, row)) in self.sheet_fields().into_iter().zip(rows).enumerate() {
            field.fill(format!("{of}:{i}"), &row, window, cx);
            if i == 0 {
                field.input.focus_handle(cx).focus(window, cx);
            }
        }
        cx.notify();
    }

    pub fn save_sheet(&mut self, cx: &mut Context<Self>) {
        let Some(sheet) = self.sheet.clone().filter(|_| !self.saving) else {
            return;
        };
        // By field: what it was filled from, what is typed, and the key it is kept under.
        let fields: Vec<(String, String, String)> = self
            .sheet_fields()
            .into_iter()
            .map(|f| (f.base().to_string(), f.text(cx).trim().to_string(), f.key().to_string()))
            .collect();
        let keys: Vec<String> = fields.iter().map(|f| f.2.clone()).collect();
        // What to send given what the server has now, or None when a field changed there too.
        let merge = move |now: &[String]| -> Option<Vec<String>> {
            let each = fields.iter().zip(now);
            each.map(|((base, typed, _), now)| rules::merged(base, typed, now))
                .collect()
        };
        match sheet {
            Sheet::Home => {
                self.saving = true;
                self.run(
                    move |api| match merge(&[api.travel()?.home]).as_deref() {
                        Some([home]) => api.travel_home(home).map(Some),
                        _ => Ok(None),
                    },
                    move |t, got, cx| {
                        t.saving = false;
                        match got {
                            Ok(Some(())) => {
                                t.sheet_saved(&Sheet::Home, &keys, cx);
                                t.say("Home address saved", cx);
                            }
                            // The load that follows shows the other text.
                            Ok(None) => {}
                            Err(e) => t.say(format!("Home address not saved: {e}"), cx),
                        }
                    },
                    cx,
                );
            }
            Sheet::Trip(id) => {
                let [name, from, to] = [&self.name, &self.from, &self.to].map(|f| f.text(cx).trim().to_string());
                let day = |d: &str| d.is_empty() || d.parse::<jiff::civil::Date>().is_ok();
                if name.is_empty() || !day(&from) || !day(&to) {
                    self.say("A trip needs a name, and dates as YYYY-MM-DD", cx);
                    return;
                }
                self.saving = true;
                let of = id.clone();
                self.run(
                    move |api| {
                        // The trips shown can be old, so the form is held against what the server has now.
                        let now = match &of {
                            None => Trip::default(),
                            Some(id) => {
                                let trip = api.travel()?.trips.into_iter().find(|t| &t.id == id);
                                trip.ok_or("Trip not found")?
                            }
                        };
                        let Some([name, from, to]) = merge(&[now.name.clone(), now.from.clone(), now.to.clone()])
                            .and_then(|v| <[String; 3]>::try_from(v).ok())
                        else {
                            return Ok(None);
                        };
                        let to = if to.is_empty() || to < from { from.clone() } else { to };
                        let mut body = json!({});
                        if of.is_none() || name != now.name {
                            body["name"] = Value::from(name);
                        }
                        if from != now.from || to != now.to {
                            body["from"] = Value::from(from);
                            body["to"] = Value::from(to);
                        }
                        if let Some(id) = of {
                            body["id"] = Value::from(id);
                        }
                        api.travel_save(&body).map(Some)
                    },
                    move |t, got, cx| {
                        t.saving = false;
                        match got {
                            Ok(Some(trip)) => {
                                t.sheet_saved(&Sheet::Trip(id), &keys, cx);
                                t.note = None;
                                t.open = Some(trip.id);
                                t.listed = false;
                                cx.notify();
                            }
                            Ok(None) => {}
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

    pub fn settle_notes(&mut self, pick: Pick, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(notes) = self.noted().map(|t| t.notes.clone()) {
            self.notes.settle(&notes, pick, window, cx);
            self.save_notes(cx);
            cx.notify();
        }
    }

    // Keeps what a quit would lose: the open form and the notes.
    pub fn hold_typed(&mut self, cx: &mut Context<Self>) {
        self.stash_sheet(cx);
        self.hold_notes(cx);
    }

    // Keeps typed notes that the server does not have in the file, so Notes opened again shows them.
    fn hold_notes(&mut self, cx: &mut Context<Self>) {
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
                // The trips shown can be old: with `was` the server keeps notes changed since, and answers with them.
                let saved = api.travel_save(&json!({ "id": t.id, "notes": sent, "was": base }))?;
                Ok((saved.notes == sent).then_some(saved))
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

    pub fn copy_code(&mut self, code: &str, cx: &mut Context<Self>) {
        cx.write_to_clipboard(ClipboardItem::new_string(code.to_owned()));
        self.say(format!("Copied {code}"), cx);
    }

    // The trip and its page, each with a scroll place of its own.
    fn part(&self) -> String {
        let trip = self.trip().map_or("", |t| &t.id);
        format!("{trip}/{}", self.sub.unwrap_or_default())
    }

    // What shows, for Back and Forward; none until the trips are read.
    pub fn place(&self) -> Option<Spot> {
        self.data.as_ref()?;
        let top = self.scroll.at(&self.part());
        Some(match self.trip() {
            Some(t) => Spot::new(&["trip", &t.id, self.sub.unwrap_or_default()], top),
            None => Spot::new(&[], top),
        })
    }

    // Shows that again; false when it is gone.
    pub fn go_to(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let parts = spot.parts();
        let (id, sub) = match parts.as_slice() {
            [] => (None, None),
            ["trip", id, sub] => (Some(*id), SUBS.into_iter().find(|s| s == sub)),
            _ => return false,
        };
        if id.is_some_and(|id| !self.data.iter().any(|d| d.trips.iter().any(|t| t.id == id))) {
            return false;
        }
        if self.trip().map(|t| t.id.as_str()) != id || self.sub != sub {
            self.save_notes(cx);
            self.stash_sheet(cx);
            self.sheet = None;
            self.note = None;
            match id {
                Some(id) => self.open_trip(id.to_owned(), window, cx),
                None => {
                    self.open = None;
                    self.listed = true;
                    self.sub = None;
                    self.confirm = false;
                }
            }
            if let Some(sub) = sub {
                self.open_sub(sub, window, cx);
            }
        }
        self.scroll.put(&self.part(), spot.top);
        cx.notify();
        true
    }

    // What a chat reads of it: the open trip, else the trips.
    pub fn page_text(&self) -> PageText {
        let page = PageText::new("Travel");
        let Some(d) = &self.data else { return page };
        let Some(t) = self.trip() else {
            let trip = |t: &Trip| format!("{} (id {}, {})", t.name, t.id, rules::trip_dates(t));
            return page.list("Trips", d.trips.iter().map(trip));
        };
        let receipts: Vec<Receipt> = d.receipts.iter().filter(|r| r.trip_id == t.id).cloned().collect();
        page.on(&t.name)
            .on(self.sub.unwrap_or_default())
            .line(rules::trip_text(t, &receipts))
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
            "form": match &self.sheet {
                None => vec![],
                Some(Sheet::Home) => vec![self.home.text(cx)],
                Some(Sheet::Trip(_)) => [&self.name, &self.from, &self.to].map(|f| f.text(cx)).to_vec(),
            },
            "finding": self.finding,
            "error": self.error,
            "notes": (self.sub == Some("Notes")).then(|| self.notes.text(cx)),
            "unsavedNotes": Unsaved::count("trip:", cx),
            "note": self.note,
        })
    }
}
