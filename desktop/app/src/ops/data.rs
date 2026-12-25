// Wire shapes of the ops routes: usage, MCP servers and connectors, pull requests and deploys.
use serde::Deserialize;
use serde_json::Value;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageWindow {
    pub pct: f64,
    pub resets_at: Option<i64>,
    #[serde(default)]
    pub name: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct UsageExtra {
    pub enabled: bool,
    pub limit: Option<f64>,
    pub used: Option<f64>,
    pub pct: Option<f64>,
    pub currency: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageLatest {
    pub five_hour: Option<UsageWindow>,
    pub week: Option<UsageWindow>,
    #[serde(default)]
    pub models: Vec<UsageWindow>,
    pub extra: Option<UsageExtra>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsagePoint {
    pub at: i64,
    pub five_hour: Option<f64>,
    pub week: Option<f64>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageDay {
    pub day: String,
    pub input: f64,
    pub output: f64,
    pub cache_write: f64,
    pub cache_read: f64,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct UsageAccount {
    pub account: String,
    pub name: String,
    pub latest: Option<UsageLatest>,
    #[serde(default)]
    pub series: Vec<UsagePoint>,
    #[serde(default)]
    pub days: Vec<UsageDay>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct UsageReport {
    #[serde(default)]
    pub accounts: Vec<UsageAccount>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpTool {
    pub name: String,
    pub description: Option<String>,
    #[serde(default)]
    pub read_only: bool,
    pub input_schema: Option<Value>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Connector {
    pub id: String,
    pub name: String,
    pub status: String,
    #[serde(default)]
    pub enabled: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct ConnectorGroup {
    pub label: String,
    pub account: Option<String>,
    #[serde(default)]
    pub connectors: Vec<Connector>,
}

// An MCP server row: McpServer with web's `live`, `account`, `connector` and `source` (mcpHelpers `Row`).
#[derive(Debug, Clone, Default, Deserialize)]
pub struct McpRow {
    pub name: String,
    pub status: String,
    pub scope: Option<String>,
    #[serde(rename = "type")]
    pub kind: Option<String>,
    pub command: Option<String>,
    pub error: Option<String>,
    pub tools: Option<Vec<McpTool>>,
    #[serde(default)]
    pub live: bool,
    pub account: Option<String>,
    pub connector: Option<Connector>,
    pub source: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CheckState {
    Success,
    Failure,
    Pending,
    None,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequest {
    pub number: u64,
    pub title: String,
    pub author: String,
    pub branch: String,
    pub draft: bool,
    pub review: String,
    pub checks: CheckState,
    pub updated_at: String,
    pub url: String,
    #[serde(default)]
    pub additions: u64,
    #[serde(default)]
    pub deletions: u64,
    #[serde(default)]
    pub mine: bool,
    #[serde(default)]
    pub review_requested: bool,
    pub repo: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PrCheck {
    pub name: String,
    pub state: CheckState,
    #[serde(default)]
    pub url: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PrReview {
    pub author: String,
    pub state: String,
    #[serde(default)]
    pub body: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PrFile {
    pub path: String,
    pub additions: u64,
    pub deletions: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PrCommit {
    pub oid: String,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PullDetail {
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub checks: Vec<PrCheck>,
    #[serde(default)]
    pub reviews: Vec<PrReview>,
    #[serde(default)]
    pub files: Vec<PrFile>,
    #[serde(default)]
    pub commits: Vec<PrCommit>,
    #[serde(default)]
    pub diff: String,
}

// The folder and prompt of a chat for a pull request.
#[derive(Debug, Clone, Deserialize)]
pub struct PullChat {
    pub cwd: String,
    pub text: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct DeployRecord {
    pub id: i64,
    pub sha: String,
    #[serde(default, rename = "ref")]
    pub reference: String,
    #[serde(default)]
    pub state: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub at: String,
    #[serde(default)]
    pub by: String,
    #[serde(default)]
    pub url: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeployEnv {
    pub name: String,
    pub label: String,
    // Customers use it, so only main goes there.
    #[serde(default)]
    pub production: bool,
    #[serde(default)]
    pub default_branch_only: bool,
    pub deployed: Option<DeployRecord>,
    pub latest: Option<DeployRecord>,
    pub rollback_to: Option<DeployRecord>,
    // When the later versions went out that were taken back, so they are not the one to put back.
    #[serde(default)]
    pub skipped: Vec<String>,
    // How many changes main has that are not out here, and the newest of them; none when GitHub cannot say.
    pub behind: Option<usize>,
    #[serde(default)]
    pub changes: Vec<DeployChange>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct DeployChange {
    pub title: String,
    #[serde(default)]
    pub at: String,
}

// What a deploy would send, and the question before it.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct DeployVersion {
    #[serde(rename = "ref")]
    pub reference: String,
    pub sha: String,
    pub question: String,
    pub detail: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct DeployHead {
    pub sha: String,
    pub branch: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeployStatus {
    #[serde(default)]
    pub apps: Vec<String>,
    pub app: String,
    pub repo: String,
    pub service_url: String,
    pub head: DeployHead,
    #[serde(default)]
    pub envs: Vec<DeployEnv>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct DeployJob {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub lines: Vec<String>,
    #[serde(default)]
    pub done: bool,
    #[serde(default)]
    pub ok: bool,
    #[serde(default)]
    pub url: String,
    pub error: Option<String>,
}
