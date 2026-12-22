// The Settings page: Appearance and Editor saved on this Mac (`prefs.rs`), Models and the Mac name on the server,
// and Macs, which picks the server this window talks to and restarts the app on it.
pub mod data;
pub mod prefs;
pub mod rules;
#[cfg(test)]
mod tests;
mod view;

use std::path::PathBuf;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::*;
use serde_json::{Value, json};

use crate::hub::home::Go;
use crate::net::Api;
use crate::theme::Theme;
use data::{Connect, Mac, PublicSettings, RouterView};
use prefs::Prefs;

pub const GROUPS: [&str; 6] = ["Appearance", "Editor", "Models", "Macs", "Tools", "About"];

pub struct Settings {
    api: Api,
    dir: PathBuf,
    pub focus: FocusHandle,
    pub group: &'static str,
    pub public: Option<PublicSettings>,
    pub connect: Option<Connect>,
    pub router: Option<RouterView>,
    pub router_open: bool,
    pub busy: bool,
    pub note: Option<String>,
    // The note says what was saved, not what went wrong.
    pub note_ok: bool,
    // Why the server's settings, or the list of Macs, could not be read.
    unread: Option<String>,
    unlisted: Option<String>,
    pub mac_label: Entity<InputState>,
    pub key: Entity<InputState>,
    pub model: Entity<InputState>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<Go> for Settings {}

fn not_saved(e: String) -> String {
    format!("Not saved: {e}")
}

impl Settings {
    pub fn new(api: Api, dir: PathBuf, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let mac_label = cx.new(|cx| InputState::new(window, cx).placeholder("Hostname"));
        let key = cx.new(|cx| InputState::new(window, cx).masked(true).placeholder("OpenRouter key"));
        let model = cx.new(|cx| InputState::new(window, cx).placeholder("Search or enter a model ID"));
        let subs = vec![
            cx.subscribe(&mac_label, |s, _, ev: &InputEvent, cx| {
                if matches!(ev, InputEvent::Blur | InputEvent::PressEnter { .. }) {
                    s.save_label(cx);
                }
            }),
            cx.subscribe_in(&key, window, |s, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::Change => cx.notify(),
                InputEvent::PressEnter { .. } => s.save_key(false, window, cx),
                _ => {}
            }),
            cx.subscribe(&model, |_, _, ev: &InputEvent, cx| {
                if matches!(ev, InputEvent::Change) {
                    cx.notify();
                }
            }),
        ];
        Self {
            api,
            dir,
            focus: cx.focus_handle(),
            group: GROUPS[0],
            public: None,
            connect: None,
            router: None,
            router_open: false,
            busy: false,
            note: None,
            unread: None,
            unlisted: None,
            note_ok: false,
            mac_label,
            key,
            model,
            _subs: subs,
        }
    }

