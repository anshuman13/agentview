// The server's ops routes: usage, MCP servers and connectors, pull requests and deploys. Routes read the chat's
// folder, so they carry `chat`.
use std::time::Duration;

use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use super::Api;
use crate::ops::data::{
    ConnectorGroup, DeployJob, DeployStatus, DeployVersion, McpRow, PrCheck, PullChat, PullDetail, PullRequest,
    UsageReport,
};

const WAIT: Duration = Duration::from_secs(30);
// A probe starts every configured server and gh can be slow; both stay under two minutes.
const SLOW: Duration = Duration::from_secs(90);
// Making a folder for a branch installs what the project needs.
const FOLDER: Duration = Duration::from_secs(300);

fn parse<T: DeserializeOwned>(v: Value) -> Result<T, String> {
    serde_json::from_value(v).map_err(|e| e.to_string())
}

impl Api {
    // GET /api/update: `{app, built}`, the desktop app's build state on this Mac.
    pub fn app_update(&self) -> Result<Value, String> {
        self.json_call("GET", "/api/update", &[], &Value::Null, Duration::from_secs(10))
    }

    pub fn app_build(&self) -> Result<Value, String> {
        self.json_call(
            "POST",
            "/api/update",
            &[("app", "1")],
            &Value::Null,
            Duration::from_secs(10),
        )
    }

    pub fn usage(&self) -> Result<UsageReport, String> {
        parse(self.json_call("GET", "/api/usage", &[("days", "30")], &Value::Null, SLOW)?)
    }

    pub fn account_labels(&self) -> Result<Value, String> {
        let v = self.json_call("GET", "/api/settings", &[], &Value::Null, WAIT)?;
        Ok(v["accountLabels"].clone())
    }

    // GET /api/mcp/probe: the configured servers, or `{error}` when the probe failed.
    pub fn mcp_probe(&self, chat: &str, refresh: bool) -> Result<Vec<McpRow>, String> {
        let q = [("chat", chat), ("refresh", if refresh { "1" } else { "" })];
        let v = self.json_call("GET", "/api/mcp/probe", &q, &Value::Null, SLOW)?;
        match v["error"].as_str() {
            Some(e) => Err(e.to_string()),
            None => parse(v),
        }
    }

    pub fn mcp_connectors(&self, chat: &str, refresh: bool) -> Result<Vec<ConnectorGroup>, String> {
        let q = [("chat", chat), ("refresh", if refresh { "1" } else { "" })];
        parse(self.json_call("GET", "/api/mcp/connectors", &q, &Value::Null, SLOW)?)
    }

    pub fn mcp_groups(&self) -> Result<Value, String> {
        self.json_call("GET", "/api/mcp/groups", &[], &Value::Null, WAIT)
    }

    pub fn mcp_group_save(&self, chat: &str, service: &str, group: &str) -> Result<Value, String> {
        let body = json!({ "service": service, "group": group });
        self.json_call("POST", "/api/mcp/groups", &[("chat", chat)], &body, WAIT)
    }

    // POST /api/mcp/login: whether there is an OAuth page. Mekk's server opens it itself, in Chrome on its own Mac,
    // where the login's callback listens.
    pub fn mcp_login(&self, chat: &str, name: &str) -> Result<bool, String> {
        let v = self.json_call(
            "POST",
            "/api/mcp/login",
            &[("chat", chat), ("name", name)],
            &Value::Null,
            SLOW,
        )?;
        Ok(v["authUrl"].is_string())
    }

    pub fn gh_prs(&self, chat: &str, fresh: bool) -> Result<Vec<PullRequest>, String> {
        let q = [("chat", chat), ("fresh", if fresh { "1" } else { "" })];
        parse(self.json_call("GET", "/api/gh/prs", &q, &Value::Null, SLOW)?)
    }

    pub fn gh_pr(&self, chat: &str, number: u64) -> Result<PullDetail, String> {
        let path = format!("/api/gh/pr/{number}");
        parse(self.json_call("GET", &path, &[("chat", chat)], &Value::Null, SLOW)?)
    }

    // POST /api/gh/pr/:n/fix reads the check's failed log, and makes a folder for the branch when it is in none.
    pub fn gh_fix(&self, chat: &str, number: u64, check: &PrCheck) -> Result<PullChat, String> {
        let path = format!("/api/gh/pr/{number}/fix");
        let body = json!({ "name": check.name, "url": check.url });
        parse(self.json_call("POST", &path, &[("chat", chat)], &body, FOLDER)?)
    }

    // POST /api/gh/pr/:n/open puts the branch in a new folder of its own.
    pub fn gh_open(&self, chat: &str, number: u64) -> Result<PullChat, String> {
        let path = format!("/api/gh/pr/{number}/open");
        parse(self.json_call("POST", &path, &[("chat", chat)], &Value::Null, FOLDER)?)
    }

    // GET /api/deploy/status: the app's environments, or `{error}` (no deploy app, no access).
    pub fn deploy_status(&self, chat: &str, app: &str) -> Result<DeployStatus, String> {
        let v = self.json_call(
            "GET",
            "/api/deploy/status",
            &[("chat", chat), ("app", app)],
            &Value::Null,
            SLOW,
        )?;
        match v["error"].as_str() {
            Some(e) => Err(e.to_string()),
            None => parse(v),
        }
    }

    // What a deploy of `reference` (main when empty) would send, and what to ask first.
    pub fn deploy_version(&self, chat: &str, app: &str, env: &str, reference: &str) -> Result<DeployVersion, String> {
        let query = [("chat", chat), ("app", app), ("env", env), ("ref", reference)];
        parse(self.json_call("GET", "/api/deploy/version", &query, &Value::Null, SLOW)?)
    }

    pub fn deploy_run(&self, chat: &str, app: &str, env: &str, v: &DeployVersion) -> Result<DeployJob, String> {
        let body = json!({ "app": app, "env": env, "ref": v.reference, "sha": v.sha });
        parse(self.json_call("POST", "/api/deploy/run", &[("chat", chat)], &body, SLOW)?)
    }

    pub fn deploy_rollback(&self, chat: &str, app: &str, env: &str, sha: &str) -> Result<DeployJob, String> {
        let body = json!({ "app": app, "env": env, "sha": sha });
        parse(self.json_call("POST", "/api/deploy/rollback", &[("chat", chat)], &body, WAIT)?)
    }

    pub fn deploy_job(&self, chat: &str, id: &str) -> Result<DeployJob, String> {
        let path = format!("/api/deploy/job/{id}");
        parse(self.json_call("GET", &path, &[("chat", chat)], &Value::Null, WAIT)?)
    }
}
