// The MCP page's rules, run against
// shared/fixtures/mcp-groups.json, mcp-detail.json and toggle-connector.json.
use std::collections::BTreeMap;

use serde::Serialize;

use super::data::{ConnectorGroup, McpRow, McpTool};

pub const ACCOUNTS: [&str; 3] = ["main", "alt", "alt2"];
const MCP_BAD: [&str; 2] = ["failed", "needs-auth"];

// Account labels as /api/settings gives them; the protocol's defaults until it answers.
pub type Labels = BTreeMap<String, String>;

pub fn default_labels() -> Labels {
    [("main", "Account 1"), ("alt", "Account 2"), ("alt2", "Account 3")]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
}

fn label_of(labels: &Labels, account: &str) -> String {
    labels.get(account).cloned().unwrap_or_else(|| account.to_string())
}

fn status_of(s: &str) -> (&'static str, String) {
    let (status, reason) = match s {
        "connected" => ("done", "Connected"),
        "failed" => ("failed", "Failed"),
        "needs-auth" => ("waiting", "Needs login"),
        "pending" => ("waiting", "Connecting"),
        "disabled" => ("skipped", "Disabled"),
        "off" => ("skipped", "Off"),
        "probing" => ("waiting", "Checking"),
        other => return ("skipped", other.to_string()),
    };
    (status, reason.to_string())
}

pub fn state_of(r: &McpRow) -> (&'static str, String) {
    if r.status == "needs-auth" && !r.live && r.account.is_none() && r.connector.is_none() {
        ("skipped", "OAuth via Claude".into())
    } else {
        status_of(&r.status)
    }
}

pub fn scope_title(id: &str) -> String {
    match id {
        "user" => "Your servers".into(),
        "project" => "This repo".into(),
        "local" => "This folder".into(),
        "codex" => "Codex config".into(),
        "claudeai" => "Claude.ai connectors".into(),
        "plugin" => "Plugins".into(),
        _ => {
            let mut c = id.chars();
            c.next()
                .map(|f| f.to_uppercase().chain(c).collect())
                .unwrap_or_default()
        }
    }
}

