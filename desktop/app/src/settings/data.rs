// The settings routes' replies: `/api/settings`, `/api/connect`, `/api/openrouter/native` and `/api/setup/accounts`.
use serde::Deserialize;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ProviderOption {
    pub id: String,
    pub label: String,
    pub enabled: bool,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PublicSettings {
    pub providers: Vec<ProviderOption>,
    pub default_provider: Option<String>,
    pub mac_label: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Mac {
    pub name: String,
    pub url: String,
    pub running: u32,
    #[serde(rename = "self")]
    pub here: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct Connect {
    pub hostname: String,
    pub running: u32,
    pub macs: Vec<Mac>,
    pub netbird: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct RouterChoice {
    pub id: String,
    pub billing: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct RouterModel {
    pub id: String,
    pub billing: String,
    pub context: Option<u64>,
    pub tools: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct RouterCatalog {
    pub stale: bool,
    pub models: Vec<RouterModel>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RouterView {
    pub has_key: bool,
    pub favorites: Vec<String>,
    pub selection: Option<RouterChoice>,
    pub catalog: RouterCatalog,
}

// `ClaudeAccounts` in shared/workspace/setup.ts. No Debug: it holds emails, which never go to a log.
#[derive(Clone, Default, Deserialize)]
#[serde(default)]
pub struct ClaudeAccounts {
    pub mac: String,
    pub accounts: Vec<ClaudeAccount>,
}

#[derive(Clone, Default, Deserialize)]
#[serde(default)]
pub struct ClaudeAccount {
    // The login id for `POST /api/signin`.
    pub id: String,
    pub slot: String,
    pub state: String,
    pub email: Option<String>,
    pub org: Option<String>,
    pub same: Option<String>,
}
