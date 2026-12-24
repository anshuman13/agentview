// The design of a chat's build, beside the chat: the choice of a path (choice.rs), the versions of each screen with their
// states, pinned notes and the approval (view.rs), the built screens beside their designs (compare.rs), and a card for each version in the chat (cards.rs). What is on show,
// approved and pinned lives on the server, so it is the same after a restart and in every window; the window holds only
// what you are typing and what you just clicked.
pub mod cards;
mod choice;
mod compare;
pub mod rules;
mod view;

use std::collections::HashMap;
use std::sync::Arc;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::*;
use serde_json::{Value, json};

use super::pins::{Pin, Spot};
use super::preview::{Doc, Preview};
use crate::protocol::{
    BuildDesign, BuildRun, ClientMessage, DesignAct, DesignNote, DesignScreen, DesignStage, DesignVersion,
    ScreenVersion, VersionNotes,
};
use crate::store::{Changed, Store};
use crate::theme::Theme;
use crate::workspace::files::fetch;
use rules::{Body, Pick};

// A page as the preview has it.
#[derive(Debug, Clone, PartialEq)]
struct Page {
    file: String,
    // A version drawn again keeps its file name.
    at: f64,
    device: &'static str,
    state: String,
    dark: bool,
}

// A file of the design, read for the version or the reference on show.
struct Read<T> {
    file: String,
    at: f64,
    // None until it has been read, or why it could not be.
    got: Option<Result<T, String>>,
}

impl<T> Read<T> {
    fn new(file: &str, at: f64) -> Self {
        Self {
            file: file.to_owned(),
            at,
            got: None,
        }
    }

    fn is(&self, file: &str, at: f64) -> bool {
        self.file == file && self.at == at
    }
}

// The note that is being written.
struct Draft {
    on: ScreenVersion,
    // Its place among the pinned ones, none for a new one.
    at: Option<usize>,
    note: DesignNote,
}

// The place of the chat opens for it.
pub struct ShowChat;

impl EventEmitter<ShowChat> for DesignStep {}

pub struct DesignStep {
    store: Entity<Store>,
    pub run: Option<BuildRun>,
    pub design: Option<BuildDesign>,
    // Why it was not read, and why the server did not take the last answer.
    pub failed: Option<String>,
    refused: Option<String>,
    // An answer is on its way.
    busy: bool,
    // Opened or closed by hand, by chat and step.
    toggled: HashMap<(String, usize), bool>,
    // The chat's page shows, so the design may; `clear`: nothing lies over it.
    pub on_page: bool,
    clear: bool,
    // A menu is open, which the web view would cover.
    covered: bool,
    // It takes the chat's place, so its header leads back.
    pub instead: bool,
    pick: Pick,
    state: String,
    // The choice card: another path is being picked, and which.
    choosing: bool,
    path: Option<&'static str>,
    // The reference stands beside the design.
    compares: bool,
    page: Option<Read<String>>,
    // By file name: the reference, the built screens and those from before the build.
    pictures: HashMap<String, Read<Arc<Image>>>,
    // The room for a picture beside the design.
    room: Size<Pixels>,
    // The built screen a Send back is written for.
    returns: Option<String>,
    preview: Entity<Preview>,
    // What the preview holds, and whether that is on show.
    held: Option<Page>,
    shows: bool,
    pins: Vec<Pin>,
    draft: Option<Draft>,
    field: Entity<InputState>,
    _subs: Vec<Subscription>,
}

