// Ports of `web/src/hub/data/sync.ts` and the row rules in `hub/tasks/data/engine.ts`: how a pulled change merges
// into the local row field by field, and how a local row becomes a change to push.
use std::collections::BTreeMap;
use std::sync::LazyLock;

use serde::Serialize;
use serde_json::{Map, Value, json};

pub type Row = Map<String, Value>;
pub type Times = BTreeMap<String, i64>;

// The hub's columns per table (`shared/tables.ts`, kept in this fixture for the phone and this app).
static ALL_TABLES: LazyLock<Map<String, Value>> =
    LazyLock::new(|| serde_json::from_str(include_str!("../../../shared/fixtures/tables.json")).expect("tables.json"));

pub const WIKI_TABLES: [&str; 8] = [
    "pages", "facts", "meetings", "actions", "jobs", "runs", "chats", "briefs",
];
pub const TABLES: [&str; 9] = [
    "items", "pages", "facts", "meetings", "actions", "jobs", "runs", "chats", "briefs",
];

// Synced data columns of a table; tables only the hub holds have none.
pub fn table_fields(table: &str) -> Option<Vec<&'static str>> {
    if !TABLES.contains(&table) {
        return None;
    }
    let list = ALL_TABLES.get(table)?.as_array()?;
    Some(list.iter().filter_map(Value::as_str).collect())
}

pub fn fields(table: &str) -> Vec<&'static str> {
    table_fields(table).unwrap_or_default()
}

pub fn is_time(v: &Value) -> Option<i64> {
    v.as_i64()
        .or_else(|| v.as_f64().filter(|f| f.is_finite()).map(|f| f as i64))
}

pub fn parse_times(value: Option<&Value>) -> Times {
    let obj = match value {
        Some(Value::Object(m)) => m.clone(),
        Some(Value::String(s)) if !s.is_empty() => match serde_json::from_str(s) {
            Ok(Value::Object(m)) => m,
            _ => return Times::new(),
        },
        _ => return Times::new(),
    };
    obj.iter().filter_map(|(k, v)| Some((k.clone(), is_time(v)?))).collect()
}

pub fn times_text(times: &Times) -> String {
    serde_json::to_string(times).unwrap_or_else(|_| "{}".into())
}

pub fn num(row: &Row, key: &str) -> i64 {
    row.get(key).and_then(is_time).unwrap_or(0)
}

