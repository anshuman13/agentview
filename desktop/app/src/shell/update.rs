// The desktop app's update row: asks this Mac's server (`GET /api/update`) whatever Mac the window shows, when the
// window comes into view, every 5 minutes, and every 30 s while a build runs. The server builds by itself; "Desktop
// update ready" stays after a build that failed, and a click tries again (`POST /api/update?app=1`). Once the new app is
// installed, this one restarts when the window has been out of front for 2 minutes, or on a click.
pub mod restart;

use std::time::Duration;

use gpui_kit::*;
use serde_json::Value;

use self::restart::Return;
use super::system;
use super::wake::{self, Every, Scope};
use crate::net::{Api, local};

const EVERY: Duration = Duration::from_secs(5 * 60);
const BUILDING_EVERY: Duration = Duration::from_secs(30);
// How long the window is out of front before the app may restart by itself.
const AWAY: Duration = Duration::from_secs(2 * 60);

// The commit this binary was built from; `desktop/install.sh` sets it.
const RUNNING: &str = match option_env!("AGENTVIEW_SHA") {
    Some(s) => s,
    None => "",
};

const RESTART: &str = "Restart to finish the update";

#[derive(Debug, PartialEq)]
pub struct Item {
    pub text: &'static str,
    pub click: bool,
}

// `built` is the commit the installed app was built from; they differ from `running` until the app restarts.
pub fn item(state: &str, built: &str, running: &str) -> Option<Item> {
    match state {
        "ready" => Some(Item {
            text: "Desktop update ready",
            click: true,
        }),
        "building" => Some(Item {
            text: "Building desktop app",
            click: false,
        }),
        "current" if !built.is_empty() && !running.is_empty() && !built.starts_with(running) => Some(Item {
            text: RESTART,
            click: true,
        }),
        _ => None,
    }
}

// Whether the app may restart by itself: a new one is installed, and this copy did not come from a restart for it.
fn due(state: &str, built: &str, running: &str, tried: &str) -> bool {
    built != tried && item(state, built, running).is_some_and(|i| i.text == RESTART)
}

// Asks the shell to restart the app; quiet when nobody clicked.
pub struct Restart {
    pub quiet: bool,
}

impl EventEmitter<Restart> for AppUpdate {}

pub struct AppUpdate {
    api: Api,
    state: String,
    pub built: String,
    // The build this copy was restarted for.
    tried: String,
    poll: Entity<Every>,
    // Runs while the window is out of front.
    away: Option<Task<()>>,
    _sight: Subscription,
}

impl AppUpdate {
    pub fn new(cx: &mut Context<Self>) -> Self {
        let api = Api::new(local());
        let poll = wake::every(EVERY, Scope::Window, cx, |u, cx| u.ask(cx, |api| api.app_update()));
        let mut update = Self {
            api,
            state: String::new(),
            built: String::new(),
            tried: cx.try_global::<Return>().map(|r| r.built.clone()).unwrap_or_default(),
            poll,
            away: None,
            _sight: wake::on_sight(cx, Self::watch),
        };
        update.watch(cx);
        update
    }

    // While the window is out of front, asks after 2 minutes and then every 5, and restarts for a new build.
    fn watch(&mut self, cx: &mut Context<Self>) {
        if wake::in_front(cx) || RUNNING.is_empty() || system::desk().is_some() {
            self.away = None;
            return;
        }
        if self.away.is_some() {
            return;
        }
        self.away = Some(cx.spawn(async move |this, cx| {
            let mut wait = AWAY;
            loop {
                wake::tick(wait, cx).await;
                wait = EVERY;
                let Ok(api) = this.read_with(cx, |u, _| u.api.clone()) else {
                    return;
                };
                let Ok(v) = cx.background_spawn(async move { api.app_update() }).await else {
                    continue;
                };
                let _ = this.update(cx, |u, cx| {
                    u.take(&v, cx);
                    if due(&u.state, &u.built, RUNNING, &u.tried) {
                        cx.emit(Restart { quiet: true });
                    }
                });
            }
        }));
    }

    fn ask(&self, cx: &mut Context<Self>, call: impl FnOnce(Api) -> Result<Value, String> + Send + 'static) {
        let api = self.api.clone();
        cx.spawn(async move |this, cx| {
            if let Ok(v) = cx.background_spawn(async move { call(api) }).await {
                let _ = this.update(cx, |u, cx| u.take(&v, cx));
            }
        })
        .detach();
    }

    fn take(&mut self, v: &Value, cx: &mut Context<Self>) {
        let was = (self.state.clone(), self.built.clone());
        if let Some(s) = v["app"].as_str() {
            self.state = s.to_string();
        }
        self.built = v["built"].as_str().unwrap_or_default().to_string();
        let every = if self.state == "building" {
            BUILDING_EVERY
        } else {
            EVERY
        };
        self.poll.update(cx, |p, cx| p.set_period(every, cx));
        if was != (self.state.clone(), self.built.clone()) {
            cx.notify();
        }
    }

    pub fn item(&self) -> Option<Item> {
        item(&self.state, &self.built, RUNNING)
    }

    pub fn click(&mut self, cx: &mut Context<Self>) {
        if self.state == "ready" {
            self.build(cx);
        } else {
            cx.emit(Restart { quiet: false });
        }
    }

    fn build(&mut self, cx: &mut Context<Self>) {
        self.state = "building".into();
        self.poll.update(cx, |p, cx| p.set_period(BUILDING_EVERY, cx));
        cx.notify();
        self.ask(cx, |api| api.app_build());
    }

    pub fn state_json(&self) -> Value {
        serde_json::json!({ "state": self.state, "built": self.built, "running": RUNNING, "item": self.item().map(|i| i.text) })
    }
}

#[cfg(test)]
mod tests {
    use super::{due, item};

    #[test]
    fn shows_the_row_the_server_state_asks_for() {
        assert_eq!(item("ready", "", "abc").map(|i| i.click), Some(true));
        assert_eq!(item("building", "", "").map(|i| i.text), Some("Building desktop app"));
        assert_eq!(item("current", "abc1234", "abc1234"), None);
        assert_eq!(
            item("current", "def5678", "abc1234").map(|i| i.text),
            Some("Restart to finish the update")
        );
        assert_eq!(item("current", "def5678", ""), None);
        assert_eq!(item("none", "", "abc"), None);
    }

    #[test]
    fn restarts_by_itself_once_per_build() {
        assert!(due("current", "def5678", "abc1234", ""));
        assert!(due("current", "def5678", "abc1234", "abc1234"));
        assert!(!due("current", "def5678", "abc1234", "def5678"));
        assert!(!due("current", "abc1234", "abc1234", ""));
        assert!(!due("building", "def5678", "abc1234", ""));
        assert!(!due("ready", "def5678", "abc1234", ""));
    }
}
