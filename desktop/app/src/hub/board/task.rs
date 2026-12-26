// The page of one task, or of a new one: a title and a description that are saved while you type, the sketches and
// images in the description, and Status and Project beside it. `task_view.rs` and `figure.rs` draw it, `larger.rs` shows
// one sketch over the whole page, `subtasks.rs` the tasks under it, `refine.rs` has a sketch changed or drawn by the task's chat and `link.rs` is the list a
// sketch is linked from. The Board opens it, says where the task stands and makes a new one.
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Duration;

use gpui_kit::component::input::{InputEvent, InputState, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};
use serde_json::{Value, json};

use super::body::{Body, BodyEvent};
use super::larger::Held;
use super::link::{self, Linker};
use super::pictures::{Ask, Page, Pictures, Source};
use super::projects::Deed;
use super::refine::Refine;
use super::rules::Card;
use super::sketch::{DrawnScreen, PartKind, image_line, sketch_line};
use crate::chat::{Picked, not_attached, pasted, read_picked};
use crate::design::preview::Preview;
use crate::held::{Field, Pick};
use crate::hub::Hub;
use crate::page_text::PageText;
use crate::protocol::{CardSketch, DesignVersion, LinkableSketch};
use crate::shell::wake::{self, Every, Scope};
use crate::theme::Theme;
use crate::time::now_ms;
use crate::workspace::files::fetch;

// How long typed text waits for the next key before it is saved.
const SAVE_AFTER: Duration = Duration::from_millis(700);
// A sketch may be drawn again while its task is open.
const LOOK_EVERY: Duration = Duration::from_secs(45);
// The hub gets a link a moment after it is made, and until then the server knows no such sketch in the task.
pub(super) const LOOK_AGAIN: Duration = Duration::from_millis(1500);
const SETTLES_MS: i64 = 30_000;
const TITLE_LINES: usize = 8;
// How many lines a new task's description has, and one that is there.
const NEW_LINES: usize = 8;

// A sketch by its design and its screen there.
pub type Key = (String, String);

pub enum TaskEvent {
    Close,
    // Back to all tasks, or to all projects.
    Root,
    // Its task, or one of its subtasks.
    Open(String),
    Subtask(String),
    // What the menu of a subtask was asked.
    Row(Box<Card>, Deed),
    // The next or the previous task of the column.
    Step(i32),
    Column(&'static str),
    Project(Option<String>),
    Create,
    // The new task is made and a sketch of it drawn, which shows this.
    Draw(String),
    // The chat that drew a sketch, by its session.
    Chat(String),
}

// What the Board knows of the task: `card` is none for a new one.
#[derive(Clone)]
pub struct Seen {
    pub card: Option<Card>,
    pub column: &'static str,
    pub project: Option<String>,
    pub projects: Vec<String>,
    // The task it is under, and those under it.
    pub parent: Option<Card>,
    pub subtasks: Vec<Card>,
    // Opened from Projects, there from this one.
    pub on_projects: bool,
    pub from: Option<String>,
    // Its place in the column or among the subtasks and how many are there, none when the filter leaves it out.
    pub place: Option<(usize, usize)>,
}

#[derive(Default)]
pub enum Got {
    #[default]
    Wait,
    Here(Box<CardSketch>),
    Gone,
    Failed(String),
}

#[derive(Default)]
pub struct Sketch {
    pub got: Got,
    // An older version that was picked, else the newest shows.
    pub version: Option<u32>,
}

fn drawn(s: &CardSketch) -> impl DoubleEndedIterator<Item = &DesignVersion> {
    s.versions.iter().filter(|v| v.problem.is_none())
}

fn newest(s: &CardSketch) -> Option<u32> {
    drawn(s).next_back().map(|v| v.version)
}

impl Sketch {
    pub(super) fn here(s: CardSketch) -> Self {
        Self {
            got: Got::Here(Box::new(s)),
            version: None,
        }
    }

