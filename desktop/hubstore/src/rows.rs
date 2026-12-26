// The SQL the local store writes rows with.
use serde_json::Value;

use crate::sync::{Row, fields};

const PATCHABLE: [&str; 27] = [
    "title",
    "text",
    "status",
    "at",
    "rolls",
    "rolled_from",
    "moves",
    "rank",
    "source",
    "people",
    "meeting_id",
    "spent",
    "time_log",
    "goal",
    "priority",
    "tags",
    "remind",
    "snoozed_until",
    "board",
    "board_order",
    "group_name",
    "parent",
    "repo",
    "est_tokens",
    "spec",
    "chats",
    "deleted",
];
const RAISED_KEEP_MS: i64 = 60 * 86_400_000;

pub fn raised_cutoff(now: i64) -> i64 {
    now - RAISED_KEEP_MS
}

pub struct Sql {
    pub sql: String,
    pub params: Vec<Value>,
}

fn get(row: &Row, key: &str) -> Value {
    row.get(key).cloned().unwrap_or(Value::Null)
}

// SQL that writes `row` only if `local` is unchanged since it was read; it changes nothing when another write came
// first.
pub fn swap_sql(name: &str, row: &Row, local: Option<&Row>) -> Sql {
    let mut cols = vec!["version", "updated_at", "deleted", "field_times"];
    cols.extend(fields(name));
    cols.push("dirty");
    let mut params: Vec<Value> = cols.iter().map(|c| get(row, c)).collect();
    params.push(get(row, "profile"));
    params.push(get(row, "id"));
    match local {
        Some(l) => {
            params.push(get(l, "updated_at"));
            params.push(get(l, "field_times"));
            let sets = cols.iter().map(|c| format!("{c} = ?")).collect::<Vec<_>>().join(", ");
            Sql {
                sql: format!(
                    "UPDATE {name} SET {sets} WHERE profile = ? AND id = ? AND updated_at = ? AND field_times = ?"
                ),
                params,
            }
        }
        None => Sql {
            sql: format!(
                "INSERT OR IGNORE INTO {name} ({}, profile, id) VALUES ({})",
                cols.join(", "),
                vec!["?"; cols.len() + 2].join(", ")
            ),
            params,
        },
    }
}

pub fn capture_params(r: &Row) -> Vec<Value> {
    [
        "id",
        "profile",
        "updated_at",
        "field_times",
        "title",
        "text",
        "source",
        "people",
        "at",
        "status",
        "meeting_id",
    ]
    .iter()
    .map(|k| get(r, k))
    .collect()
}

pub const CAPTURE_SQL: &str = "INSERT INTO items (id, profile, version, updated_at, deleted, field_times, title, text, \
    source, people, at, status, meeting_id, dirty) VALUES (?, ?, 0, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, 1)";

// The SET clause for a patch of item fields and the params for it at a given time; None when nothing is patchable.
pub fn patch_sql(patch: &Row, now: i64) -> Option<Sql> {
    let keys: Vec<&str> = PATCHABLE.iter().copied().filter(|k| patch.contains_key(*k)).collect();
    if keys.is_empty() {
        return None;
    }
    let sets = keys.iter().map(|k| format!("{k} = ?")).collect::<Vec<_>>().join(", ");
    let times = keys
        .iter()
        .map(|k| format!("'$.{k}', max(?, IFNULL(json_extract(field_times, '$.{k}'), 0) + 1)"))
        .collect::<Vec<_>>()
        .join(", ");
    let mut params: Vec<Value> = keys.iter().map(|k| get(patch, k)).collect();
    params.extend(keys.iter().map(|_| Value::from(now)));
    Some(Sql {
        sql: format!("{sets}, field_times = json_set(field_times, {times})"),
        params,
    })
}
