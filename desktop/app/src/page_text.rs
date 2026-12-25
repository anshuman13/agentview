// What a chat reads of the page you have open with look_at_page: the page's name, and its text with the ids on it. Each
// page writes its own, beside its `bridge_state`, which is for tests. What a password or key field holds never goes in.
use hubstore::sync::{Row, text};
use serde::Serialize;
use serde_json::Value;

use crate::hub::rows::shown_title;
use crate::time::{at_time, local};

// More rows of one list than this say nothing more, and the server cuts the text at 20,000 characters.
const MOST_ROWS: usize = 100;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PageText {
    pub name: String,
    pub text: String,
}

impl PageText {
    pub fn new(name: impl Into<String>) -> Self {
        Self {
            name: name.into(),
            text: String::new(),
        }
    }

    // What is open on the page, after its name: "Finance, Portfolio".
    pub fn on(mut self, part: &str) -> Self {
        let part = part.trim();
        if !part.is_empty() {
            self.name = format!("{}, {part}", self.name);
        }
        self
    }

    pub fn line(mut self, line: impl AsRef<str>) -> Self {
        let line = line.as_ref().trim();
        if !line.is_empty() {
            self.text.push_str(line);
            self.text.push('\n');
        }
        self
    }

    // Left out when it is empty, as every part is.
    pub fn fact(self, label: &str, value: impl AsRef<str>) -> Self {
        let value = value.as_ref().trim();
        if value.is_empty() {
            return self;
        }
        let gap = if value.contains('\n') { "\n" } else { " " };
        self.line(format!("{label}:{gap}{value}"))
    }

    pub fn list(self, label: &str, rows: impl IntoIterator<Item = String>) -> Self {
        let rows: Vec<String> = rows.into_iter().filter(|r| !r.trim().is_empty()).collect();
        let left = rows.len().saturating_sub(MOST_ROWS);
        let mut lines: Vec<String> = rows.iter().take(MOST_ROWS).map(|r| format!("- {r}")).collect();
        if left > 0 {
            lines.push(format!("- and {left} more"));
        }
        self.fact(
            label,
            if lines.is_empty() {
                String::new()
            } else {
                format!("\n{}", lines.join("\n"))
            },
        )
    }

    pub fn also(mut self, other: &str) -> Self {
        self.text.push_str(other);
        self
    }
}

fn value(v: &Value) -> Option<String> {
    Some(match v {
        Value::Null => return None,
        Value::Number(n) => match n.as_f64() {
            Some(f) if n.is_f64() => format!("{}", (f * 10_000.0).round() / 10_000.0),
            _ => n.to_string(),
        },
        Value::String(s) => s.trim().to_owned(),
        Value::Bool(b) => b.to_string(),
        Value::Array(a) => a.iter().filter_map(value).collect::<Vec<_>>().join(", "),
        Value::Object(o) => {
            let parts = o.iter().filter_map(|(k, v)| Some(format!("{k} {}", value(v)?)));
            parts.collect::<Vec<_>>().join(", ")
        }
    })
    .filter(|s| !s.is_empty())
}

// "symbol EQNR, last 280.5": the fields that have a value.
pub fn fields(v: &impl Serialize) -> String {
    serde_json::to_value(v)
        .ok()
        .as_ref()
        .and_then(value)
        .unwrap_or_default()
}

pub fn date(at: Option<i64>) -> String {
    at.filter(|t| *t > 0)
        .map_or(String::new(), |t| local(t).strftime("%Y-%m-%d %H:%M").to_string())
}

// "id a1, work": what the chat's own tools find a row of Mordin or the Board by.
pub fn ids(r: &Row) -> String {
    let parts = [("id ", text(r, "id")), ("", text(r, "profile"))];
    let parts = parts.iter().filter(|p| !p.1.is_empty());
    parts.map(|(k, v)| format!("{k}{v}")).collect::<Vec<_>>().join(", ")
}

// A row of a list on one line.
pub fn row(r: &Row) -> String {
    let title = ["name", "label"]
        .map(|k| text(r, k))
        .into_iter()
        .find(|t| !t.is_empty());
    let title = title.map_or_else(|| shown_title(r), str::to_owned);
    let when = ["at", "starts_at"].iter().find_map(|k| at_time(r.get(*k)));
    let more = [ids(r), text(r, "status").to_owned(), date(when)];
    let more: Vec<String> = more.into_iter().filter(|m| !m.is_empty()).collect();
    format!("{title} ({})", more.join(", "))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_page_leaves_out_what_is_empty_and_ends_a_long_list() {
        let rows = (0..102).map(|i| format!("row {i}"));
        let page = PageText::new("Tasks").on("").fact("Search", " ").list("Later", rows);
        assert_eq!(page.name, "Tasks");
        assert!(page.text.starts_with("Later:\n- row 0\n"), "{}", page.text);
        assert!(page.text.ends_with("- row 99\n- and 2 more\n"), "{}", page.text);
        assert_eq!(
            fields(&json!({ "last": 1.23456, "n": 2, "none": null, "s": "" })),
            "last 1.2346, n 2"
        );
    }
}
