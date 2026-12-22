// The desktop app's update row: asks this Mac's server (`GET /api/update`) whatever Mac the window shows, when the
// window comes into view, every 5 minutes, and every 30 s while a build runs; and a click on "Desktop update ready" starts the build (`POST /api/update?app=1`).
use std::time::Duration;

use gpui_kit::*;
use serde_json::Value;

use super::wake::{self, Every, Scope};
use crate::net::{Api, local};

const EVERY: Duration = Duration::from_secs(5 * 60);
const BUILDING_EVERY: Duration = Duration::from_secs(30);

// The commit this binary was built from; `desktop/install.sh` sets it.
const RUNNING: &str = match option_env!("AGENTVIEW_SHA") {
    Some(s) => s,
    None => "",
};

#[derive(Debug, PartialEq)]
pub struct Item {
    pub text: &'static str,
    pub click: bool,
}

// `built` is the commit the installed app was built from; they differ from `running` until the user reopens.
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
            text: "Reopen to finish the update",
            click: false,
        }),
        _ => None,
    }
}

pub struct AppUpdate {
    api: Api,
    state: String,
    built: String,
    poll: Entity<Every>,
}

impl AppUpdate {
    pub fn new(cx: &mut Context<Self>) -> Self {
        let api = Api::new(local());
        let poll = wake::every(EVERY, Scope::Window, cx, |u, cx| u.ask(cx, |api| api.app_update()));
        Self {
            api,
            state: String::new(),
            built: String::new(),
            poll,
        }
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

    pub fn build(&mut self, cx: &mut Context<Self>) {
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
    use super::item;

    #[test]
    fn shows_the_row_the_server_state_asks_for() {
        assert_eq!(item("ready", "", "abc").map(|i| i.click), Some(true));
        assert_eq!(item("building", "", "").map(|i| i.text), Some("Building desktop app"));
        assert_eq!(item("current", "abc1234", "abc1234"), None);
        assert_eq!(
            item("current", "def5678", "abc1234").map(|i| i.text),
            Some("Reopen to finish the update")
        );
        assert_eq!(item("current", "def5678", ""), None);
        assert_eq!(item("none", "", "abc"), None);
    }
}
