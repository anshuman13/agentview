// Port of `shared/board/sketch.ts`: the sketches and images in a card's text, each on a line of its own.
use std::sync::LazyLock;

use regex::Regex;

// Every part keeps the text it was read from, so what the rule does not know comes back as it was.
#[derive(Clone, Debug, PartialEq)]
pub struct TextPart {
    pub text: String,
    pub kind: PartKind,
}

#[derive(Clone, Debug, PartialEq)]
pub enum PartKind {
    Text,
    Sketch { name: String, slug: String, screen: String },
    Image { name: String, path: String },
}

// A screen that has a drawing in .mekk/designs/<slug>.
#[derive(Clone, Debug, PartialEq)]
pub struct DrawnScreen {
    pub slug: String,
    pub screen: String,
    pub name: String,
}

const KEBAB: &str = "[a-z0-9]+(?:-[a-z0-9]+)*";

fn rule(pattern: &str) -> Regex {
    Regex::new(&pattern.replace("KEBAB", KEBAB)).expect("a pattern of this file")
}

static SKETCH: LazyLock<Regex> = LazyLock::new(|| rule(r"^!\[([^\[\]]*)\]\(sketch:(KEBAB)/(KEBAB)\)$"));
static IMAGE: LazyLock<Regex> = LazyLock::new(|| rule(r"^!\[([^\[\]]*)\]\((.+)\)$"));
static SCHEME: LazyLock<Regex> = LazyLock::new(|| rule(r"^[A-Za-z][A-Za-z0-9+.-]*:"));
static OLD: LazyLock<Regex> = LazyLock::new(|| rule(r"^Drawing:[ \t]*(.+?)[ \t]+in[ \t]+\.mekk/designs/(KEBAB)/?$"));
static BREAKS: LazyLock<Regex> = LazyLock::new(|| rule(r"[\r\n]+"));

// A path may have brackets, "image (1).png", but only in pairs: else the line has more than one link.
fn paired(path: &str) -> bool {
    let mut depth = 0;
    for c in path.chars() {
        match c {
            '(' => depth += 1,
            ')' => depth -= 1,
            _ => {}
        }
        if depth < 0 {
            return false;
        }
    }
    depth == 0
}

fn read_line(text: &str, screens: &[DrawnScreen]) -> PartKind {
    let line = text.trim();
    if let Some(m) = SKETCH.captures(line) {
        return PartKind::Sketch {
            name: m[1].to_string(),
            slug: m[2].to_string(),
            screen: m[3].to_string(),
        };
    }
    if let Some(m) = IMAGE.captures(line)
        && !SCHEME.is_match(&m[2])
        && paired(&m[2])
    {
        return PartKind::Image {
            name: m[1].to_string(),
            path: m[2].to_string(),
        };
    }
    if let Some(m) = OLD.captures(line) {
        let name = m[1].to_lowercase();
        let mut named = screens
            .iter()
            .filter(|s| s.slug == m[2] && (s.name.to_lowercase() == name || s.screen == name));
        if let (Some(s), None) = (named.next(), named.next()) {
            return PartKind::Sketch {
                name: s.name.clone(),
                slug: s.slug.clone(),
                screen: s.screen.clone(),
            };
        }
    }
    PartKind::Text
}

pub fn read_parts(text: &str, screens: &[DrawnScreen]) -> Vec<TextPart> {
    let mut parts: Vec<TextPart> = Vec::new();
    for line in text.split('\n') {
        let kind = read_line(line, screens);
        match parts.last_mut() {
            Some(last) if kind == PartKind::Text && last.kind == PartKind::Text => {
                last.text.push('\n');
                last.text.push_str(line);
            }
            _ => parts.push(TextPart {
                text: line.to_string(),
                kind,
            }),
        }
    }
    parts
}

pub fn write_parts(parts: &[TextPart]) -> String {
    let texts: Vec<&str> = parts.iter().map(|p| p.text.as_str()).collect();
    texts.join("\n")
}

fn label(name: &str) -> String {
    let line = BREAKS.replace_all(name, " ").replace('[', "(").replace(']', ")");
    line.trim().to_string()
}

pub fn sketch_line(name: &str, slug: &str, screen: &str) -> String {
    format!("![{}](sketch:{slug}/{screen})", label(name))
}

pub fn image_line(name: &str, path: &str) -> String {
    format!("![{}]({path})", label(name))
}
