// The setup rows and the provider sign-ins the server runs (`shared/workspace/setup.ts`).
use std::time::Duration;

use serde_json::{Value, json};

use super::Api;
use crate::hub::setup::rules::{SetupRow, SignIn};
use crate::settings::data::ClaudeAccounts;

const WAIT: Duration = Duration::from_secs(30);
// The server waits up to 45 s for the CLI to take a code, and a scan can take as long.
const SLOW: Duration = Duration::from_secs(60);

impl Api {
    pub fn setup(&self) -> Result<Vec<SetupRow>, String> {
        let v = self.json_call("GET", "/api/setup", &[], &Value::Null, WAIT)?;
        serde_json::from_value(v).map_err(|e| e.to_string())
    }

    pub fn claude_accounts(&self) -> Result<ClaudeAccounts, String> {
        let v = self.json_call("GET", "/api/setup/accounts", &[], &Value::Null, WAIT)?;
        serde_json::from_value(v).map_err(|e| e.to_string())
    }

    // A row's own path, posted without a body.
    pub fn setup_post(&self, path: &str) -> Result<(), String> {
        self.json_call("POST", path, &[], &Value::Null, SLOW).map(drop)
    }

    pub fn sign_in(&self, id: &str) -> Result<SignIn, String> {
        self.sign_in_call("POST", "/api/signin", &[], &json!({ "id": id }))
    }

    pub fn sign_in_code(&self, id: &str, code: &str) -> Result<SignIn, String> {
        self.sign_in_call("POST", "/api/signin/code", &[], &json!({ "id": id, "code": code }))
    }

    pub fn sign_in_state(&self, id: &str) -> Result<SignIn, String> {
        self.sign_in_call("GET", "/api/signin", &[("id", id)], &Value::Null)
    }

    pub fn cancel_sign_in(&self, id: &str) -> Result<(), String> {
        self.json_call("DELETE", "/api/signin", &[("id", id)], &Value::Null, WAIT)
            .map(drop)
    }

    fn sign_in_call(&self, method: &str, path: &str, q: &[(&str, &str)], body: &Value) -> Result<SignIn, String> {
        serde_json::from_value(self.json_call(method, path, q, body, SLOW)?).map_err(|e| e.to_string())
    }
}
