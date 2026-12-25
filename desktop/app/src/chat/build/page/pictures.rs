// The pictures of the page: a screen as it is now, its drawing, and the built one. They are read once they are drawn,
// kept by when they were made, and the old one shows until a newer one is there. A drawing that is an HTML page goes
// through the camera, one at a time.
use std::cell::RefCell;
use std::collections::{HashMap, VecDeque};
use std::rc::Rc;
use std::sync::Arc;
use std::time::Duration;

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::BuildPage;
use super::rules;
use crate::design::camera::{Camera, Drawing};
use crate::protocol::{BuildPlan, BuildScreen, BuildView, DesignVersion, PlanScreen};
use crate::theme::{Colors, Theme, tokens};
use crate::workspace::files::fetch;

const FILLED: &str = "filled";
// A page that has not loaded by then does not hold up the others.
const PATIENCE: Duration = Duration::from_secs(10);

// Whose files it is read from.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub(super) enum Of {
    // By slug.
    Plan(String),
    // By the build's id.
    Build(String),
}

#[derive(Debug, Clone, PartialEq)]
pub(super) struct Shot {
    pub of: Of,
    pub file: String,
    // When it was made: a new picture keeps its file name.
    pub at: f64,
    pub phone: bool,
    // The state a drawing shows, "filled", "empty", "loading" or "failed".
    pub state: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct Key {
    of: Of,
    file: String,
    // Of a drawing only, whose page follows both.
    look: Option<(String, bool)>,
}

struct Held {
    at: f64,
    // None until it has been read, or why it could not be.
    got: Option<Result<Arc<Image>, String>>,
}

#[derive(Default)]
pub(super) struct Pictures {
    held: HashMap<Key, Held>,
    // Drawn and not read yet, noted while the page draws.
    wants: RefCell<Vec<Shot>>,
    camera: Option<Rc<Camera>>,
    waits: VecDeque<(Key, f64, Drawing)>,
    // The drawing being taken, and the clock that gives up on it.
    taking: Option<(Task<()>, Task<()>)>,
}

impl Pictures {
    pub fn clear(&mut self) {
        self.held.clear();
        self.wants.borrow_mut().clear();
        self.waits.clear();
        self.taking = None;
    }

    pub fn wanted(&self) -> bool {
        !self.wants.borrow().is_empty()
    }

    // How many show, and how many could not be read.
    pub fn counts(&self) -> (usize, usize) {
        let count = |ok: bool| {
            let got = self.held.values().filter_map(|h| h.got.as_ref());
            got.filter(|g| g.is_ok() == ok).count()
        };
        (count(true), count(false))
    }

    pub fn failed(&self, shot: &Shot, dark: bool) -> bool {
        let held = self.held.get(&shot.key(dark)).filter(|h| h.at == shot.at);
        held.is_some_and(|h| matches!(h.got, Some(Err(_))))
    }

    // It is read again with the next draw.
    pub fn forget(&mut self, shot: &Shot, dark: bool) {
        self.held.remove(&shot.key(dark));
    }
}

pub(super) fn is_page(file: &str) -> bool {
    file.rsplit('.').next() == Some("html")
}

impl Shot {
    fn key(&self, dark: bool) -> Key {
        Key {
            of: self.of.clone(),
            file: self.file.clone(),
            look: is_page(&self.file).then(|| (self.state.clone(), dark)),
        }
    }
}

// Its drawing, else the screen as it is today, none without either.
pub(super) fn plan_shot(plan: &BuildPlan, s: &PlanScreen, drawn: Option<&DesignVersion>) -> Option<Shot> {
    let (file, at, state) = match drawn {
        Some(v) => (v.file.clone(), v.at, v.states.first().cloned()),
        None => (s.now.clone().or_else(|| s.picture.clone())?, plan.at, None),
    };
    Some(Shot {
        of: Of::Plan(plan.slug.clone()),
        file,
        at,
        phone: s.app == "phone",
        state: state.unwrap_or_else(|| FILLED.into()),
    })
}

fn shot(view: &BuildView, s: &BuildScreen, state: &str, file: &str, at: f64) -> Shot {
    Shot {
        of: Of::Build(view.sum.id.clone()),
        file: file.to_owned(),
        at,
        phone: s.app == "phone",
        state: state.to_owned(),
    }
}

// The screen as far as it is built: the real one, else as it was meant.
pub(super) fn latest(view: &BuildView, s: &BuildScreen, state: &str, dark: bool) -> Option<Shot> {
    real(view, s, state, dark).or_else(|| meant(view, s, state, dark))
}

pub(super) fn real(view: &BuildView, s: &BuildScreen, state: &str, dark: bool) -> Option<Shot> {
    let real = s.real.as_ref()?;
    let p = rules::built(&real.pictures, state, theme(dark))?;
    Some(shot(view, s, state, &p.file, real.at))
}

// Its drawing, else the screen from before the build.
pub(super) fn meant(view: &BuildView, s: &BuildScreen, state: &str, dark: bool) -> Option<Shot> {
    if let Some(d) = &s.drawing {
        return Some(shot(view, s, state, &d.file, f64::from(d.version)));
    }
    let p = rules::before(&s.before, theme(dark))?;
    Some(shot(view, s, FILLED, &p.file, 0.))
}

fn theme(dark: bool) -> &'static str {
    if dark { "dark" } else { "light" }
}

