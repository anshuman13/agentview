// The Settings page's routes: public settings, the Mac list and the OpenRouter model choice.
use std::time::Duration;

use serde::de::DeserializeOwned;
use serde_json::Value;

use super::Api;
use crate::settings::data::{Connect, PublicSettings, RouterView};

const WAIT: Duration = Duration::from_secs(30);
// A catalog refresh asks OpenRouter.
const SLOW: Duration = Duration::from_secs(60);

fn parse<T: DeserializeOwned>(v: Value) -> Result<T, String> {
    serde_json::from_value(v).map_err(|e| e.to_string())
}

impl Api {
    pub fn settings(&self) -> Result<PublicSettings, String> {
        parse(self.json_call("GET", "/api/settings", &[], &Value::Null, WAIT)?)
    }

    // POST /api/settings with one field, such as `defaultProvider` or `macLabel`.
    pub fn save_setting(&self, body: Value) -> Result<PublicSettings, String> {
        parse(self.json_call("POST", "/api/settings", &[], &body, WAIT)?)
    }

    pub fn connect(&self) -> Result<Connect, String> {
        parse(self.json_call("GET", "/api/connect", &[], &Value::Null, WAIT)?)
    }

    pub fn router(&self, refresh: bool) -> Result<RouterView, String> {
        let q = [("refresh", if refresh { "1" } else { "" })];
        parse(self.json_call("GET", "/api/openrouter/native", &q, &Value::Null, SLOW)?)
    }

    pub fn save_router(&self, patch: Value) -> Result<(), String> {
        self.json_call("POST", "/api/openrouter/native", &[], &patch, WAIT)
            .map(|_| ())
    }
}