pub fn text<'a>(row: &'a Row, key: &str) -> &'a str {
    row.get(key).and_then(Value::as_str).unwrap_or("")
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Change {
    pub table: String,
    pub id: String,
    pub profile: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deleted: Option<bool>,
    pub updated_at: i64,
    pub fields: Row,
    pub field_times: Times,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PulledChange {
    pub table: String,
    pub id: String,
    pub profile: String,
    pub version: i64,
    pub deleted: bool,
    pub updated_at: i64,
    pub fields: Row,
    pub field_times: Times,
}

impl PulledChange {
    // A change the store can apply: a synced table, a string id and a known profile.
    pub fn parse(v: &Value) -> Option<Self> {
        let table = v.get("table")?.as_str()?;
        table_fields(table)?;
        let profile = v
            .get("profile")?
            .as_str()
            .filter(|p| ["work", "personal"].contains(p))?;
        Some(PulledChange {
            table: table.into(),
            id: v.get("id")?.as_str()?.into(),
            profile: profile.into(),
            version: v.get("version").and_then(is_time).unwrap_or(0),
            deleted: v.get("deleted").is_some_and(truthy),
            updated_at: v.get("updated_at").and_then(is_time).unwrap_or(0),
            fields: v.get("fields").and_then(Value::as_object).cloned().unwrap_or_default(),
            field_times: parse_times(v.get("field_times")),
        })
    }
}

fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

pub fn row_to_change(row: &Row, table: &str) -> Change {
    let times = parse_times(row.get("field_times"));
    let mut change = Change {
        table: table.into(),
        id: text(row, "id").into(),
        profile: text(row, "profile").into(),
        deleted: None,
        updated_at: num(row, "updated_at"),
        fields: Row::new(),
        field_times: Times::new(),
    };
    for f in fields(table) {
        if let Some(&t) = times.get(f) {
            change
                .fields
                .insert(f.into(), row.get(f).cloned().unwrap_or(Value::Null));
            change.field_times.insert(f.into(), t);
        }
    }
    if let Some(&t) = times.get("deleted") {
        // The hub times the deleted flag with updated_at.
        change.deleted = Some(row.get("deleted").is_some_and(truthy));
        change.updated_at = t;
    }
    change
}

// The local row after a pulled change, with `field_times` as JSON text as stored.
pub fn merge_incoming(local: Option<&Row>, incoming: &PulledChange) -> Row {
    let in_times = &incoming.field_times;
    let local_times = local.map(|l| parse_times(l.get("field_times"))).unwrap_or_default();
    let mut times = local_times.clone();
    let mut merged = Row::new();
    merged.insert("id".into(), json!(incoming.id));
    merged.insert("profile".into(), json!(incoming.profile));
    merged.insert("version".into(), json!(incoming.version));
    let mut local_newer = false;

    for f in fields(&incoming.table) {
        let lt = local_times.get(f).copied().unwrap_or(0);
        let it = in_times
            .get(f)
            .copied()
            .unwrap_or(if lt != 0 { 0 } else { incoming.updated_at });
        // On a tie the hub kept the value it stored first, so the device takes it too.
        let value = match local {
            Some(l) if !(it > lt || (it == lt && in_times.contains_key(f))) => {
                if lt > it {
                    local_newer = true;
                }
                l.get(f).cloned()
            }
            _ => {
                times.insert(f.into(), it);
                incoming.fields.get(f).cloned()
            }
        };
        merged.insert(f.into(), value.unwrap_or(Value::Null));
    }

    let idt = in_times.get("deleted").copied().unwrap_or(0);
    let ldt = local_times.get("deleted").copied().unwrap_or(0);
    let deleted = match local {
        Some(l) if !(idt > ldt || (idt == ldt && in_times.contains_key("deleted"))) => {
            if ldt > idt {
                local_newer = true;
            }
            l.get("deleted").is_some_and(truthy)
        }
        _ => {
            if idt != 0 {
                times.insert("deleted".into(), idt);
            }
            incoming.deleted
        }
    };
    merged.insert("deleted".into(), json!(deleted as i64));
    merged.insert("field_times".into(), json!(times_text(&times)));
    let local_at = local.map(|l| num(l, "updated_at")).unwrap_or(0);
    merged.insert("updated_at".into(), json!(local_at.max(incoming.updated_at)));
    let dirty = local.is_some_and(|l| l.get("dirty").is_some_and(truthy)) || local_newer;
    merged.insert("dirty".into(), json!(dirty as i64));
    merged
}

// An edit always outdates the value it replaces, even when this device's clock is behind the one that wrote it.
pub fn edited(row: &Row, patch: &Row, now: i64) -> Row {
    let mut times = parse_times(row.get("field_times"));
    let mut out = row.clone();
    for (k, v) in patch {
        let t = times.get(k).copied().unwrap_or(0);
        times.insert(k.clone(), now.max(t + 1));
        out.insert(k.clone(), v.clone());
    }
    out.insert("field_times".into(), json!(times_text(&times)));
    out.insert("updated_at".into(), json!(num(row, "updated_at").max(now)));
    out.insert("dirty".into(), json!(1));
    out
}

// The item under the other profile keeps its id; every field is timed now, so it replaces a row moved away from there
// before. A weekly goal belongs to one profile, so the link does not move unless a move back restores it.
pub fn moved(row: &Row, there: Option<&Row>, profile: &str, now: i64, goal: Option<&str>) -> Row {
    let mut patch: Row = fields("items")
        .into_iter()
        .map(|f| (f.to_string(), row.get(f).cloned().unwrap_or(Value::Null)))
        .collect();
    patch.insert("goal".into(), json!(goal));
    patch.insert("deleted".into(), json!(0));
    let base = there.cloned().unwrap_or_else(|| {
        let mut b = row.clone();
        b.insert("profile".into(), json!(profile));
        b.insert("version".into(), json!(0));
        b.insert("field_times".into(), json!("{}"));
        b
    });
    edited(&base, &patch, now)
}

pub fn split_title(text: &str) -> (String, Option<String>) {
    let mut lines = text.split('\n');
    let first: Vec<char> = lines.next().unwrap_or("").chars().collect();
    let rest: Vec<&str> = lines.collect();
    let join = |parts: Vec<String>| Some(parts.join("\n").trim().to_string()).filter(|s| !s.is_empty());
    if first.len() <= 120 {
        return (
            first.iter().collect(),
            join(rest.iter().map(|s| s.to_string()).collect()),
        );
    }
    let cut = first[..=120]
        .iter()
        .rposition(|&c| c == ' ')
        .filter(|&i| i > 0)
        .unwrap_or(120);
    let tail: String = first[cut..].iter().collect();
    let mut parts = vec![tail.trim().to_string()];
    parts.extend(rest.iter().map(|s| s.to_string()));
    (first[..cut].iter().collect(), join(parts))
}

pub struct Meeting<'a> {
    pub id: &'a str,
    pub title: Option<&'a str>,
}