fn slug(server: &str) -> String {
    server
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

// Add to chat: a line asking the agent to use the server or one of its tools.
pub fn use_text(server: &str, tool: Option<&str>) -> String {
    match tool {
        Some(t) => format!("Use the mcp__{}__{t} tool for this.", slug(server)),
        None => format!("Use the {server} MCP server for this."),
    }
}

pub fn toggle_connector(tools: &str, id: &str) -> String {
    let mut list: Vec<&str> = vec![];
    for t in tools.split(',').map(str::trim).filter(|t| !t.is_empty()) {
        if !list.contains(&t) {
            list.push(t);
        }
    }
    if list.contains(&id) {
        list.retain(|t| *t != id);
    } else {
        list.push(id);
    }
    list.join(", ")
}

fn kind(r: &McpRow) -> &str {
    r.kind.as_deref().unwrap_or("")
}

// The probed servers with the chat's live ones laid over them.
pub fn merge(probed: &[McpRow], live: &[McpRow]) -> Vec<McpRow> {
    let mut rows: Vec<McpRow> = probed.to_vec();
    for m in live {
        let i = rows.iter().position(|r| r.name == m.name);
        let probed_tools = i.and_then(|i| rows[i].tools.clone());
        let described = m
            .tools
            .as_ref()
            .is_some_and(|t| t.iter().any(|t| t.description.is_some()));
        let tools = if described {
            m.tools.clone().map(|ts| {
                ts.into_iter()
                    .map(|t| McpTool {
                        input_schema: probed_tools
                            .as_ref()
                            .and_then(|p| p.iter().find(|p| p.name == t.name))
                            .and_then(|p| p.input_schema.clone())
                            .or(t.input_schema.clone()),
                        ..t
                    })
                    .collect()
            })
        } else {
            probed_tools.or_else(|| m.tools.clone())
        };
        match i {
            Some(i) => {
                let scope = rows[i].scope.clone().or_else(|| m.scope.clone());
                rows[i] = McpRow {
                    tools,
                    scope,
                    live: true,
                    ..m.clone()
                };
            }
            None => rows.push(McpRow {
                live: true,
                ..m.clone()
            }),
        }
    }
    rows
}

pub fn connector_rows(groups: &[ConnectorGroup]) -> Vec<McpRow> {
    groups
        .iter()
        .flat_map(|g| {
            g.connectors.iter().map(move |c| match &g.account {
                Some(a) => McpRow {
                    name: c.id.clone(),
                    kind: Some("claudeai".into()),
                    status: c.status.clone(),
                    account: Some(a.clone()),
                    ..Default::default()
                },
                None => McpRow {
                    name: c.name.clone(),
                    kind: Some("app".into()),
                    status: c.status.clone(),
                    source: Some(g.label.clone()),
                    connector: Some(c.clone()),
                    ..Default::default()
                },
            })
        })
        .collect()
}

// The page's rows: probed and live servers, other accounts' claude.ai connectors and the provider's apps.
pub fn mcp_rows(probed: &[McpRow], live: &[McpRow], account: &str, groups: &[ConnectorGroup]) -> Vec<McpRow> {
    let mut rows: Vec<McpRow> = merge(probed, live)
        .into_iter()
        .map(|r| {
            if kind(&r) == "claudeai" {
                McpRow {
                    account: Some(account.to_string()),
                    ..r
                }
            } else {
                r
            }
        })
        .collect();
    let fetched = connector_rows(groups);
    for c in &fetched {
        let other = c.account.as_deref().is_some_and(|a| a != account);
        if other && !rows.iter().any(|r| r.name == c.name && r.account == c.account) {
            rows.push(c.clone());
        }
    }
    rows.extend(fetched.into_iter().filter(|r| r.connector.is_some()));
    rows
}

pub fn short_name(name: &str) -> &str {
    name.strip_prefix("claude.ai ").unwrap_or(name)
}

pub fn group_key(r: &McpRow) -> &str {
    match r.name.find(['_', '-']) {
        Some(i) if i > 0 => &r.name[..i],
        _ => &r.name,
    }
}

pub fn hide_key(r: &McpRow) -> String {
    format!("hide:{}", group_key(r))
}

pub fn status_group(r: &McpRow) -> &'static str {
    match r.status.as_str() {
        "connected" | "pending" | "probing" => "Connected",
        "needs-auth" => "Needs login",
        "failed" => "Failed",
        _ => "Off",
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Filter {
    pub show: String,
    #[serde(rename = "where")]
    pub place: String,
}

impl Default for Filter {
    fn default() -> Self {
        Self {
            show: "all".into(),
            place: "all".into(),
        }
    }
}

pub const SHOWS: [(&str, &str); 4] = [
    ("all", "All servers"),
    ("connected", "Connected"),
    ("not-connected", "Not connected"),
    ("hidden", "Hidden"),
];

pub fn where_of(r: &McpRow) -> String {
    match (&r.account, &r.connector) {
        (Some(a), _) if kind(r) == "claudeai" => a.clone(),
        (_, Some(_)) => "apps".into(),
        _ => "servers".into(),
    }
}

pub fn where_label(w: &str, labels: &Labels) -> String {
    match w {
        "all" => "All sources".into(),
        "servers" => "Configured servers".into(),
        "apps" => "Apps".into(),
        a => label_of(labels, a),
    }
}

pub fn type_of(r: &McpRow) -> &'static str {
    let k = kind(r);
    if k == "claudeai"
        || r.connector.is_some()
        || k == "http"
        || k == "sse"
        || r.command.as_deref().is_some_and(|c| c.starts_with("http"))
    {
        "Web"
    } else {
        "Local"
    }
}

pub fn tag_of(r: &McpRow) -> Option<&'static str> {
    match r.scope.as_deref()? {
        "plugin" => Some("Plugin"),
        "project" => Some("Repo"),
        "local" => Some("Folder"),
        "codex" => Some("Codex"),
        _ => None,
    }
}

// Its row asks for something: a sign-in, or a look at why it failed. One that Claude signs in to itself does not.
fn needs_you(r: &McpRow) -> bool {
    r.status == "failed" || (r.status == "needs-auth" && state_of(r).0 == "waiting")
}

// The grey line under a row's name: why it does not work, else its state while that is not Connected, then where it
// comes from.
pub fn row_line(r: &McpRow, personal: bool, labels: &Labels) -> String {
    if r.status == "failed" {
        let why = r
            .error
            .as_deref()
            .and_then(|e| e.lines().map(str::trim).find(|l| !l.is_empty()));
        return why.unwrap_or("Did not connect").to_string();
    }
    if needs_you(r) {
        return "Not signed in".into();
    }
    let (status, state) = state_of(r);
    let state = Some(state).filter(|_| status != "done" && r.status != "needs-auth");
    let host = r
        .command
        .as_deref()
        .and_then(|c| c.split_once("://"))
        .map(|(_, rest)| rest.split(['/', '?', '#']).next().unwrap_or("").to_string());
    let from = host.filter(|h| !h.is_empty()).unwrap_or_else(|| source_of(r, labels));
    let personal = personal.then(|| "Personal".to_string());
    [state, Some(from), personal]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" · ")
}