    // The sketch and the version on show, none while there is nothing to show.
    pub fn shown(&self) -> Option<(&CardSketch, &DesignVersion)> {
        let Got::Here(s) = &self.got else { return None };
        let picked = self.version.and_then(|n| drawn(s).find(|v| v.version == n));
        Some((s, picked.or_else(|| drawn(s).next_back())?))
    }

    // The versions to pick from, newest first.
    pub fn versions(&self) -> Vec<u32> {
        match &self.got {
            Got::Here(s) => drawn(s).rev().map(|v| v.version).collect(),
            _ => Vec::new(),
        }
    }

    // A version drawn since shows, also when an older one was picked.
    pub(super) fn take(&mut self, s: CardSketch) {
        if let Got::Here(old) = &self.got
            && newest(old) != newest(&s)
        {
            self.version = None;
        }
        self.got = Got::Here(Box::new(s));
    }
}

// A screen from the list as a sketch, before the server knows it in the task.
fn as_sketch(l: LinkableSketch) -> CardSketch {
    CardSketch {
        slug: l.slug,
        screen: l.screen,
        name: l.name,
        app: l.app,
        versions: vec![DesignVersion {
            version: l.version,
            at: l.at,
            ..Default::default()
        }],
        chat: None,
        drawing: None,
    }
}

pub(super) fn one_line(t: &str) -> String {
    t.replace('\n', " ").trim().to_owned()
}

struct Picker {
    list: Entity<Linker>,
    // The sketch that the picked one takes the place of.
    instead: Option<Key>,
    _subs: [Subscription; 2],
}

pub struct TaskPage {
    pub(super) hub: Entity<Hub>,
    pub(super) pictures: Entity<Pictures>,
    // The Board's own focus, for when no field has the keys.
    focus: FocusHandle,
    pub seen: Seen,
    pub(super) title: Field<TextareaState>,
    pub(super) body: Field<Body>,
    pub scroll: ScrollHandle,
    pub(super) sketches: HashMap<Key, Sketch>,
    // The screens that an old line may name were asked for.
    asked: bool,
    pub(super) larger: Option<Key>,
    pub(super) preview: Option<Entity<Preview>>,
    // What the preview holds, and whether that is on show.
    pub(super) held: Option<Held>,
    pub(super) shows: bool,
    // The Board shows and nothing lies over it; a menu is open. Larger goes away with either.
    pub(super) clear: bool,
    pub(super) covered: bool,
    picker: Option<Picker>,
    // The name of a new project, while it is typed.
    pub(super) naming: Option<(Entity<InputState>, Subscription)>,
    // The title of a new subtask, while it is typed, and whether the list is folded.
    pub(super) subtask: Option<(Entity<InputState>, Subscription)>,
    pub(super) folded: bool,
    pub(super) refine: Refine,
    // Status and Project stand under the title.
    pub narrow: bool,
    // The images that were not added, and how many are on their way.
    pub(super) note: Option<String>,
    pub(super) adding: usize,
    saving: Option<Task<()>>,
    _look: Entity<Every>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<TaskEvent> for TaskPage {}

impl TaskPage {
    pub fn new(
        hub: Entity<Hub>,
        pictures: Entity<Pictures>,
        focus: FocusHandle,
        seen: Seen,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        // A long title wraps; `title_el` takes Enter before the field would add a line.
        let title = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(1, TITLE_LINES)
                .placeholder("Title")
        });
        let lines = if seen.card.is_some() { 1 } else { NEW_LINES };
        let body = cx.new(|_| Body::new(lines));
        let subs = vec![
            cx.subscribe(&title, |p, _, ev: &InputEvent, cx| match ev {
                InputEvent::Change => p.typed(cx),
                InputEvent::Blur => p.save(cx),
                _ => {}
            }),
            cx.subscribe_in(&body, window, |p, _, ev: &BodyEvent, window, cx| match ev {
                BodyEvent::Edited => {
                    p.look(window, cx);
                    p.typed(cx);
                }
                BodyEvent::Left => p.save(cx),
            }),
            cx.observe(&body, |_, _, cx| cx.notify()),
            cx.observe(&pictures, |_, _, cx| cx.notify()),
        ];
        let look = wake::every(LOOK_EVERY, Scope::Tasks, cx, Self::refresh);
        let refine = Refine::new(window, cx);
        let mut page = Self {
            hub,
            pictures,
            focus,
            seen,
            title: Field::new(title),
            body: Field::new(body),
            scroll: ScrollHandle::new(),
            sketches: HashMap::new(),
            asked: false,
            larger: None,
            preview: None,
            held: None,
            shows: false,
            clear: true,
            covered: false,
            picker: None,
            naming: None,
            subtask: None,
            folded: false,
            refine,
            narrow: false,
            note: None,
            adding: 0,
            saving: None,
            _look: look,
            _subs: subs,
        };
        let (of, row) = match &page.seen.card {
            Some(card) => (card.id.clone(), card.row.clone()),
            None => ("new".to_owned(), Row::default()),
        };
        page.title
            .fill(format!("card:{of}:title"), text(&row, "title"), window, cx);
        page.body
            .fill(format!("card:{of}:text"), text(&row, "text"), window, cx);
        page.look(window, cx);
        page
    }

