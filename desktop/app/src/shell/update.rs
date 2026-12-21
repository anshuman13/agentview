// The desktop app's update row: asks this Mac's server (`GET /api/update`) every 30 s whatever Mac the window shows,
// and a click on "Desktop update ready" starts the build (`POST /api/update?app=1`).
use std::time::Duration;

use gpui_kit::*;
use serde_json::Value;

use crate::net::{Api, local};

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
    _poll: Task<()>,
}

impl AppUpdate {
    pub fn new(cx: &mut Context<Self>) -> Self {
        let api = Api::new(local());
        let poll = cx.spawn(async move |this, cx| {
            loop {
                let Ok(api) = this.read_with(cx, |u, _| u.api.clone()) else {
                    return;
                };
                if let Ok(v) = cx.background_spawn(async move { api.app_update() }).await {
                    let _ = this.update(cx, |u, cx| u.take(&v, cx));
                }
                cx.background_executor().timer(Duration::from_secs(30)).await;
            }
        });
        Self {
            api,
            state: String::new(),
            built: String::new(),
            _poll: poll,
        }
    }

    fn take(&mut self, v: &Value, cx: &mut Context<Self>) {
        if let Some(s) = v["app"].as_str() {
            self.state = s.to_string();
        }
        self.built = v["built"].as_str().unwrap_or_default().to_string();
        cx.notify();
    }

    pub fn item(&self) -> Option<Item> {
        item(&self.state, &self.built, RUNNING)
    }

    pub fn build(&mut self, cx: &mut Context<Self>) {
        self.state = "building".into();
        cx.notify();
        let api = self.api.clone();
        cx.spawn(async move |this, cx| {
            if let Ok(v) = cx.background_spawn(async move { api.app_build() }).await {
                let _ = this.update(cx, |u, cx| u.take(&v, cx));
            }
        })
        .detach();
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
