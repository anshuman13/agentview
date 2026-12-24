// The sketches and images that tasks show, and the sketches a chat opened. A sketch in a text that scrolls is a picture of its page, made by the camera,
// one at a time, in the theme of the app; Larger shows the page itself. Both are read once and kept while the app runs.
use std::collections::{HashMap, HashSet, VecDeque};
use std::rc::Rc;
use std::sync::Arc;
use std::time::Duration;

use gpui_kit::*;

use crate::design::camera::{Camera, Drawing};
use crate::net::Api;
use crate::sketches::rules::sketch_problem;
use crate::workspace::files::fetch;

// A page that has not loaded by then does not hold up the others.
const PATIENCE: Duration = Duration::from_secs(10);

// One version of a sketch, or a file a chat opened: the chat, its path, no version and when.
// A version that is drawn again keeps its number, so the time is part of it.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Page {
    pub slug: String,
    pub screen: String,
    pub version: u32,
    pub at: i64,
}

// Who asks for it: the server serves a task what its text links, and any design it could link in the newest version. A
// chat reads the file itself.
#[derive(Clone, Debug)]
pub enum Source {
    Linked { card: String },
    Linkable { card: String, project: String },
    Opened { chat: String, path: String },
}

impl Source {
    fn read(&self, page: &Page, api: &Api) -> Result<Vec<u8>, String> {
        let got = match self {
            Self::Linked { card } => api.card_sketch_file(card, &page.slug, &page.screen, page.version),
            Self::Linkable { card, project } => api.card_design_file(card, project, &page.slug, &page.screen),
            Self::Opened { chat, path } => return opened(chat, path, api),
        };
        got.map_err(|e| e.to_string())
    }
}

fn opened(chat: &str, path: &str, api: &Api) -> Result<Vec<u8>, String> {
    let file = api.read_file(chat, path).map_err(|e| e.to_string())?;
    match sketch_problem(file.content.encode_utf16().count(), file.mtime, file.binary) {
        Some("large") => Err("it is too large".into()),
        Some(_) => Err("it is gone".into()),
        None => Ok(file.content.into_bytes()),
    }
}

// A picture a page shows.
#[derive(Clone, Debug)]
pub struct Ask {
    pub page: Page,
    pub source: Source,
    pub phone: bool,
    pub dark: bool,
}

type Read<T> = Result<T, String>;
type Shown = Read<Arc<Image>>;
// The page and whether it is dark.
type Look = (Page, bool);

#[derive(Default)]
pub struct Pictures {
    pages: HashMap<Page, Read<Arc<str>>>,
    // On their way from the server.
    asked: HashSet<Page>,
    shots: HashMap<Look, Shown>,
    images: HashMap<String, Option<Shown>>,
    camera: Option<Rc<Camera>>,
    waits: VecDeque<(Look, Drawing)>,
    // The picture being taken, and the clock that gives up on it.
    taking: Option<(Task<()>, Task<()>)>,
}

impl Pictures {
    pub fn page(&self, page: &Page) -> Option<&Read<Arc<str>>> {
        self.pages.get(page)
    }

    pub fn shot(&self, page: &Page, dark: bool) -> Option<&Shown> {
        self.shots.get(&(page.clone(), dark))
    }

    pub fn image(&self, path: &str) -> Option<&Shown> {
        self.images.get(path)?.as_ref()
    }

    // Reads the page, and has its picture taken unless it is there or waits already.
    pub fn want(&mut self, ask: Ask, api: &Api, window: &mut Window, cx: &mut Context<Self>) {
        match self.pages.get(&ask.page) {
            Some(Ok(_)) => return self.shoot(&ask, window, cx),
            Some(Err(_)) => return,
            None => {}
        }
        if !self.asked.insert(ask.page.clone()) {
            return;
        }
        let (of, api) = (ask.clone(), api.clone());
        let got = cx.background_spawn(async move { of.source.read(&of.page, &api) });
        cx.spawn_in(window, async move |this, cx| {
            let got = got.await;
            let _ = this.update_in(cx, |p, window, cx| {
                p.asked.remove(&ask.page);
                let html = got.map(|b| Arc::<str>::from(&*String::from_utf8_lossy(&b)));
                p.pages.insert(ask.page.clone(), html);
                p.shoot(&ask, window, cx);
                cx.notify();
            });
        })
        .detach();
    }

    // Reads a page again that could not be read or shown.
    pub fn forget(&mut self, page: &Page) {
        self.pages.remove(page);
        self.shots.retain(|(of, _), _| of != page);
    }

    pub fn want_image(&mut self, card: &str, path: &str, api: &Api, cx: &mut Context<Self>) {
        if self.images.contains_key(path) {
            return;
        }
        self.images.insert(path.to_owned(), None);
        let (api, card, file, key) = (api.clone(), card.to_owned(), path.to_owned(), path.to_owned());
        fetch(
            cx,
            move || api.card_image(&card, &file).map_err(|e| e.to_string()),
            move |p: &mut Self, got, cx| {
                let image = got.and_then(|(bytes, mime)| {
                    let format = ImageFormat::from_mime_type(&mime).ok_or("This is no image")?;
                    Ok(Arc::new(Image::from_bytes(format, bytes)))
                });
                p.images.insert(key, Some(image));
                cx.notify();
            },
        );
    }

    fn shoot(&mut self, ask: &Ask, window: &mut Window, cx: &mut Context<Self>) {
        let look = (ask.page.clone(), ask.dark);
        let waits = self.waits.iter().any(|(l, _)| *l == look);
        let Some(Ok(html)) = self
            .pages
            .get(&ask.page)
            .filter(|_| !waits && !self.shots.contains_key(&look))
        else {
            return;
        };
        let drawing = Drawing {
            html: html.to_string(),
            device: if ask.phone { "phone" } else { "desktop" },
            dark: ask.dark,
            state: "filled".into(),
        };
        if self.camera.is_none() {
            match Camera::new(window) {
                Ok(camera) => self.camera = Some(Rc::new(camera)),
                Err(e) => {
                    log::warn!("sketch: {e}");
                    self.shots.insert(look, Err("this Mac cannot draw it".into()));
                    return;
                }
            }
        }
        self.waits.push_back((look, drawing));
        self.take_next(cx);
    }

    // The one being taken stays first in line until it is there.
    fn take_next(&mut self, cx: &mut Context<Self>) {
        if self.taking.is_some() {
            return;
        }
        let (Some(camera), Some((look, drawing))) = (self.camera.clone(), self.waits.front().cloned()) else {
            return;
        };
        let late = look.clone();
        let take = cx.spawn(async move |this, cx| {
            let got = camera.take(&drawing).await;
            let image = got.map(|b| Arc::new(Image::from_bytes(ImageFormat::Png, b)));
            let _ = this.update(cx, |p, cx| p.taken(look, image, cx));
        });
        let give_up = cx.spawn(async move |this, cx| {
            cx.background_executor().timer(PATIENCE).await;
            let _ = this.update(cx, |p, cx| p.taken(late, Err("it took too long".into()), cx));
        });
        self.taking = Some((take, give_up));
    }

    fn taken(&mut self, look: Look, got: Shown, cx: &mut Context<Self>) {
        self.taking = None;
        self.waits.pop_front();
        self.shots.insert(look, got);
        self.take_next(cx);
        cx.notify();
    }
}