    pub fn is_new(&self) -> bool {
        self.seen.card.is_none()
    }

    // The id of the task, empty for a new one.
    pub fn id(&self) -> &str {
        self.seen.card.as_ref().map_or("", |c| &c.id)
    }

    pub fn focus_title(&self, window: &mut Window, cx: &mut Context<Self>) {
        self.title.input.update(cx, |i, cx| i.focus(window, cx));
    }

    // Enter in the title goes on to the description.
    pub(super) fn title_done(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.save(cx);
        self.body.input.update(cx, |b, cx| b.focus(window, cx));
    }

    // An image or a change is on its way, so the Board keeps the page when another one opens.
    pub fn waits(&self) -> bool {
        self.adding > 0 || self.refine.waits()
    }

    // Why a new task cannot be made yet.
    pub(super) fn waits_for(&self, cx: &App) -> Option<&'static str> {
        if one_line(&self.title.text(cx)).is_empty() {
            Some("Give the task a title first")
        } else if self.adding > 0 {
            Some("Wait until the image is added")
        } else {
            None
        }
    }

    // The title and description of a new task, none while it cannot be made.
    pub fn draft(&self, cx: &App) -> Option<(String, String)> {
        let text = || self.body.text(cx).trim_end().to_owned();
        self.waits_for(cx)
            .is_none()
            .then(|| (one_line(&self.title.text(cx)), text()))
    }

    // A new task was made of the typed text.
    pub fn clear(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.saving = None;
        self.title.clear(window, cx);
        self.body.clear(window, cx);
    }

    // The Board read the task again, which another device may have changed.
    pub fn follow(&mut self, seen: Seen, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(card) = &seen.card {
            self.title.follow(&card.title, window, cx);
            self.body.follow(text(&card.row, "text"), window, cx);
        }
        self.seen = seen;
        self.look(window, cx);
        cx.notify();
    }

    fn typed(&mut self, cx: &mut Context<Self>) {
        // While you go on typing it is saved now and then too.
        if self.saving.is_none() {
            self.saving = Some(cx.spawn(async move |this, cx| {
                cx.background_executor().timer(SAVE_AFTER).await;
                let _ = this.update(cx, |p, cx| p.save(cx));
            }));
        }
        cx.notify();
    }

    // Writes what was typed. An empty title is not written, and a new task keeps its text on this Mac until it is made.
    pub fn save(&mut self, cx: &mut Context<Self>) {
        self.saving = None;
        self.stash_changes(cx);
        let Some(card) = &self.seen.card else {
            self.title.stash(cx);
            self.body.stash(cx);
            return;
        };
        let mut patch = Row::new();
        if !self.title.text(cx).trim().is_empty()
            && let Some(title) = self.title.take(&card.title, one_line, cx)
        {
            patch.insert("title".into(), json!(title));
        }
        let was = text(&card.row, "text");
        if let Some(body) = self.body.take(was, |t| t.trim_end().to_owned(), cx) {
            let body = if body.is_empty() { Value::Null } else { json!(body) };
            patch.insert("text".into(), body);
        }
        if !patch.is_empty() {
            let row = card.row.clone();
            self.hub.update(cx, |h, cx| h.update(row, patch, cx));
        }
    }

    // One of the lines under a field that another device changed too.
    pub(super) fn settle(&mut self, title: bool, pick: Pick, window: &mut Window, cx: &mut Context<Self>) {
        let Some(card) = &self.seen.card else { return };
        if title {
            self.title.settle(&card.title, pick, window, cx);
        } else {
            self.body.settle(text(&card.row, "text"), pick, window, cx);
        }
        self.look(window, cx);
        self.save(cx);
        cx.notify();
    }

    // The page goes away: the text is saved, and nothing native stays on the window.
    pub fn leave(&mut self, cx: &mut Context<Self>) {
        self.save(cx);
        self.naming = None;
        self.subtask = None;
        self.set_shown(false, cx);
    }

    // Closes what lies over the page, or leaves the field. False when there is neither, so the page itself closes.
    pub fn escape(&mut self, window: &mut Window, cx: &mut Context<Self>) -> bool {
        if self.naming.take().is_some() | self.subtask.take().is_some() {
            self.focus.focus(window, cx);
            cx.notify();
            return true;
        }
        if self.picker.is_none() && self.drop_writing(window, cx) {
            return true;
        }
        let over = self.picker.take().is_some() || self.larger.is_some();
        let typing = !self.focus.is_focused(window) && self.focus.contains_focused(window, cx);
        self.close_larger(window, cx);
        over || typing
    }

    pub(super) fn name_project(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let input = cx.new(|cx| InputState::new(window, cx).placeholder("Project name"));
        input.update(cx, |i, cx| i.focus(window, cx));
        let sub = cx.subscribe_in(&input, window, |p, _, ev: &InputEvent, window, cx| match ev {
            InputEvent::PressEnter { .. } => {
                p.named(cx);
                p.focus.focus(window, cx);
            }
            InputEvent::Blur => p.named(cx),
            _ => {}
        });
        self.naming = Some((input, sub));
        cx.notify();
    }

    // Puts the task in the project of the typed name; without one it stays where it is.
    fn named(&mut self, cx: &mut Context<Self>) {
        let Some((input, _)) = self.naming.take() else { return };
        let name = one_line(&input.read(cx).value());
        if !name.is_empty() {
            cx.emit(TaskEvent::Project(Some(name)));
        }
        cx.notify();
    }

    // The sketches in the description, read again now and then.
    fn keys(&self, cx: &App) -> Vec<Key> {
        let links = self.body.input.read(cx).links();
        links
            .filter_map(|(_, kind)| match kind {
                PartKind::Sketch { slug, screen, .. } => Some((slug.clone(), screen.clone())),
                _ => None,
            })
            .collect()
    }

    fn look(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let keys = self.keys(cx);
        self.add_fields(&keys, window, cx);
        for key in keys {
            if !self.sketches.contains_key(&key) {
                self.sketches.insert(key.clone(), Sketch::default());
                self.read(key, cx);
            }
        }
        if !self.asked && self.body.input.read(cx).asks_screens() {
            self.asked = true;
            self.ask_screens(window, cx);
        }
    }

    pub fn refresh(&mut self, cx: &mut Context<Self>) {
        for key in self.keys(cx) {
            // The first read of the others is on its way.
            if self.sketches.get(&key).is_some_and(|s| !matches!(s.got, Got::Wait)) {
                self.read(key, cx);
            }
        }
    }

    // The server says that a chat began or ended a version of this sketch.
    pub fn heard(&mut self, card: &str, key: Key, cx: &mut Context<Self>) {
        if self.id() == card && self.sketches.contains_key(&key) {
            self.read(key, cx);
        }
    }

    // Reads a sketch that failed once more.
    pub(super) fn again(&mut self, key: &Key, cx: &mut Context<Self>) {
        if let Some(page) = self.page_of(key).map(|(page, _, _)| page) {
            self.pictures.update(cx, |p, _| p.forget(&page));
        } else {
            self.sketches.insert(key.clone(), Sketch::default());
            self.read(key.clone(), cx);
        }
        cx.notify();
    }

    // The text of the task changed so lately that the hub may not have it yet.
    pub(super) fn settling(&self) -> bool {
        let at = self.seen.card.as_ref().map(|c| num(&c.row, "updated_at"));
        at.is_some_and(|at| now_ms() - at < SETTLES_MS)
    }

    fn read(&mut self, key: Key, cx: &mut Context<Self>) {
        let api = self.hub.read(cx).api();
        let (card, project) = (self.id().to_owned(), self.seen.project.clone().unwrap_or_default());
        let (slug, screen) = key.clone();
        fetch(
            cx,
            move || {
                if !card.is_empty() {
                    return api.card_sketch(&card, &slug, &screen).map_err(|e| e.to_string());
                }
                let all = api.card_designs("", &project).map_err(|e| e.to_string())?;
                let found = all.into_iter().find(|l| l.slug == slug && l.screen == screen);
                Ok(found.map(as_sketch))
            },
            move |p: &mut Self, got, cx| p.took(key, got, cx),
        );
    }

    fn took(&mut self, key: Key, got: Result<Option<CardSketch>, String>, cx: &mut Context<Self>) {
        let settling = self.settling();
        let Some(sketch) = self.sketches.get_mut(&key) else {
            return;
        };
        match got {
            Ok(Some(s)) => sketch.take(s),
            Ok(None) if settling => return self.read_later(key, cx),
            Ok(None) => sketch.got = Got::Gone,
            // One that was read stays.
            Err(_) if matches!(sketch.got, Got::Here(_)) => {}
            Err(e) => sketch.got = Got::Failed(e),
        }
        cx.notify();
    }

    pub(super) fn read_later(&self, key: Key, cx: &mut Context<Self>) {
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(LOOK_AGAIN).await;
            let _ = this.update(cx, |p, cx| p.read(key, cx));
        })
        .detach();
    }

    fn ask_screens(&self, window: &mut Window, cx: &mut Context<Self>) {
        let api = self.hub.read(cx).api();
        let (card, project) = (self.id().to_owned(), self.seen.project.clone().unwrap_or_default());
        let got = cx.background_spawn(async move { api.card_designs(&card, &project) });
        cx.spawn_in(window, async move |this, cx| {
            let all = match got.await {
                Ok(all) => all,
                Err(e) => return log::warn!("designs not read: {e}"),
            };
            let screens = all.into_iter().map(|l| DrawnScreen {
                slug: l.slug,
                screen: l.screen,
                name: l.name,
            });
            let screens: Vec<DrawnScreen> = screens.collect();
            let _ = this.update_in(cx, |p, window, cx| {
                p.body.input.update(cx, |b, cx| b.know(screens, window, cx));
                p.look(window, cx);
            });
        })
        .detach();
    }

    // The page of a sketch on show, whether it is a phone's, and who asks for it.
    pub(super) fn page_of(&self, key: &Key) -> Option<(Page, bool, Source)> {
        let sketch = self.sketches.get(key)?;
        let (s, v) = sketch.shown()?;
        let page = Page {
            slug: s.slug.clone(),
            screen: s.screen.clone(),
            version: v.version,
            at: v.at as i64,
        };
        let card = self.id().to_owned();
        // The server gives any design in its newest version, and the older ones only once it knows the link.
        let source = if self.is_new() || (self.settling() && newest(s) == Some(v.version)) {
            Source::Linkable {
                card,
                project: self.seen.project.clone().unwrap_or_default(),
            }
        } else {
            Source::Linked { card }
        };
        Some((page, s.app == "phone", source))
    }

    // Has the pictures made and the images read that the description shows.
    pub(super) fn want_pictures(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (api, dark) = (self.hub.read(cx).api(), Theme::of(cx).dark);
        let asks: Vec<Ask> = self
            .keys(cx)
            .iter()
            .filter_map(|key| self.page_of(key))
            .map(|(page, phone, source)| Ask {
                page,
                source,
                phone,
                dark,
            })
            .collect();
        let links = self.body.input.read(cx).links();
        let images: Vec<String> = links
            .filter_map(|(_, kind)| match kind {
                PartKind::Image { path, .. } => Some(path.clone()),
                _ => None,
            })
            .collect();
        let card = self.id().to_owned();
        self.pictures.update(cx, |p, cx| {
            for ask in asks {
                p.want(ask, &api, window, cx);
            }
            for path in images {
                p.want_image(&card, &path, &api, cx);
            }
        });
    }

    pub(super) fn pick_version(&mut self, key: &Key, version: u32, cx: &mut Context<Self>) {
        if let Some(sketch) = self.sketches.get_mut(key) {
            sketch.version = Some(version);
            cx.notify();
        }
    }

    pub(super) fn picking(&self) -> Option<&Entity<Linker>> {
        self.picker.as_ref().map(|p| &p.list)
    }

    // The list of designs, for a new sketch or for one in the place of another.
    pub(super) fn choose_sketch(&mut self, instead: Option<Key>, window: &mut Window, cx: &mut Context<Self>) {
        self.close_larger(window, cx);
        let (hub, pictures) = (self.hub.read(cx).api(), self.pictures.clone());
        let (card, project) = (self.id().to_owned(), self.seen.project.clone().unwrap_or_default());
        let list = cx.new(|cx| Linker::new(hub, pictures, card, project, window, cx));
        let subs = [
            cx.subscribe_in(&list, window, |p, _, picked: &link::Picked, window, cx| {
                p.link(picked.0.clone(), window, cx);
            }),
            cx.subscribe_in(&list, window, |p, _, _: &link::Closed, window, cx| {
                p.picker = None;
                p.close_larger(window, cx);
            }),
        ];
        self.picker = Some(Picker {
            list,
            instead,
            _subs: subs,
        });
        cx.notify();
    }

    fn link(&mut self, l: LinkableSketch, window: &mut Window, cx: &mut Context<Self>) {
        let instead = self.picker.take().and_then(|p| p.instead);
        let line = sketch_line(&l.name, &l.slug, &l.screen);
        let key = (l.slug.clone(), l.screen.clone());
        self.sketches.insert(key.clone(), Sketch::here(as_sketch(l)));
        self.body
            .input
            .update(cx, |b, cx| match instead.and_then(|key| b.sketch(&key)) {
                Some(i) => b.replace(i, Some(&line), window, cx),
                None => b.insert(&line, window, cx),
            });
        self.save(cx);
        // Its other versions, once the hub has the link.
        if !self.is_new() {
            self.read_later(key, cx);
        }
        self.focus.focus(window, cx);
        cx.notify();
    }

    // Takes link `i` out of the text. The design or image itself stays where it is.
    pub(super) fn remove(&mut self, i: usize, window: &mut Window, cx: &mut Context<Self>) {
        self.close_larger(window, cx);
        self.body.input.update(cx, |b, cx| b.replace(i, None, window, cx));
        self.save(cx);
    }

    pub(super) fn choose_images(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let pick = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: true,
            prompt: Some("Add".into()),
        });
        cx.spawn_in(window, async move |this, cx| {
            let Ok(Ok(Some(paths))) = pick.await else { return };
            let _ = this.update_in(cx, |p, window, cx| p.add_paths(paths, window, cx));
        })
        .detach();
    }

    pub(super) fn add_paths(&mut self, paths: Vec<PathBuf>, window: &mut Window, cx: &mut Context<Self>) {
        self.upload(move || read_picked(&paths), window, cx);
    }

    // False when the clipboard has no image, so its text is pasted.
    pub(super) fn paste(&mut self, item: &ClipboardItem, window: &mut Window, cx: &mut Context<Self>) -> bool {
        for entry in item.entries() {
            match entry {
                ClipboardEntry::Image(image) => {
                    let image = pasted(image);
                    self.upload(move || vec![image], window, cx);
                    return true;
                }
                ClipboardEntry::ExternalPaths(paths) => {
                    self.add_paths(paths.paths().to_vec(), window, cx);
                    return true;
                }
                ClipboardEntry::String(_) => {}
            }
        }
        false
    }

    // Uploads the images and puts them in the text; the others are named in a line under it.
    fn upload(
        &mut self,
        files: impl FnOnce() -> Vec<Picked> + Send + 'static,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.note = None;
        self.adding += 1;
        cx.notify();
        let api = self.hub.read(cx).api();
        let sent = cx.background_spawn(async move {
            let (mut lines, mut failed) = (Vec::new(), Vec::new());
            for (name, mime, bytes) in files() {
                let image = if mime.starts_with("image/") {
                    bytes
                } else {
                    Err("not an image".to_owned())
                };
                match image.and_then(|b| api.paste_in_card(&name, &mime, &b).map_err(|e| e.to_string())) {
                    Ok(path) => lines.push(image_line(&name, &path)),
                    Err(why) => failed.push((name, why)),
                }
            }
            (lines, failed)
        });
        cx.spawn_in(window, async move |this, cx| {
            let (lines, failed) = sent.await;
            let _ = this.update_in(cx, |p, window, cx| {
                p.adding -= 1;
                p.note = not_attached(&failed);
                if !lines.is_empty() {
                    let lines = lines.join("\n");
                    p.body.input.update(cx, |b, cx| b.insert(&lines, window, cx));
                    p.save(cx);
                }
                cx.notify();
            });
        })
        .detach();
    }

    pub(super) fn focus_page(&self, window: &mut Window, cx: &mut Context<Self>) {
        self.focus.focus(window, cx);
    }

    // What a chat reads of the open card, as it is typed now.
    pub fn page_text(&self, cx: &App) -> PageText {
        let card = |c: &Card| format!("{} (id {}, {})", c.title, c.id, c.column);
        let seen = &self.seen;
        let id = seen.card.as_ref().map_or("not made yet", |c| c.id.as_str());
        PageText::new("Card")
            .fact("Open card", self.title.text(cx))
            .fact("Id", id)
            .fact("Column", seen.column)
            .fact("Project", seen.project.as_deref().unwrap_or_default())
            .fact("Subtask of", seen.parent.as_ref().map(card).unwrap_or_default())
            .fact("Text", self.body.text(cx))
            .list("Subtasks", seen.subtasks.iter().map(card))
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let sketches = self.keys(cx).into_iter().map(|key| {
            let shown = self.sketches.get(&key).and_then(Sketch::shown);
            let change = self.change_state(&key, cx);
            json!({ "sketch": key.1, "version": shown.map(|(_, v)| v.version), "change": change })
        });
        json!({
            "id": self.seen.card.as_ref().map(|c| &c.id),
            "column": self.seen.column,
            "project": self.seen.project,
            "place": self.seen.place,
            "parent": self.seen.parent.as_ref().map(|c| &c.title),
            "subtasks": self.seen.subtasks.iter().map(|c| &c.title).collect::<Vec<_>>(),
            "title": self.title.text(cx),
            "text": self.body.text(cx),
            "sketches": sketches.collect::<Vec<_>>(),
            "larger": self.larger.as_ref().map(|(_, screen)| screen),
            "page": self.preview.as_ref().and_then(|p| p.read(cx).probe(cx)),
            "linking": self.picking().map(|l| l.read(cx).bridge_state(cx)),
            "pins": self.refine.pins.len(),
            "drawOne": self.first_state(cx),
            "note": self.note,
        })
    }
}
