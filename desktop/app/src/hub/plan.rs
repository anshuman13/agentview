// How long a task takes: the estimate in its title, such as "~30m".
use std::sync::LazyLock;

use regex::Regex;

static EST_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)~\s*(?:(\d+)\s*h(?:\s*(\d+)\s*m?)?|(\d+)\s*m(?:ins?)?)\b").unwrap());
// A length in a title without the "~": "30m", "1h 30m", "1.5 hours". The longest unit comes first, as the text after it
// is checked apart.
static LENGTH_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)~?\s*(?:([0-9]+(?:[.,][0-9]+)?)\s*(?:hours?|hrs?|h)(?:\s*([0-9]+)\s*(?:minutes?|mins?|m))?|([0-9]+(?:[.,][0-9]+)?)\s*(?:minutes?|mins?|m))",
    )
    .unwrap()
});
static NOT_LENGTH_BEFORE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\b(?:in|every|for|about)\s*$").unwrap());
static NOT_LENGTH_AFTER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^\s*(?:from now|later|ago)\b").unwrap());

pub fn estimate_min(title: &str) -> Option<i64> {
    let m = EST_RE.captures(title)?;
    let n = |i: usize| m.get(i).and_then(|x| x.as_str().parse::<i64>().ok());
    let total = match n(3) {
        Some(v) => v,
        None => n(1)? * 60 + n(2).unwrap_or(0),
    };
    (total > 0).then_some(total)
}

// The title without its estimate, and the estimate as it is written there: "Write doc ~2h" is "Write doc" and "~2h".
pub fn split_estimate(title: &str) -> (String, String) {
    if estimate_min(title).is_none() {
        return (title.to_string(), String::new());
    }
    let written: Vec<&str> = EST_RE.find_iter(title).map(|m| m.as_str()).collect();
    let rest = EST_RE.replace_all(title, " ").replace("( )", " ");
    let rest = rest.split_whitespace().collect::<Vec<_>>().join(" ");
    (rest, written.join(" "))
}

// The title with its last length moved to the end as the estimate: "write doc 30m" is "write doc ~30m".
pub fn with_estimate(title: &str) -> String {
    let word = |c: char| c.is_alphanumeric();
    let (mut found, mut from) = (None, 0);
    while let Some(m) = LENGTH_RE.captures_at(title, from) {
        let (a, b) = m.get(0).map_or((0, 0), |x| (x.start(), x.end()));
        let before = title[..a].chars().next_back();
        let joined = before.is_some_and(|c| word(c) || c == '.' || c == ',') || title[b..].starts_with(word);
        from = if joined {
            a + title[a..].chars().next().map_or(1, char::len_utf8)
        } else {
            found = Some((a, b, m));
            b
        };
    }
    let estimated = found.and_then(|(a, b, m)| {
        let n = |i: usize| m.get(i).and_then(|x| x.as_str().replace(',', ".").parse::<f64>().ok());
        let minutes = n(3).or_else(|| Some(n(1)? * 60. + n(2).unwrap_or(0.)))?.round() as i64;
        let (before, after) = (&title[..a], &title[b..]);
        if minutes <= 0 || NOT_LENGTH_BEFORE.is_match(before) || NOT_LENGTH_AFTER.is_match(after) {
            return None;
        }
        let rest = [before, after].join(" ");
        let rest = rest.split_whitespace().collect::<Vec<_>>().join(" ");
        (!rest.is_empty() && estimate_min(&rest).is_none()).then(|| format!("{rest} ~{}", minutes_text(minutes)))
    });
    estimated.unwrap_or_else(|| title.to_string())
}

pub fn minutes_text(n: i64) -> String {
    if n >= 60 {
        let rest = if n % 60 > 0 {
            format!("{:02}", n % 60)
        } else {
            String::new()
        };
        format!("{}h{rest}", n / 60)
    } else {
        format!("{n}m")
    }
}