// The one button of a row, when something helps.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Help {
    SignIn(&'static str),
    Retry,
    Details,
}

pub fn help_of(r: &McpRow, edit: bool) -> Option<Help> {
    if !needs_you(r) {
        return None;
    }
    Some(match r.status.as_str() {
        "failed" if r.live => Help::Retry,
        "failed" => Help::Details,
        _ if kind(r) == "claudeai" => Help::SignIn("claudeai"),
        _ if edit && r.connector.is_none() => Help::SignIn("oauth"),
        _ => Help::Details,
    })
}

// The Work or Personal group: an account's connectors follow the account, other rows the saved choice.
pub fn group_of(r: &McpRow, groups: &serde_json::Value) -> &'static str {
    match r.account.as_deref() {
        Some("main") => "personal",
        Some(_) => "work",
        None if groups[group_key(r)] == "personal" => "personal",
        None => "work",
    }
}

pub fn source_of(r: &McpRow, labels: &Labels) -> String {
    if let Some(s) = &r.source {
        return s.clone();
    }
    if kind(r) == "claudeai" {
        return r
            .account
            .as_deref()
            .map_or_else(|| "Claude.ai".into(), |a| label_of(labels, a));
    }
    scope_title(r.scope.as_deref().unwrap_or("other"))
}

fn shows(r: &McpRow, show: &str, hidden: bool) -> bool {
    if show == "hidden" {
        return hidden;
    }
    !hidden && (show == "all" || (show == "connected") == (status_group(r) == "Connected"))
}

fn place_order(r: &McpRow) -> usize {
    let w = where_of(r);
    match w.as_str() {
        "servers" => 0,
        "apps" => ACCOUNTS.len() + 1,
        a => ACCOUNTS.iter().position(|x| *x == a).map_or(usize::MAX, |i| i + 1),
    }
}

// The rows the filter lets through, by name; the same name from several accounts follows the Source order.
pub fn mcp_list<'a>(rows: &'a [McpRow], f: &Filter, hidden: &dyn Fn(&McpRow) -> bool) -> Vec<&'a McpRow> {
    let mut out: Vec<&McpRow> = rows
        .iter()
        .filter(|r| shows(r, &f.show, hidden(r)) && (f.place == "all" || where_of(r) == f.place))
        .collect();
    out.sort_by(|a, b| {
        short_name(&a.name)
            .to_lowercase()
            .cmp(&short_name(&b.name).to_lowercase())
            .then(place_order(a).cmp(&place_order(b)))
    });
    out
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FilterCounts {
    pub show: Vec<(String, usize)>,
    #[serde(rename = "where")]
    pub place: Vec<(String, usize)>,
}

pub fn filter_counts(rows: &[McpRow], f: &Filter, hidden: &dyn Fn(&McpRow) -> bool) -> FilterCounts {
    let show = SHOWS
        .iter()
        .map(|(k, _)| {
            let n = rows
                .iter()
                .filter(|r| shows(r, k, hidden(r)) && (f.place == "all" || where_of(r) == f.place))
                .count();
            (k.to_string(), n)
        })
        .collect();
    let places = ["all", "servers"]
        .into_iter()
        .chain(ACCOUNTS)
        .chain(["apps"])
        .filter(|k| *k == "all" || rows.iter().any(|r| where_of(r) == *k));
    let place = places
        .map(|k| {
            let n = rows
                .iter()
                .filter(|r| shows(r, &f.show, hidden(r)) && (k == "all" || where_of(r) == k))
                .count();
            (k.to_string(), n)
        })
        .collect();
    FilterCounts { show, place }
}

