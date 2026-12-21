// The Guidelines section: one page per `docs/design/<slug>.md`, in nav order, split into Markdown and
// Do and Don't pairs.
pub struct Guide {
    pub slug: &'static str,
    pub name: &'static str,
    pub summary: &'static str,
    pub source: &'static str,
}

macro_rules! guide {
    ($slug:literal, $name:literal, $summary:literal) => {
        Guide {
            slug: $slug,
            name: $name,
            summary: $summary,
            source: include_str!(concat!("../../../../docs/design/", $slug, ".md")),
        }
    };
}

pub const GUIDES: [Guide; 10] = [
    guide!(
        "principles",
        "Principles",
        "Calm, content first, one accent, function first, say less, space not boxes"
    ),
    guide!(
        "voice",
        "Voice and tone",
        "Short labels, value as meta, status words, errors and confirms"
    ),
    guide!(
        "layout",
        "Layout and grid",
        "The workbench, page widths, spacing, density and folding"
    ),
    guide!(
        "hierarchy",
        "Hierarchy and typography",
        "Four sizes, two weights and which size where"
    ),
    guide!(
        "colour-usage",
        "Colour usage",
        "Surfaces, list colours, the accent, status and hues"
    ),
    guide!(
        "iconography",
        "Iconography",
        "Codicons and line icons, sizes and the action-to-icon table"
    ),
    guide!(
        "motion-usage",
        "Motion",
        "One curve, two durations, what moves and reduced motion"
    ),
    guide!(
        "accessibility",
        "Accessibility",
        "Contrast, focus, keyboard, labels and ARIA"
    ),
    guide!(
        "patterns",
        "Content patterns",
        "Empty states, errors, loading, confirmations and undo"
    ),
    guide!("templates", "Page templates", "List, detail, settings and dialog pages"),
];

#[derive(Debug, PartialEq)]
pub enum Example {
    Id(String),
    Text(String),
}

#[derive(Debug, PartialEq)]
pub enum Part {
    Md(String),
    Pair { good: Example, bad: Example },
}

fn example(body: &str) -> Example {
    let first = body.split('\n').next().unwrap_or("").trim_end();
    match first.strip_prefix("example:").map(str::trim) {
        Some(id) if !id.is_empty() && !id.contains(char::is_whitespace) => Example::Id(id.into()),
        _ => Example::Text(body.trim().into()),
    }
}

// A fence opening at the start of a line: "```do" or "```dont", then the body up to a closing "```" line.
fn next_fence(body: &str, from: usize) -> Option<(usize, usize, bool, &str)> {
    let mut at = from;
    while let Some(i) = body[at..].find("```do") {
        let start = at + i;
        at = start + 5;
        if start > 0 && !body[..start].ends_with('\n') {
            continue;
        }
        let rest = &body[start + 3..];
        let (good, head) = if rest.starts_with("dont\n") {
            (false, 5)
        } else if rest.starts_with("do\n") {
            (true, 3)
        } else {
            continue;
        };
        let inner = start + 3 + head;
        let mut line = inner;
        while line <= body.len() {
            let end = body[line..].find('\n').map_or(body.len(), |e| line + e);
            if body[line..end].starts_with("```") {
                let close = if end < body.len() { end + 1 } else { end };
                return Some((start, close, good, &body[inner..line]));
            }
            if end >= body.len() {
                break;
            }
            line = end + 1;
        }
    }
    None
}

pub fn parse_guide(source: &str) -> Vec<Part> {
    let body = match source.strip_prefix("# ") {
        Some(rest) => rest.find('\n').map_or(source, |i| rest[i..].trim_start_matches('\n')),
        None => source,
    };
    let mut parts = Vec::new();
    let mut at = 0;
    let mut good = None;
    while let Some((start, end, is_do, inner)) = next_fence(body, at) {
        let text = &body[at..start];
        at = end;
        if !text.trim().is_empty() {
            parts.push(Part::Md(text.into()));
        }
        if is_do {
            good = Some(example(inner));
        } else if let Some(g) = good.take() {
            parts.push(Part::Pair {
                good: g,
                bad: example(inner),
            });
        }
    }
    let rest = &body[at..];
    if !rest.trim().is_empty() {
        parts.push(Part::Md(rest.into()));
    }
    parts
}

// An example id as words: "contrast-text" -> "Contrast text".
pub fn example_label(id: &str) -> String {
    let words = id.replace('-', " ");
    let mut chars = words.chars();
    chars
        .next()
        .map(|f| f.to_uppercase().chain(chars).collect())
        .unwrap_or_default()
}