pub fn new_capture(
    id: String,
    text: &str,
    kind: &str,
    profile: &str,
    now: i64,
    at: Option<i64>,
    meeting: Option<Meeting>,
) -> Row {
    let mut times = Times::new();
    for f in ["title", "text", "source", "status"] {
        times.insert(f.into(), now);
    }
    if at.is_some() {
        times.insert("at".into(), now);
    }
    if meeting.is_some() {
        times.insert("people".into(), now);
        times.insert("meeting_id".into(), now);
    }
    let (title, body) = split_title(text);
    let source = match (&meeting, kind) {
        (Some(_), _) => "action",
        (None, "goal") => "goal",
        _ => "capture",
    };
    let status = if kind == "task" { "open" } else { kind };
    let v = json!({
        "id": id, "profile": profile, "version": 0, "updated_at": now, "deleted": 0,
        "field_times": times_text(&times), "title": title, "text": body, "source": source, "source_url": null,
        "people": meeting.as_ref().and_then(|m| m.title), "at": at, "status": status,
        "meeting_id": meeting.as_ref().map(|m| m.id), "rolls": null, "rolled_from": null, "rank": null, "dirty": 1,
    });
    v.as_object().cloned().unwrap_or_default()
}

pub const AUTO_DONE: &str = "auto-done";
pub const KEEP_OPEN: &str = "keep-open";
pub const WAS_UNASSIGNED: &str = "was-unassigned";

#[derive(Debug, Clone, PartialEq, Serialize, serde::Deserialize)]
pub struct Reopen {
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub tags: Option<String>,
}

// Reopening or restoring a task the done check closed swaps its auto-done tag for keep-open, so the check leaves it
// open for 14 days (`shared/build/autoDone.ts`).
pub fn reopen_patch(tags: Option<&str>, status: &str) -> Reopen {
    let list: Vec<&str> = tags.unwrap_or("").split(' ').filter(|t| !t.is_empty()).collect();
    if !list.contains(&AUTO_DONE) {
        return Reopen {
            status: status.into(),
            tags: None,
        };
    }
    let back = status == "suggested" && list.contains(&WAS_UNASSIGNED);
    let mut out: Vec<&str> = Vec::new();
    for t in list {
        if t == WAS_UNASSIGNED || t == "aged-out" {
            continue;
        }
        let t = if t == AUTO_DONE { KEEP_OPEN } else { t };
        if !out.contains(&t) {
            out.push(t);
        }
    }
    Reopen {
        status: if back { "unassigned" } else { status }.into(),
        tags: Some(out.join(" ")),
    }
}

pub fn restore_toast(status: &str) -> &'static str {
    if status == "unassigned" {
        "Back to unassigned"
    } else {
        "Back to review"
    }
}
