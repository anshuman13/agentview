// Row helpers every hub page uses: keys, shown titles, and which rows count as live.
use hubstore::sync::{Row, num, parse_times, text};

pub fn key(r: &Row) -> String {
    format!("{}:{}", text(r, "profile"), text(r, "id"))
}

pub fn shown_title(r: &Row) -> String {
    let title = text(r, "title").trim();
    if !title.is_empty() {
        return title.to_string();
    }
    text(r, "text")
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("")
        .to_string()
}

pub fn meeting_title(m: &Row) -> String {
    Some(text(m, "title").trim())
        .filter(|t| !t.is_empty())
        .unwrap_or("Untitled")
        .to_string()
}

pub fn deleted(r: &Row) -> bool {
    num(r, "deleted") != 0
}

pub fn live(rows: &[Row]) -> impl Iterator<Item = &Row> {
    rows.iter()
        .filter(|r| !deleted(r) && matches!(r.get("state").and_then(|v| v.as_str()), None | Some("live")))
}

pub fn is_block(id: &str) -> bool {
    id.starts_with("block:")
}

pub fn status_time(r: &Row) -> i64 {
    parse_times(r.get("field_times"))
        .get("status")
        .copied()
        .unwrap_or_else(|| num(r, "updated_at"))
}
