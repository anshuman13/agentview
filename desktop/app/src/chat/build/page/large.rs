// One picture over the whole page. A drawing stands there as the page it is, in a web view, so its steps and choices work;
// a built screen is an image. A plan says itself which one is open (`plan/picture.rs`), and the open one of a build is
// kept here. The web view is native and paints over everything, so it goes away while a menu, a question of the page or
// another page is on show. The arrows step through a drawing and then go to the one after or before it, and Escape closes it.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::pictures::{self, Of, Shot, is_page};
use super::plan::{DESKTOP_SHAPE, PHONE_SHAPE};
use super::{BuildPage, Shown};
use crate::design::pins::Turned;
use crate::design::preview::{Closing, Doc, Preview};
use crate::format::capital;
use crate::protocol::{BuildScreen, BuildView};
use crate::theme::menu::{self, Entry};
use crate::theme::{Colors, Theme, kit, tokens};

const PHONE_MOST: f32 = 390.;

// The file of a drawing and when it was made.
type Source = (Of, String, f64);

// What the web view holds.
#[derive(Clone, PartialEq)]
struct Held {
    shot: Shot,
    dark: bool,
}

// It has the keys while a picture is large, and what had them before gets them back.
struct Keys {
    own: FocusHandle,
    before: Option<FocusHandle>,
}

#[derive(Default)]
pub(super) struct Large {
    keys: Option<Keys>,
    // The open screen of the build, by its id, and the state you chose.
    screen: Option<String>,
    state: Option<String>,
    // The page shows and nothing of the window lies over it; something of the page itself does.
    clear: bool,
    covered: bool,
    html: Option<(Source, Result<String, String>)>,
    reading: Option<(Source, Task<()>)>,
    preview: Option<Entity<Preview>>,
    held: Option<Held>,
    shows: bool,
}

impl Large {
    pub fn leave(&mut self) {
        (self.screen, self.state) = (None, None);
    }

    // For another chat. The web view stays for its drawings.
    pub fn forget(&mut self) {
        self.leave();
        (self.html, self.reading) = (None, None);
    }
}

// A screen of the choice in the header.
pub(super) struct Choice {
    pub id: String,
    pub name: String,
    pub phone: bool,
}

// What a choice in the header does with it.
type Pick = fn(&mut BuildPage, String, &mut Context<BuildPage>);

fn source(shot: &Shot) -> Source {
    (shot.of.clone(), shot.file.clone(), shot.at)
}

// The screen as far as it is built, and the states that picture has.
fn built<'a>(view: &BuildView, s: &'a BuildScreen, dark: bool) -> Option<(Shot, &'a [String])> {
    let shot = pictures::latest(view, s, "filled", dark)?;
    let drawn = s.drawing.as_ref().filter(|d| d.file == shot.file);
    Some((shot, drawn.map(|d| d.states.as_slice()).unwrap_or_default()))
}

impl BuildPage {
    pub(super) fn open_large(&mut self, screen: String, cx: &mut Context<Self>) {
        self.large.leave();
        self.large.screen = Some(screen);
        cx.notify();
    }

    pub(super) fn close_large(&mut self, cx: &mut Context<Self>) {
        if matches!(self.shown(), Some(Shown::Plan(_))) {
            return self.back_in_plan(cx);
        }
        self.large.leave();
        cx.notify();
    }

    // Takes the keys when a picture opens and gives them back when it is gone, however that went.
    pub(super) fn follow_keys(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.enlarged() == self.large.keys.is_some() {
            return;
        }
        if let Some(keys) = self.large.keys.take() {
            let before = keys.before.filter(|_| keys.own.contains_focused(window, cx));
            if let Some(before) = before {
                cx.defer_in(window, move |_, window, cx| before.focus(window, cx));
            }
            return;
        }
        let own = cx.focus_handle();
        let before = window.focused(cx);
        self.large.keys = Some(Keys {
            own: own.clone(),
            before,
        });
        cx.defer_in(window, move |_, window, cx| own.focus(window, cx));
    }