impl BuildPage {
    // The picture in its frame, which fills the box it is put in. Call it only while the page draws, never from a list
    // that draws its rows later: that is how the page knows what to read.
    pub(super) fn picture(&self, shot: &Shot, c: &Colors, cx: &App) -> Div {
        let frame = div()
            .flex()
            .items_center()
            .justify_center()
            .size_full()
            .overflow_hidden()
            .rounded(tokens::R_CONTROL)
            .border_1()
            .border_color(c.border)
            .bg(c.card);
        match self.got(shot, cx) {
            Some(Ok(image)) => frame.child(img(image.clone()).size_full().object_fit(ObjectFit::Contain)),
            Some(Err(why)) => frame.child(
                div()
                    .p(tokens::SPACE_8)
                    .text_center()
                    .text_size(tokens::TEXT_META)
                    .text_color(c.fg_muted)
                    .child(format!("No picture: {why}")),
            ),
            None => frame,
        }
    }

    // What was read of a picture. One without its newest is read after this draw.
    fn got(&self, shot: &Shot, cx: &App) -> Option<&Result<Arc<Image>, String>> {
        let held = self.pictures.held.get(&shot.key(Theme::of(cx).dark));
        if held.is_none_or(|h| h.at != shot.at) {
            self.pictures.wants.borrow_mut().push(shot.clone());
        }
        held?.got.as_ref()
    }

    // The top left of the picture in a frame of this width and height, drawn `wide`.
    pub(super) fn cropped(&self, shot: &Shot, frame: (Pixels, Pixels), wide: Pixels, c: &Colors, cx: &App) -> Div {
        let image = match self.got(shot, cx) {
            Some(Ok(image)) => Some(img(image.clone()).absolute().top_0().left_0().w(wide)),
            _ => None,
        };
        div()
            .relative()
            .flex_none()
            .w(frame.0)
            .h(frame.1)
            .overflow_hidden()
            .rounded(tokens::R_ROW)
            .border_1()
            .border_color(c.border_card)
            .bg(c.card)
            .children(image)
    }

    // Reads the pictures the last draw had no newest one of.
    pub(super) fn read_pictures(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let dark = Theme::of(cx).dark;
        for shot in self.pictures.wants.take() {
            let key = shot.key(dark);
            if self.pictures.held.get(&key).is_some_and(|h| h.at == shot.at) {
                continue;
            }
            let old = self.pictures.held.remove(&key).and_then(|h| h.got);
            let held = Held { at: shot.at, got: old };
            self.pictures.held.insert(key.clone(), held);
            if key.look.is_some() && self.pictures.camera.is_none() {
                match Camera::new(window) {
                    Ok(camera) => self.pictures.camera = Some(Rc::new(camera)),
                    Err(e) => {
                        log::warn!("drawing: {e}");
                        self.took_picture(&key, shot.at, Err("this Mac cannot draw it".into()), cx);
                        continue;
                    }
                }
            }
            self.read_picture(key, shot, dark, cx);
        }
    }

    fn read_picture(&self, key: Key, shot: Shot, dark: bool, cx: &mut Context<Self>) {
        let (api, chat) = (self.store.read(cx).api(), self.key.chat.clone());
        let Shot {
            of,
            file,
            at,
            phone,
            state,
        } = shot;
        let format = match file.rsplit('.').next() {
            Some("jpg" | "jpeg") => ImageFormat::Jpeg,
            Some("webp") => ImageFormat::Webp,
            _ => ImageFormat::Png,
        };
        fetch(
            cx,
            move || {
                let got = match &of {
                    Of::Plan(slug) => api.plan_file(&chat, slug, &file),
                    Of::Build(run) => api.run_file(&chat, run, &file),
                };
                got.map_err(|e| e.to_string())
            },
            move |p, got, cx| match got {
                Ok(bytes) if key.look.is_some() => {
                    let page = Drawing {
                        html: String::from_utf8_lossy(&bytes).into_owned(),
                        device: if phone { "phone" } else { "desktop" },
                        dark,
                        state,
                    };
                    p.pictures.waits.push_back((key, at, page));
                    p.take_next(cx);
                }
                got => {
                    let image = got.map(|b| Arc::new(Image::from_bytes(format, b)));
                    p.took_picture(&key, at, image, cx);
                }
            },
        );
    }

    fn take_next(&mut self, cx: &mut Context<Self>) {
        if self.pictures.taking.is_some() {
            return;
        }
        let Some(camera) = self.pictures.camera.clone() else {
            return;
        };
        let Some((key, at, page)) = self.pictures.waits.pop_front() else {
            return;
        };
        let late = key.clone();
        let take = cx.spawn(async move |this, cx| {
            let got = camera.take(&page).await;
            let image = got.map(|b| Arc::new(Image::from_bytes(ImageFormat::Png, b)));
            let _ = this.update(cx, |p, cx| p.taken(&key, at, image, cx));
        });
        let give_up = cx.spawn(async move |this, cx| {
            cx.background_executor().timer(PATIENCE).await;
            let _ = this.update(cx, |p, cx| p.taken(&late, at, Err("it took too long".into()), cx));
        });
        self.pictures.taking = Some((take, give_up));
    }

    fn taken(&mut self, key: &Key, at: f64, got: Result<Arc<Image>, String>, cx: &mut Context<Self>) {
        self.pictures.taking = None;
        self.took_picture(key, at, got, cx);
        self.take_next(cx);
    }

    // An older picture stays when the newer one could not be read. One of another chat has no place here any more.
    fn took_picture(&mut self, key: &Key, at: f64, got: Result<Arc<Image>, String>, cx: &mut Context<Self>) {
        let Some(held) = self.pictures.held.get_mut(key).filter(|h| h.at == at) else {
            return;
        };
        if got.is_ok() || !matches!(held.got, Some(Ok(_))) {
            held.got = Some(got);
        }
        cx.notify();
    }
}