    // Runs `call` off the main thread and hands its result to `done`; a failure becomes the note. Either ends busy.
    fn fetch<T: Send + 'static>(
        &mut self,
        call: impl FnOnce(Api) -> Result<T, String> + Send + 'static,
        done: impl FnOnce(&mut Self, T, &mut Window, &mut Context<Self>) + 'static,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let api = self.api.clone();
        let handle = window.window_handle();
        cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move { call(api) }).await;
            let _ = handle.update(cx, |_, window, cx| {
                let _ = this.update(cx, |s, cx| {
                    s.busy = false;
                    match got {
                        Ok(v) => done(s, v, window, cx),
                        Err(e) => s.failed(e),
                    }
                    cx.notify();
                });
            });
        })
        .detach();
    }

    fn failed(&mut self, e: String) {
        self.note = Some(e);
        self.note_ok = false;
    }

    pub fn load(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.fetch(
            |api| Ok(api.settings()),
            |s, got, window, cx| match got {
                Ok(v) => {
                    s.unread = None;
                    s.got_public(v, window, cx);
                }
                Err(e) => s.unread = Some(e),
            },
            window,
            cx,
        );
        self.load_macs(window, cx);
    }

    fn load_macs(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.fetch(
            |api| Ok(api.connect()),
            |s, got, _, _| match got {
                Ok(v) => {
                    s.connect = Some(v);
                    s.unlisted = None;
                }
                Err(e) => s.unlisted = Some(e),
            },
            window,
            cx,
        );
    }

    // What could not be read of what the open group shows.
    pub fn unread(&self) -> Option<&String> {
        match self.group {
            "Models" | "About" => self.unread.as_ref(),
            "Macs" => self.unlisted.as_ref(),
            _ => None,
        }
    }

    fn got_public(&mut self, v: PublicSettings, window: &mut Window, cx: &mut Context<Self>) {
        // A name typed and not saved yet stays.
        let held = self.public.as_ref().map(|p| p.mac_label.clone().unwrap_or_default());
        let typed = self.mac_label.read(cx).value().trim().to_string();
        if typed == held.unwrap_or_default() {
            let label = v.mac_label.clone().unwrap_or_default();
            self.mac_label.update(cx, |i, cx| i.set_value(label, window, cx));
        }
        self.public = Some(v);
    }

    pub fn open(&mut self, group: &'static str, window: &mut Window, cx: &mut Context<Self>) {
        self.group = group;
        self.note = None;
        if group == "Macs" {
            self.load_macs(window, cx);
        }
        cx.notify();
    }

    pub fn set_prefs(&mut self, edit: impl FnOnce(&mut Prefs), window: &mut Window, cx: &mut Context<Self>) {
        let mut p = Prefs::of(cx).clone();
        edit(&mut p);
        p.save(&self.dir);
        prefs::apply(p, cx);
        if Theme::follow(window.appearance(), cx) {
            Theme::sync_components(window, cx);
        }
        window.refresh();
        cx.notify();
    }

    fn save_label(&mut self, cx: &mut Context<Self>) {
        let Some(saved) = self.public.as_ref().map(|p| p.mac_label.clone().unwrap_or_default()) else {
            return;
        };
        let label = self.mac_label.read(cx).value().trim().to_string();
        if label == saved {
            return;
        }
        let api = self.api.clone();
        cx.spawn(async move |this, cx| {
            let body = json!({ "macLabel": label });
            let got = cx.background_spawn(async move { api.save_setting(body) }).await;
            let _ = this.update(cx, |s, cx| {
                match got {
                    Ok(v) => {
                        s.public = Some(v);
                        s.note = Some("Mac name saved".into());
                        s.note_ok = true;
                    }
                    Err(e) => s.failed(not_saved(e)),
                }
                cx.notify();
            });
        })
        .detach();
    }

    pub fn pick_provider(&mut self, id: String, window: &mut Window, cx: &mut Context<Self>) {
        self.note = None;
        self.fetch(
            move |api| api.save_setting(json!({ "defaultProvider": id })).map_err(not_saved),
            |s, v, _, _| s.public = Some(v),
            window,
            cx,
        );
    }

    pub fn toggle_router(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.router_open = !self.router_open;
        if self.router_open && self.router.is_none() {
            self.router_load(None, false, window, cx);
        }
        cx.notify();
    }

    // Saves `patch` when given, then reads the OpenRouter settings again (`refresh` asks OpenRouter for the catalog).
    pub fn router_load(&mut self, patch: Option<Value>, refresh: bool, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        self.busy = true;
        self.note = None;
        let first = self.router.is_none();
        let key = patch.as_ref().and_then(|p| p["key"].as_str().map(str::to_owned));
        self.fetch(
            move |api| {
                if let Some(p) = patch {
                    api.save_router(p).map_err(not_saved)?;
                }
                api.router(refresh)
                    .map_err(|e| format!("Could not load the OpenRouter settings: {e}"))
            },
            move |s, v, window, cx| {
                if first && let Some(sel) = &v.selection {
                    let id = sel.id.clone();
                    s.model.update(cx, |i, cx| i.set_value(id, window, cx));
                }
                // The typed key leaves its field once the server has it.
                if key.is_some_and(|k| s.key.read(cx).value().trim() == k) {
                    s.key.update(cx, |i, cx| i.set_value("", window, cx));
                }
                s.router = Some(v);
            },
            window,
            cx,
        );
    }

    pub fn model_id(&self, cx: &App) -> String {
        self.model.read(cx).value().trim().to_string()
    }

    pub fn save_key(&mut self, remove: bool, window: &mut Window, cx: &mut Context<Self>) {
        let key = self.key.read(cx).value().trim().to_string();
        // While another save runs this one would be dropped, and the typed key with it.
        if self.busy || (!remove && key.is_empty()) {
            return;
        }
        let patch = if remove {
            json!({ "key": null })
        } else {
            json!({ "key": key })
        };
        self.router_load(Some(patch), false, window, cx);
    }

    // Saves the Mac and opens the app again on it; every view holds the old address.
    pub fn use_mac(&mut self, mac: &Mac, window: &mut Window, cx: &mut Context<Self>) {
        let url = rules::saved_mac(mac);
        if url == Prefs::of(cx).mac {
            return;
        }
        self.set_prefs(|p| p.mac = url, window, cx);
        cx.restart();
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let p = Prefs::of(cx);
        json!({
            "group": self.group,
            "prefs": serde_json::to_value(p).unwrap_or_default(),
            "server": self.api.base(),
            "providers": self.public.as_ref().map(|s| s.providers.iter().map(|p| &p.id).collect::<Vec<_>>()),
            "defaultProvider": self.public.as_ref().and_then(|s| s.default_provider.clone()),
            "macLabel": self.public.as_ref().and_then(|s| s.mac_label.clone()),
            "macs": self.connect.as_ref().map(|c| rules::mac_rows(self.api.base(), &c.macs).into_iter().map(|m| m.name).collect::<Vec<_>>()),
            "router": self.router.as_ref().map(|r| json!({ "hasKey": r.has_key, "selection": r.selection.as_ref().map(|s| &s.id) })),
            "routerOpen": self.router_open,
            "note": self.note,
            "unread": self.unread(),
            "typed": { "macName": self.mac_label.read(cx).value().to_string(), "key": !self.key.read(cx).value().is_empty() },
        })
    }
}