pub fn valid_filter(f: &Filter, counts: &FilterCounts) -> Filter {
    Filter {
        show: if SHOWS.iter().any(|(k, _)| *k == f.show) {
            f.show.clone()
        } else {
            "all".into()
        },
        place: if counts.place.iter().any(|(k, _)| *k == f.place) {
            f.place.clone()
        } else {
            "all".into()
        },
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusCounts {
    pub connected: usize,
    pub total: usize,
    pub needs_you: usize,
}

pub fn status_counts(rows: &[McpRow]) -> StatusCounts {
    StatusCounts {
        connected: rows.iter().filter(|r| status_group(r) == "Connected").count(),
        total: rows.len(),
        needs_you: rows
            .iter()
            .filter(|r| matches!(status_group(r), "Needs login" | "Failed"))
            .count(),
    }
}

pub fn row_note(r: &McpRow) -> Option<String> {
    if r.status == "failed"
        && let Some(e) = &r.error
    {
        return Some(e.clone());
    }
    let (status, reason) = state_of(r);
    (status != "done").then_some(reason)
}

// A row matches when every word of the query is in its name, account, Type or Source cell, or its status note.
pub fn mcp_matches(r: &McpRow, query: &str, labels: &Labels) -> bool {
    let text = [
        Some(r.name.clone()),
        r.account.clone(),
        Some(source_of(r, labels)),
        Some(type_of(r).to_string()),
        tag_of(r).map(str::to_string),
        row_note(r),
    ]
    .into_iter()
    .flatten()
    .filter(|s| !s.is_empty())
    .collect::<Vec<_>>()
    .join(" ")
    .to_lowercase();
    query.to_lowercase().split_whitespace().all(|w| text.contains(w))
}

pub fn tool_groups(tools: &[McpTool]) -> Vec<(&'static str, Vec<&McpTool>)> {
    if !tools.iter().any(|t| t.read_only) {
        return vec![("Tools", tools.iter().collect())];
    }
    [
        (
            "Interactive tools",
            tools.iter().filter(|t| !t.read_only).collect::<Vec<_>>(),
        ),
        ("Read-only tools", tools.iter().filter(|t| t.read_only).collect()),
    ]
    .into_iter()
    .filter(|(_, l)| !l.is_empty())
    .collect()
}

pub fn no_match_text(query: &str) -> String {
    let q = query.trim();
    if q.is_empty() {
        "No servers match these filters".into()
    } else {
        format!("No results match \u{201c}{q}\u{201d}")
    }
}

pub fn mcp_sections<'a>(rows: &[&'a McpRow]) -> Vec<(&'static str, Vec<&'a McpRow>)> {
    let of = |r: &McpRow| match status_group(r) {
        _ if needs_you(r) => "Needs attention",
        "Off" => "Off",
        _ => "Working",
    };
    ["Needs attention", "Working", "Off"]
        .into_iter()
        .map(|s| (s, rows.iter().copied().filter(|r| of(r) == s).collect::<Vec<_>>()))
        .filter(|(_, l)| !l.is_empty())
        .collect()
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct NoTools {
    pub title: &'static str,
    pub hint: Option<&'static str>,
}

// What the detail page shows for a server, as web's mcpDetailState and Android McpLogic.kt.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetailState {
    pub login: Option<&'static str>,
    pub reconnect: bool,
    pub toggle: Option<&'static str>,
    #[serde(rename = "use")]
    pub add: bool,
    pub manage: bool,
    pub show_error: bool,
    pub in_chat: &'static str,
    pub no_tools: NoTools,
}

pub fn detail_state(r: &McpRow, edit: bool, connectors: bool) -> DetailState {
    let needs_auth = r.status == "needs-auth";
    DetailState {
        login: (edit && needs_auth && r.connector.is_none())
            .then(|| if kind(r) == "claudeai" { "claudeai" } else { "oauth" }),
        reconnect: r.live && MCP_BAD.contains(&r.status.as_str()),
        toggle: (edit && r.live).then(|| if r.status == "disabled" { "enable" } else { "disable" }),
        add: r.live && r.status == "connected",
        manage: connectors && kind(r) == "claudeai" && !needs_auth,
        show_error: r.error.as_deref().is_some_and(|e| !e.is_empty()) && (r.live || !needs_auth),
        in_chat: if r.live { "Loaded" } else { "Not loaded" },
        no_tools: if r.status == "connected" {
            NoTools {
                title: "No tools reported",
                hint: None,
            }
        } else {
            NoTools {
                title: "No tools yet",
                hint: Some(if needs_auth {
                    "Connect to load them"
                } else {
                    "They load once the server connects"
                }),
            }
        },
    }
}

pub fn row_key(r: &McpRow) -> String {
    match &r.account {
        Some(a) => format!("{a}:{}", r.name),
        None => r.name.clone(),
    }
}