impl DesignStep {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let field = cx.new(|cx| InputState::new(window, cx).placeholder("What should change here?"));
        let preview = cx.new(Preview::with_spots);
        let subs = vec![
            cx.subscribe(&store, |s: &mut Self, _, changed: &Changed, cx| {
                if changed.chat() || changed.runs {
                    s.follow(cx);
                } else if changed.link && s.failed.is_some() && s.store.read(cx).linked {
                    s.load(cx);
                }
            }),
            cx.subscribe_in(&preview, window, |s, _, spot: &Spot, window, cx| {
                s.pin(spot, window, cx)
            }),
            cx.subscribe(&field, |s: &mut Self, _, ev: &InputEvent, cx| {
                if matches!(ev, InputEvent::PressEnter { .. }) {
                    if s.returns.is_some() {
                        s.send_back(cx);
                    } else {
                        s.keep_note(cx);
                    }
                }
            }),
        ];
        Self {
            store,
            run: None,
            design: None,
            failed: None,
            refused: None,
            busy: false,
            toggled: HashMap::new(),
            on_page: false,
            clear: false,
            covered: false,
            instead: false,
            pick: None,
            state: "filled".into(),
            choosing: false,
            path: None,
            compares: false,
            page: None,
            pictures: HashMap::new(),
            room: Size::default(),
            returns: None,
            preview,
            held: None,
            shows: false,
            pins: Vec::new(),
            draft: None,
            field,
            _subs: subs,
        }
    }

    // Reads the design when the chat has another build or its design changed.
    fn follow(&mut self, cx: &mut Context<Self>) {
        let chats = &self.store.read(cx).chats;
        if !chats.settled {
            return;
        }
        let run = chats.build(&chats.session.id).filter(|r| r.design.is_some()).cloned();
        if run == self.run {
            // Whether a turn runs may have changed.
            if self.run.is_some() {
                cx.notify();
            }
            return;
        }
        let was = std::mem::replace(&mut self.run, run);
        let id = |r: &Option<BuildRun>| r.as_ref().map(|r| r.id.clone());
        let at = |r: &Option<BuildRun>| r.as_ref().and_then(|r| r.design.as_ref()).map(|d| d.at);
        let other = id(&was) != id(&self.run);
        if other {
            self.reset();
        }
        if self.run.is_some() && (other || at(&was) != at(&self.run)) {
            self.load(cx);
        }
        self.changed(cx);
    }

    fn reset(&mut self) {
        self.design = None;
        self.failed = None;
        self.refused = None;
        self.busy = false;
        self.pick = None;
        self.state = "filled".into();
        (self.choosing, self.path) = (false, None);
        self.compares = false;
        self.page = None;
        self.pictures.clear();
        self.draft = None;
        self.returns = None;
    }

    fn load(&mut self, cx: &mut Context<Self>) {
        let Some(run) = &self.run else { return };
        let (api, chat, id) = (self.store.read(cx).api(), run.chat_id.clone(), run.id.clone());
        fetch(
            cx,
            move || api.build_design(&chat).map_err(|e| e.to_string()),
            move |s, got, cx| {
                if s.run.as_ref().is_some_and(|r| r.id == id) {
                    s.took(got, cx);
                }
            },
        );
    }

    pub fn took(&mut self, got: Result<Option<BuildDesign>, String>, cx: &mut Context<Self>) {
        match got {
            Ok(design) => {
                let on = |d: &Option<BuildDesign>| d.as_ref().map(|d| d.step);
                // What you picked stands until the next step.
                if on(&design) != on(&self.design) {
                    self.pick = None;
                }
                if design.as_ref().is_none_or(|d| d.step != DesignStage::Choose) {
                    (self.choosing, self.path) = (false, None);
                }
                self.design = design;
                self.failed = None;
            }
            Err(e) => self.failed = Some(format!("Design not loaded: {e}")),
        }
        self.changed(cx);
    }

    // Something that decides what is on show changed: reads the files it needs and hides a page that is not.
    fn changed(&mut self, cx: &mut Context<Self>) {
        let on = self.version().map(|(s, v)| ScreenVersion {
            screen: s.id.clone(),
            version: v.version,
        });
        // A note belongs to the version it was pinned on.
        if self.draft.as_ref().is_some_and(|d| Some(&d.on) != on.as_ref()) {
            self.draft = None;
        }
        let compared = self.compared().map(|s| s.id.clone());
        if self.returns != compared {
            self.returns = None;
        }
        self.read_files(cx);
        if self.shows && self.page_now(cx).is_none() {
            self.shows = false;
            self.preview.update(cx, |p, cx| p.hide(cx));
        }
        cx.notify();
    }

    fn body(&self) -> Option<Body> {
        self.design.as_ref().map(|d| rules::body(d, self.running(), &self.pick))
    }

    fn running(&self) -> bool {
        self.run.as_ref().is_some_and(|r| r.state == "running")
    }

    // The screen and version on show.
    fn version(&self) -> Option<(&DesignScreen, &DesignVersion)> {
        let d = self.design.as_ref()?;
        let Body::Version(_) = rules::body(d, self.running(), &self.pick) else {
            return None;
        };
        let s = rules::screen(d, &self.pick)?;
        Some((s, rules::version(d, s, &self.pick)?))
    }

    // It has a place beside the chat.
    pub fn is_there(&self) -> bool {
        let place = self.design.as_ref().is_some_and(rules::has_place);
        place || (self.failed.is_some() && self.run.is_some())
    }

    // By chat and step, so the next step opens again.
    fn key(&self) -> (String, usize) {
        let chat = self.run.as_ref().map(|r| r.chat_id.clone()).unwrap_or_default();
        (chat, self.design.as_ref().map_or(0, |d| rules::order(d.step)))
    }

    pub fn is_open(&self) -> bool {
        let by_itself = self.design.as_ref().is_some_and(|d| rules::opens(d.step));
        self.is_there() && self.toggled.get(&self.key()).copied().unwrap_or(by_itself)
    }

    // Whether it is drawn, also when that is in the chat's place.
    pub fn on_show(&self) -> bool {
        self.on_page && self.is_open()
    }

    pub fn open(&mut self, on: bool, cx: &mut Context<Self>) {
        self.toggled.insert(self.key(), on);
        if on && !self.on_page {
            cx.emit(ShowChat);
        }
        self.changed(cx);
    }

    // From the window: the chat's page shows, and nothing lies over it. The web view goes away with either.
    pub fn set_shown(&mut self, on_page: bool, clear: bool, cx: &mut Context<Self>) {
        if (self.on_page, self.clear) != (on_page, clear) {
            (self.on_page, self.clear) = (on_page, clear);
            self.changed(cx);
        }
    }

    // The page the preview should show now.
    fn page_now(&self, cx: &App) -> Option<Page> {
        if !self.on_show() || !self.clear || self.covered {
            return None;
        }
        let (s, v) = self.version().or_else(|| self.approved())?;
        let read = self.page.as_ref().filter(|r| r.is(&v.file, v.at))?;
        matches!(read.got, Some(Ok(_))).then(|| Page {
            file: v.file.clone(),
            at: v.at,
            device: if s.app == "phone" { "phone" } else { "desktop" },
            state: rules::state(v, &self.state_on(s)),
            dark: Theme::of(cx).dark,
        })
    }

    // Loads or shows the page. A page that was only hidden keeps where it was scrolled to.
    fn sync(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let page = self.page_now(cx);
        let html = self.page.as_ref().and_then(|r| r.got.as_ref()?.as_ref().ok());
        let (Some(page), Some(html)) = (page, html) else {
            self.shows = false;
            return self.preview.update(cx, |p, cx| p.hide(cx));
        };
        let same = self.held.as_ref() == Some(&page);
        let loaded = self.preview.update(cx, |p, cx| {
            if same {
                p.show(cx);
                return Ok(());
            }
            p.device = page.device;
            let doc = Doc {
                html,
                theme: if page.dark { "dark" } else { "light" },
                state: Some(&page.state),
            };
            p.load(&doc, window, cx)
        });
        if let Err(e) = loaded {
            log::warn!("design preview: {e}");
            if let Some(read) = &mut self.page {
                read.got = Some(Err("The design cannot be shown on this Mac".into()));
            }
            return cx.notify();
        }
        self.held = Some(page);
        self.shows = true;
        self.pins = self.pins_now();
        let pins = self.pins.clone();
        self.preview.update(cx, |p, cx| p.set_pins(pins, cx));
    }

    // The pins of the notes in the state on show, with the one being written.
    fn pins_now(&self) -> Vec<Pin> {
        let Some((s, v)) = self.version() else {
            return Vec::new();
        };
        let state = rules::state(v, &self.state);
        let own = rules::notes(s, v.version);
        let new = self.draft.as_ref().filter(|d| d.at.is_none()).map(|d| &d.note);
        let all = own.iter().chain(new).enumerate();
        all.filter(|(_, n)| n.state == state)
            .map(|(i, n)| Pin {
                n: i + 1,
                x: n.x,
                y: n.y,
                view: n.view.clone(),
            })
            .collect()
    }

    fn read_files(&mut self, cx: &mut Context<Self>) {
        if !self.is_open() {
            return;
        }
        let on = self.version().or_else(|| self.approved());
        let page = on.and_then(|(_, v)| v.problem.is_none().then(|| (v.file.clone(), v.at)));
        let reference = self.version().filter(|_| self.compares);
        let reference = reference.and_then(|(s, _)| Some((s.picture.clone()?, 0.)));
        let pictures: Vec<(String, f64)> = reference.into_iter().chain(self.compared_files(cx)).collect();
        if let Some((file, at)) = page
            && !self.page.as_ref().is_some_and(|r| r.is(&file, at))
        {
            self.page = Some(Read::new(&file, at));
            let name = file.clone();
            self.read(&file, cx, move |s, got, cx| {
                if let Some(read) = s.page.as_mut().filter(|r| r.is(&name, at)) {
                    read.got = Some(got.map(|b| String::from_utf8_lossy(&b).into_owned()));
                    s.held = None;
                    s.changed(cx);
                }
            });
        }
        for (file, at) in pictures {
            self.read_picture(file, at, cx);
        }
    }

    // A picture that was made again keeps its name, and the old one shows until the new one is read.
    fn read_picture(&mut self, file: String, at: f64, cx: &mut Context<Self>) {
        if self.pictures.get(&file).is_some_and(|r| r.is(&file, at)) {
            return;
        }
        let mut read = Read::new(&file, at);
        read.got = self.pictures.remove(&file).and_then(|r| r.got);
        self.pictures.insert(file.clone(), read);
        let format = match file.rsplit('.').next() {
            Some("jpg") => ImageFormat::Jpeg,
            Some("webp") => ImageFormat::Webp,
            _ => ImageFormat::Png,
        };
        let name = file.clone();
        self.read(&file, cx, move |s, got, cx| {
            if let Some(read) = s.pictures.get_mut(&name).filter(|r| r.at == at) {
                read.got = Some(got.map(|b| Arc::new(Image::from_bytes(format, b))));
                cx.notify();
            }
        });
    }

    // Reads a file of this build's design.
    fn read(
        &self,
        file: &str,
        cx: &mut Context<Self>,
        done: impl FnOnce(&mut Self, Result<Vec<u8>, String>, &mut Context<Self>) + 'static,
    ) {
        let Some(run) = &self.run else { return };
        let (api, chat, id) = (self.store.read(cx).api(), run.chat_id.clone(), run.id.clone());
        let file = file.to_owned();
        fetch(
            cx,
            move || api.design_file(&chat, &file).map_err(|e| e.to_string()),
            move |s, got, cx| {
                if s.run.as_ref().is_some_and(|r| r.id == id) {
                    done(s, got, cx);
                }
            },
        );
    }

    fn read_again(&mut self, cx: &mut Context<Self>) {
        self.page = None;
        self.changed(cx);
    }

    // Sends an answer. Why the server did not take it shows over the foot.
    fn act(
        &mut self,
        act: DesignAct,
        cx: &mut Context<Self>,
        done: impl FnOnce(&mut Self, bool, &mut Context<Self>) + 'static,
    ) -> Task<Result<(), String>> {
        let Some(run) = &self.run else {
            return Task::ready(Err("This chat has no build with a design".into()));
        };
        let (api, chat, id) = (self.store.read(cx).api(), run.chat_id.clone(), run.id.clone());
        self.refused = None;
        self.busy = true;
        cx.notify();
        let sent = cx.background_spawn(async move { api.design_act(&chat, &act) });
        cx.spawn(async move |this, cx| {
            let got = sent.await;
            let _ = this.update(cx, |s, cx| {
                if s.run.as_ref().is_none_or(|r| r.id != id) {
                    return;
                }
                s.busy = false;
                s.refused = got.as_ref().err().cloned();
                done(s, got.is_ok(), cx);
                s.load(cx);
                s.changed(cx);
            });
            got
        })
    }

    // Starts the build on a path.
    pub fn start(&mut self, path: &'static str, cx: &mut Context<Self>) -> Task<Result<(), String>> {
        if self.busy {
            return Task::ready(Ok(()));
        }
        self.act(DesignAct::Path { path }, cx, |_, _, _| {})
    }

    // A screen's tab, with its newest version.
    fn show_screen(&mut self, id: &str, cx: &mut Context<Self>) {
        self.pick = Some((id.to_owned(), None));
        if let Some((screen, version)) = self.version().map(|(s, v)| (s.id.clone(), v.version)) {
            self.tell_shown(screen, version, cx);
        }
        self.changed(cx);
    }

    pub fn show(&mut self, screen: String, version: u32, cx: &mut Context<Self>) {
        self.pick = Some((screen.clone(), Some(version)));
        self.tell_shown(screen, version, cx);
        self.changed(cx);
    }

    // It shows at once here; the server hears it because the next message is about this version.
    fn tell_shown(&mut self, screen: String, version: u32, cx: &mut Context<Self>) {
        self.act(DesignAct::Show { screen, version }, cx, |_, _, _| {}).detach();
    }

    // The version being drawn, after a look at an older one.
    fn show_drawn(&mut self, version: u32, cx: &mut Context<Self>) {
        let screen = self.design.as_ref().and_then(|d| rules::screen(d, &self.pick));
        self.pick = screen.map(|s| (s.id.clone(), Some(version)));
        self.changed(cx);
    }

    // What happens to the screen on show, beside its versions.
    fn note(&self) -> Option<String> {
        let d = self.design.as_ref()?;
        rules::note(d, self.running(), &self.pick)
    }

    fn set_state(&mut self, state: String, cx: &mut Context<Self>) {
        self.state = state;
        self.changed(cx);
    }

    // The version you may approve now.
    fn approvable(&self) -> Option<(&DesignScreen, &DesignVersion)> {
        let d = self.design.as_ref().filter(|d| d.step == DesignStage::Design)?;
        let (s, v) = self.version()?;
        let open = v.problem.is_none() && s.approved != Some(v.version);
        (open && !self.busy && rules::locked(d, s, self.running()).is_none()).then_some((s, v))
    }

    fn approve(&mut self, cx: &mut Context<Self>) {
        let Some((s, v)) = self.approvable() else { return };
        let (screen, version) = (s.id.clone(), v.version);
        let next = self
            .design
            .as_ref()
            .and_then(|d| rules::next(d, self.running(), &screen));
        let next = next.map(|s| (s.id.clone(), None));
        self.act(DesignAct::Approve { screen, version }, cx, |s, ok, _| {
            if ok && next.is_some() {
                s.pick = next;
            }
        })
        .detach();
    }

    // The design step waits for you, and no turn runs, so the box writes to the design.
    fn waits(&self, cx: &App) -> bool {
        let paused = self.run.as_ref().is_some_and(|r| r.state == "paused");
        let idle = self.store.read(cx).chats.session.running != Some(true);
        paused && idle && self.design.as_ref().is_some_and(|d| d.step == DesignStage::Design)
    }

    // The version a message in the box changes, none while the box writes to the chat as always.
    fn target(&self, cx: &App) -> Option<ScreenVersion> {
        let d = self.design.as_ref().filter(|_| self.waits(cx))?;
        let s = rules::screen(d, &self.pick)?;
        Some(ScreenVersion {
            screen: s.id.clone(),
            version: rules::version(d, s, &self.pick)?.version,
        })
    }

    pub fn takes_box(&self, cx: &App) -> bool {
        self.target(cx).is_some()
    }

    // Notes are pinned on that version, so the box may be sent empty.
    pub fn has_notes(&self, cx: &App) -> bool {
        let Some(on) = self.target(cx) else { return false };
        let screens = self.design.iter().flat_map(|d| &d.screens);
        let mut own = screens.filter(|s| s.id == on.screen);
        own.any(|s| !rules::notes(s, on.version).is_empty())
    }

    // What was typed in the box, with the pinned notes: the agent changes the version or answers a question.
    pub fn say(&mut self, text: &str, cx: &mut Context<Self>) -> Task<Result<(), String>> {
        let Some(ScreenVersion { screen, version }) = self.target(cx) else {
            return Task::ready(Err("The design step is over".into()));
        };
        let text = text.trim().to_owned();
        // After a message about the newest version, a newer one shows once it is drawn.
        let newest = self.version().is_some_and(|(s, v)| s.versions.last() == Some(v));
        self.act(DesignAct::Send { screen, version, text }, cx, move |s, ok, _| {
            // The box says it.
            s.refused = None;
            if let Some((_, version)) = s.pick.as_mut().filter(|_| ok && newest) {
                *version = None;
            }
        })
    }

    // A click on the design: a new note there, or the one whose pin it hits.
    fn pin(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) {
        let Some((s, v)) = self.version() else { return };
        let state = rules::state(v, &self.state);
        let own = rules::notes(s, v.version);
        let at = rules::near(own, &state, spot);
        let note = at.map_or_else(
            || DesignNote {
                state,
                x: spot.x,
                y: spot.y,
                under: spot.under.clone(),
                text: String::new(),
                view: spot.view.clone(),
            },
            |i| own[i].clone(),
        );
        let on = ScreenVersion {
            screen: s.id.clone(),
            version: v.version,
        };
        self.write_note(Draft { on, at, note }, window, cx);
    }

    fn write_note(&mut self, draft: Draft, window: &mut Window, cx: &mut Context<Self>) {
        let text = draft.note.text.clone();
        self.field.update(cx, |i, cx| i.set_value(text, window, cx));
        self.field.read(cx).focus_handle(cx).focus(window, cx);
        self.draft = Some(draft);
        cx.notify();
    }

    fn edit_note(&mut self, at: usize, window: &mut Window, cx: &mut Context<Self>) {
        let Some((s, v)) = self.version() else { return };
        let Some(note) = rules::notes(s, v.version).get(at).cloned() else {
            return;
        };
        let on = ScreenVersion {
            screen: s.id.clone(),
            version: v.version,
        };
        self.state.clone_from(&note.state);
        self.write_note(Draft { on, at: Some(at), note }, window, cx);
        self.changed(cx);
    }

    fn drop_draft(&mut self, cx: &mut Context<Self>) {
        self.draft = None;
        self.returns = None;
        cx.notify();
    }

    // Saves the note that is being written. It stays in the field until the server has it.
    fn keep_note(&mut self, cx: &mut Context<Self>) {
        let Some(d) = self.draft.as_ref().filter(|_| !self.busy) else {
            return;
        };
        let text = self.field.read(cx).value().trim().to_owned();
        if text.is_empty() && d.at.is_none() {
            return self.drop_draft(cx);
        }
        let note = DesignNote { text, ..d.note.clone() };
        self.save_note(d.at, note, cx);
    }

    fn remove_note(&mut self, at: usize, cx: &mut Context<Self>) {
        let Some((s, v)) = self.version().filter(|_| !self.busy) else {
            return;
        };
        let Some(note) = rules::notes(s, v.version).get(at) else {
            return;
        };
        let note = DesignNote {
            text: String::new(),
            ..note.clone()
        };
        self.save_note(Some(at), note, cx);
    }

    fn save_note(&mut self, at: Option<usize>, note: DesignNote, cx: &mut Context<Self>) {
        let Some((s, v)) = self.version() else { return };
        let notes = rules::written(rules::notes(s, v.version), at, note);
        let (screen, version) = (s.id.clone(), v.version);
        let act = DesignAct::Notes {
            screen: screen.clone(),
            version,
            notes: notes.clone(),
        };
        self.act(act, cx, move |s, ok, _| {
            if ok {
                s.draft = None;
                s.set_notes(&screen, version, notes);
            }
        })
        .detach();
    }

    // Until the design is read again.
    fn set_notes(&mut self, screen: &str, version: u32, notes: Vec<DesignNote>) {
        let screens = self.design.iter_mut().flat_map(|d| &mut d.screens);
        for s in screens.filter(|s| s.id == screen) {
            s.notes.retain(|n| n.version != version);
            s.notes.push(VersionNotes {
                version,
                notes: notes.clone(),
            });
        }
    }

    fn stop(&mut self, cx: &mut Context<Self>) {
        self.store.update(cx, |s, cx| s.send(ClientMessage::Interrupt, cx));
    }

    // Draws again what the last turn did not finish.
    fn try_again(&mut self, cx: &mut Context<Self>) {
        let Some((run, chat)) = self.run.as_ref().map(|r| (r.id.clone(), r.chat_id.clone())) else {
            return;
        };
        if std::mem::replace(&mut self.busy, true) {
            return;
        }
        self.refused = None;
        let msg = ClientMessage::Run { run, op: "resume" };
        let reply = self.store.update(cx, |s, cx| s.tell_chat(chat, msg, cx));
        cx.spawn(async move |this, cx| {
            let got = reply.await;
            let _ = this.update(cx, |s, cx| {
                s.busy = false;
                s.refused = got.err();
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let Some(d) = self.design.as_ref().filter(|_| self.is_there()) else {
            return self.failed.as_ref().map_or(Value::Null, |f| json!({ "failed": f }));
        };
        let body = match self.body() {
            Some(Body::Choose) => json!("choose"),
            Some(Body::Compare) => json!("compare"),
            Some(Body::Drawing(n)) => json!(["drawing", n]),
            Some(Body::Unfinished(n)) => json!(["unfinished", n]),
            Some(Body::Version(v)) => json!(["version", v.version, v.problem]),
            Some(Body::Empty) | None => json!("empty"),
        };
        let on = self.version();
        let screens = d.screens.iter().filter(|s| s.designed);
        let screens: Vec<Value> = screens.map(|s| json!([s.name, s.versions.len(), s.approved])).collect();
        let notes = on.map(|(s, v)| rules::notes(s, v.version)).unwrap_or_default();
        json!({
            "open": self.is_open(),
            "instead": self.instead,
            "title": d.title,
            "step": rules::order(d.step),
            "body": body,
            "path": self.path_picked(),
            "choosing": self.choosing,
            "screens": screens,
            "screen": rules::screen(d, &self.pick).map(|s| &s.name),
            "state": on.map(|(_, v)| rules::state(v, &self.state)),
            "note": self.note(),
            "notes": notes.iter().map(|n| &n.text).collect::<Vec<_>>(),
            "writes": self.draft.as_ref().map(|_| self.field.read(cx).value().to_string()),
            "pins": self.pins.len(),
            "compares": self.compares,
            "compare": self.compare_state(cx),
            "foot": rules::foot(d, self.running(), &self.pick),
            "approves": self.approvable().is_some(),
            "takesBox": self.takes_box(cx),
            "shows": self.shows,
            "zoom": self.preview.read(cx).zoom(),
            "page": self.preview.read(cx).probe(cx),
            "failed": self.failed,
            "refused": self.refused,
        })
    }
}