    // Another drawing came: a click in the one before gave the web view the keys. A field you type in keeps them.
    fn keep_keys(&self, window: &mut Window, cx: &mut Context<Self>) {
        let typing = window.context_stack().iter().any(|k| k.contains("Input"));
        if let Some(keys) = self.large.keys.as_ref().filter(|_| !typing)
            && keys.own.contains_focused(window, cx)
        {
            keys.own.focus(window, cx);
        }
    }

    // The page as what hears the keys of a large picture.
    pub(super) fn with_keys(&self, page: Div, cx: &Context<Self>) -> Div {
        let Some(keys) = &self.large.keys else { return page };
        page.track_focus(&keys.own).on_key_down(cx.listener(Self::large_key))
    }

    fn large_key(&mut self, e: &KeyDownEvent, _: &mut Window, cx: &mut Context<Self>) {
        if e.keystroke.modifiers.modified() {
            return;
        }
        let to = match e.keystroke.key.as_str() {
            "escape" if !e.is_held => {
                cx.stop_propagation();
                return self.close_large(cx);
            }
            "right" => Turned::Next,
            "left" => Turned::Back,
            _ => return,
        };
        cx.stop_propagation();
        match self.large.preview.clone().filter(|_| self.large.shows) {
            Some(preview) => preview.read(cx).turn(to, cx),
            None => self.turn_large(to, cx),
        }
    }

    // To the picture after the open one or before it, none past the ends.
    fn turn_large(&mut self, to: Turned, cx: &mut Context<Self>) {
        let (all, open) = match self.shown() {
            Some(Shown::Plan(plan)) => self.plan_choices(plan),
            Some(Shown::Build(view)) => match self.large_in(view) {
                Some(open) => (Self::built_choices(view, open, cx), open.id.clone()),
                None => return,
            },
            None => return,
        };
        let Some(at) = all.iter().position(|s| s.id == open) else {
            return;
        };
        let next = match to {
            Turned::Next => at.checked_add(1),
            Turned::Back => at.checked_sub(1),
        };
        let Some(id) = next.and_then(|n| all.get(n)).map(|s| s.id.clone()) else {
            return;
        };
        if matches!(self.shown(), Some(Shown::Plan(_))) {
            self.swap_picture(id, cx);
        } else {
            self.open_large(id, cx);
        }
    }

    // The open screen of the build.
    pub(super) fn large_in<'a>(&self, view: &'a BuildView) -> Option<&'a BuildScreen> {
        let id = self.large.screen.as_ref()?;
        view.screens.iter().find(|s| s.id == *id)
    }

    fn large_built(&self, view: &BuildView, cx: &App) -> Option<Shot> {
        let (mut shot, states) = built(view, self.large_in(view)?, Theme::of(cx).dark)?;
        let chosen = self.large.state.as_ref().filter(|s| states.contains(s));
        if let Some(state) = chosen.or(states.first()) {
            shot.state.clone_from(state);
        }
        Some(shot)
    }

    // The large picture on show, where it is a drawing.
    fn live(&self, cx: &App) -> Option<Shot> {
        let shot = match self.shown()? {
            Shown::Plan(plan) => self.plan_large(plan),
            Shown::Build(view) => self.large_built(view, cx),
        };
        shot.filter(|s| is_page(&s.file))
    }

    // From the window: the page shows, and nothing lies over it.
    pub fn set_clear(&mut self, clear: bool, cx: &mut Context<Self>) {
        self.large.clear = clear;
        if !clear {
            self.hide_live(cx);
        }
        cx.notify();
    }

    // Also where the page does not draw again, such as when the conversation takes its place.
    pub(super) fn hide_live(&mut self, cx: &mut Context<Self>) {
        if std::mem::take(&mut self.large.shows)
            && let Some(preview) = &self.large.preview
        {
            preview.update(cx, |p, cx| p.hide(cx));
        }
    }

    fn live_now(&self, cx: &App) -> Option<Held> {
        if !self.large.clear || self.large.covered {
            return None;
        }
        let dark = Theme::of(cx).dark;
        self.live(cx).map(|shot| Held { shot, dark })
    }

    // Brings the web view in line with the page after this draw.
    pub(super) fn follow_live(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        // A menu takes the keys while it is open.
        let menu = window.context_stack().iter().any(|k| k.contains("PopupMenu"));
        self.large.covered = menu || self.stops || self.agent_state.over.is_some();
        let now = self.live_now(cx);
        let stale = match &now {
            Some(_) => !self.large.shows || now != self.large.held,
            None => self.large.shows,
        };
        if stale {
            cx.defer_in(window, |p, window, cx| p.sync_live(window, cx));
        }
    }

    fn sync_live(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(now) = self.live_now(cx) else {
            return self.hide_live(cx);
        };
        let from = source(&now.shot);
        let html = match &self.large.html {
            Some((of, got)) if *of == from => got.clone().ok(),
            _ => {
                self.hide_live(cx);
                return self.read_drawing(from, cx);
            }
        };
        let Some(html) = html else {
            return self.hide_live(cx);
        };
        let preview = match &self.large.preview {
            Some(preview) => preview.clone(),
            None => {
                let preview = cx.new(Preview::with_zoom);
                cx.subscribe(&preview, |p: &mut Self, _, _: &Closing, cx| p.close_large(cx))
                    .detach();
                cx.subscribe(&preview, |p: &mut Self, _, to: &Turned, cx| p.turn_large(*to, cx))
                    .detach();
                self.large.preview = Some(preview.clone());
                preview
            }
        };
        let same = self.large.held.as_ref() == Some(&now);
        let loaded = preview.update(cx, |p, cx| {
            if same {
                p.show(cx);
                return Ok(());
            }
            p.device = if now.shot.phone { "phone" } else { "desktop" };
            let doc = Doc {
                html: &html,
                theme: if now.dark { "dark" } else { "light" },
                state: Some(&now.shot.state),
            };
            p.load(&doc, window, cx)
        });
        if let Err(e) = loaded {
            log::warn!("drawing: {e}");
            self.large.html = Some((from, Err("This Mac cannot show the drawing".into())));
        } else {
            self.large.held = Some(now);
            self.large.shows = true;
            if !same {
                self.keep_keys(window, cx);
            }
        }
        cx.notify();
    }

    fn read_drawing(&mut self, from: Source, cx: &mut Context<Self>) {
        if self.large.reading.as_ref().is_some_and(|(of, _)| *of == from) {
            return;
        }
        let (chat, (of, file, _)) = (self.key.chat.clone(), from.clone());
        let key = from.clone();
        let read = self.read(
            cx,
            move |api| match &of {
                Of::Plan(slug) => api.plan_file(&chat, slug, &file),
                Of::Build(run) => api.run_file(&chat, run, &file),
            },
            move |p, got, cx| {
                p.large.reading = None;
                let html = got.map(|b| String::from_utf8_lossy(&b).into_owned());
                p.large.html = Some((key, html.map_err(|e| format!("Drawing not loaded: {e}"))));
                cx.notify();
            },
        );
        self.large.reading = Some((from, read));
    }

    // The drawing in the place of the page, None while no drawing is large. `asks` and why the server did not take what
    // you did stand around it, since nothing can be drawn over it.
    pub(super) fn live_body(&self, asks: Vec<Div>, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let shot = self.live(cx)?;
        let from = source(&shot);
        let failed = match &self.large.html {
            Some((of, Err(why))) if *of == from => Some(why.clone()),
            _ => None,
        };
        let stage = match failed {
            Some(why) => {
                let retry = kit::button("build-large-retry", "Retry", c).on_click(cx.listener(|p, _, _, cx| {
                    p.large.html = None;
                    cx.notify();
                }));
                kit::failed(why, Some(retry), c)
            }
            // A share of a height that is itself a share comes out as nothing.
            None => div().absolute().inset_0().children(self.large.preview.clone()),
        };
        let under = match self.shown() {
            Some(Shown::Plan(plan)) => self.picture_foot(plan, c, cx),
            _ => None,
        };
        let refused = self.refused.clone().map(|why| kit::error_line(why, c).px_0());
        let body = div()
            .flex()
            .flex_col()
            .flex_1()
            .min_h_0()
            .p(tokens::SPACE_16)
            .gap(tokens::SPACE_12)
            .children(asks)
            .child(
                div()
                    .debug_selector(|| "build-large".into())
                    .relative()
                    .flex_1()
                    .min_h_0()
                    .child(stage),
            )
            .children(refused)
            .children(under);
        Some(body)
    }

    pub(super) fn is_live(&self, cx: &App) -> bool {
        self.live(cx).is_some()
    }

    // An image as large as the page has room for.
    pub(super) fn still(&self, shot: &Shot, c: &Colors, cx: &App) -> Div {
        let room = self.body_width();
        let (wide, shape) = if shot.phone {
            (room.min(PHONE_MOST), PHONE_SHAPE)
        } else {
            (room, DESKTOP_SHAPE)
        };
        let frame = div().w(px(wide)).h(px((wide / shape).floor())).mx_auto();
        frame.child(self.picture(shot, c, cx))
    }

    // The open screen of the build where it is an image, such as a built one.
    pub(super) fn built_large(&self, view: &BuildView, c: &Colors, cx: &App) -> Option<Div> {
        Some(self.still(&self.large_built(view, cx)?, c, cx))
    }

    // The screens of the feature that have a picture, those of the Mac first.
    fn built_choices(view: &BuildView, open: &BuildScreen, cx: &App) -> Vec<Choice> {
        let dark = Theme::of(cx).dark;
        let own = view.screens.iter().filter(|s| s.part == open.part);
        let mut all: Vec<_> = own
            .filter_map(|s| {
                let (shot, _) = built(view, s, dark)?;
                let (id, name) = (s.id.clone(), s.name.clone());
                Some(Choice {
                    id,
                    name,
                    phone: shot.phone,
                })
            })
            .collect();
        all.sort_by_key(|s| s.phone);
        all
    }

    // Beside the way back: the screens of the feature that have a picture, and the states of the open one.
    pub(super) fn built_menus(
        &self,
        view: &BuildView,
        open: &BuildScreen,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Vec<AnyElement> {
        let dark = Theme::of(cx).dark;
        let all = Self::built_choices(view, open, cx);
        let states = built(view, open, dark).map(|(_, states)| states).unwrap_or_default();
        let on = self.large_built(view, cx).map(|s| s.state);
        let set: Pick = |p, state, cx| {
            p.large.state = Some(state);
            cx.notify();
        };
        Self::large_menus((all, &open.id), (states, on.as_deref()), (Self::open_large, set), c, cx)
    }

    // The choice of screen and of state in the header, each where there is more than one.
    pub(super) fn large_menus(
        (all, open): (Vec<Choice>, &str),
        (states, on): (&[String], Option<&str>),
        (pick, set): (Pick, Pick),
        c: &Colors,
        cx: &Context<Self>,
    ) -> Vec<AnyElement> {
        let entry = |label: String, chosen: bool, to: String, act: Pick| {
            let me = cx.weak_entity();
            Entry::toggle(label, chosen, move |_, cx| {
                let _ = me.update(cx, |p, cx| act(p, to.clone(), cx));
            })
        };
        let screens = (all.len() > 1).then(|| {
            let rows = all.into_iter().map(|s| {
                let icon = if s.phone { "device-mobile" } else { "vm" };
                let chosen = s.id == open;
                entry(s.name, chosen, s.id, pick).mark(icon, c.fg_muted)
            });
            menu::narrow("build-picture-screen", rows.collect(), c.fg_muted).into_any_element()
        });
        let states = (states.len() > 1).then(|| {
            let rows = states
                .iter()
                .map(|s| entry(capital(s), on == Some(s.as_str()), s.clone(), set));
            menu::narrow("build-picture-state", rows.collect(), c.fg_muted).into_any_element()
        });
        screens.into_iter().chain(states).collect()
    }

    // For the test bridge: the open screen of the build, and what the web view shows.
    pub(super) fn large_state(&self, cx: &App) -> serde_json::Value {
        let page = self.large.preview.as_ref().filter(|_| self.large.shows);
        serde_json::json!([self.large.screen, page.and_then(|p| p.read(cx).probe(cx))])
    }
}
