// The editor's pure rules: language ids, Go to Line and the tab strip.
use regex::Regex;
use std::sync::LazyLock;

const ALIASES: &[(&str, &[&str])] = &[
    ("ts", &["ts", "mts", "cts", "typescript"]),
    ("tsx", &["tsx"]),
    ("js", &["js", "mjs", "cjs", "javascript", "node"]),
    ("jsx", &["jsx"]),
    ("py", &["py", "pyi", "python", "python3"]),
    ("json", &["json", "jsonc", "json5", "jsonl"]),
    ("yaml", &["yaml", "yml"]),
    ("toml", &["toml"]),
    ("sh", &["sh", "bash", "zsh", "fish", "shell", "console", "shellscript"]),
    ("sql", &["sql", "psql", "postgres", "postgresql", "sqlite"]),
    ("go", &["go", "golang"]),
    ("rs", &["rs", "rust"]),
    ("kt", &["kt", "kts", "kotlin", "gradle"]),
    ("java", &["java"]),
    ("swift", &["swift"]),
    ("c", &["c", "h"]),
    ("cpp", &["cpp", "cc", "cxx", "hpp", "hh", "c++"]),
    ("cs", &["cs", "csharp", "c#"]),
    ("rb", &["rb", "ruby", "gemfile", "rakefile"]),
    ("php", &["php"]),
    ("html", &["html", "htm", "vue", "svelte"]),
    ("xml", &["xml", "svg", "plist"]),
    ("css", &["css"]),
    ("scss", &["scss", "less", "sass"]),
    ("md", &["md", "markdown", "mdx"]),
    ("diff", &["diff", "patch"]),
    ("dockerfile", &["dockerfile", "docker", "containerfile"]),
    ("makefile", &["makefile", "make", "mk"]),
    (
        "ini",
        &["ini", "cfg", "conf", "properties", "editorconfig", "gitconfig"],
    ),
    ("env", &["env", "dotenv"]),
];

fn by_alias(name: &str) -> Option<&'static str> {
    ALIASES
        .iter()
        .find(|(_, names)| names.contains(&name))
        .map(|(id, _)| *id)
}

// The language id of a fence tag ("typescript") or a file path ("src/a.ts", "Dockerfile", ".env.local").
pub fn code_lang(tag_or_path: &str) -> Option<&'static str> {
    let lower = tag_or_path.trim().to_lowercase();
    let name = lower.rsplit('/').next().unwrap_or_default();
    if name.is_empty() {
        return None;
    }
    if name == ".env" || name.starts_with(".env.") {
        return Some("env");
    }
    if let Some(id) = by_alias(name) {
        return Some(id);
    }
    let (base, ext) = name.rsplit_once('.')?;
    if base == "dockerfile" || base == "makefile" {
        return by_alias(base);
    }
    by_alias(ext)
}

// The tree-sitter grammar gpui-component highlights a language id with; "text" where it has none.
pub fn grammar(id: Option<&str>) -> &'static str {
    match id {
        Some("ts") => "typescript",
        Some("tsx") => "tsx",
        Some("js" | "jsx") => "javascript",
        Some("py") => "python",
        Some("json") => "json",
        Some("yaml") => "yaml",
        Some("toml") => "toml",
        Some("sh" | "env") => "bash",
        Some("sql") => "sql",
        Some("go") => "go",
        Some("rs") => "rust",
        Some("kt") => "kotlin",
        Some("java") => "java",
        Some("swift") => "swift",
        Some("c") => "c",
        Some("cpp") => "cpp",
        Some("cs") => "csharp",
        Some("rb") => "ruby",
        Some("php") => "php",
        Some("html" | "xml") => "html",
        Some("css" | "scss") => "css",
        Some("md") => "markdown",
        Some("diff") => "diff",
        Some("makefile") => "make",
        _ => "text",
    }
}

static GO_TO: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\s*:?\s*(\d+)\s*(?:[:,]\s*(\d+)\s*)?$").unwrap());

// `line` or `line:col` (1-based), the line kept inside the file's `lines`.
pub fn parse_go_to(text: &str, lines: usize) -> Option<(usize, usize)> {
    let m = GO_TO.captures(text)?;
    let num = |i: usize| m.get(i).and_then(|g| g.as_str().parse::<usize>().ok());
    let line = num(1).unwrap_or(usize::MAX).clamp(1, lines.max(1));
    Some((line, num(2).unwrap_or(1).max(1)))
}

use crate::diff::DiffMode;
use crate::workspace::files::moved_path;

// One editor group's tabs, the shown one by index.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Tabs {
    pub files: Vec<String>,
    pub active: Option<usize>,
    // The shown file as a diff against HEAD instead of the editor.
    pub diff: Option<DiffMode>,
    // The preview tab, shown in italics: the next preview open replaces it, an open, double click or edit keeps it.
    pub preview: Option<String>,
    // Markdown and CSV files this group shows as source instead of rendered.
    pub source: Vec<String>,
}

impl Tabs {
    pub fn shown(&self) -> Option<&str> {
        self.active.and_then(|i| self.files.get(i)).map(String::as_str)
    }

    // Shows the file, as a new tab after the shown one when it is not open yet.
    pub fn open(&mut self, path: &str) {
        let i = match self.files.iter().position(|f| f == path) {
            Some(i) => i,
            None => {
                let at = self.active.map_or(self.files.len(), |a| a + 1);
                self.files.insert(at, path.to_owned());
                at
            }
        };
        self.active = Some(i);
    }

    // Opens the file as the preview tab, in place of the old preview, which it returns.
    pub fn open_preview(&mut self, path: &str) -> Option<String> {
        if let Some(i) = self.files.iter().position(|f| f == path) {
            self.active = Some(i);
            return None;
        }
        let old = self.preview.replace(path.to_owned());
        match old.as_ref().and_then(|o| self.files.iter().position(|f| f == o)) {
            Some(i) => {
                self.files[i] = path.to_owned();
                self.active = Some(i);
            }
            None => self.open(path),
        }
        old
    }

    pub fn pin(&mut self, path: &str) {
        if self.preview.as_deref() == Some(path) {
            self.preview = None;
        }
    }

    pub fn shows_source(&self, path: &str) -> bool {
        !(is_doc(path) || super::csv::is_table(path)) || self.source.iter().any(|f| f == path)
    }

    pub fn show_source(&mut self, path: &str) {
        if !self.shows_source(path) {
            self.source.push(path.to_owned());
        }
    }

    pub fn toggle_source(&mut self, path: &str) {
        match self.source.iter().position(|f| f == path) {
            Some(i) => {
                self.source.remove(i);
            }
            None => self.source.push(path.to_owned()),
        }
    }

    // Follows a file, or the files of a folder, moved from `from` to `to`.
    pub fn moved(&mut self, from: &str, to: &str) {
        for p in self.files.iter_mut().chain(&mut self.source).chain(&mut self.preview) {
            if let Some(new) = moved_path(p, from, to) {
                *p = new;
            }
        }
    }

    // Closing the shown file shows its right neighbour, else its left one.
    pub fn close(&mut self, path: &str) {
        let Some(i) = self.files.iter().position(|f| f == path) else {
            return;
        };
        self.files.remove(i);
        self.pin(path);
        self.active = match self.active {
            _ if self.files.is_empty() => None,
            Some(a) if a == i => Some(i.min(self.files.len() - 1)),
            Some(a) if a > i => Some(a - 1),
            a => a,
        };
    }
}

// For each tab, the folders that tell it from other tabs with the same file name; empty where the name is enough.
pub fn tab_folders(files: &[String]) -> Vec<String> {
    let name = |p: &str| p.rsplit('/').next().unwrap_or(p).to_owned();
    // The path's end with `n` folders before the name.
    let end = |p: &str, n: usize| {
        let from = p.rmatch_indices('/').nth(n).map_or(0, |(i, _)| i + 1);
        p[from..].to_owned()
    };
    let folders = |p: &String| {
        let same: Vec<&String> = files.iter().filter(|f| *f != p && name(f) == name(p)).collect();
        let deep = p.matches('/').count();
        let n = (0..=deep).find(|&n| same.iter().all(|f| end(f, n) != end(p, n)));
        let tail = end(p, n.unwrap_or(deep));
        tail.rsplit_once('/').map_or(String::new(), |(dir, _)| dir.to_owned())
    };
    files.iter().map(folders).collect()
}

// The line over a file that changed on disk under unsaved text.
pub fn meanwhile_text(who: Option<&str>) -> String {
    match who {
        Some(who) => format!("{who} changed this file while you were writing"),
        None => "This file changed on disk while you were writing".into(),
    }
}

// What the page with both texts says over them. Without a changed line only the line ends differ.
pub fn differs_text(places: usize, who: Option<&str>, at: Option<&str>) -> String {
    let count = match places {
        0 => "Only the line ends differ".into(),
        1 => "1 place differs".into(),
        n => format!("{n} places differ"),
    };
    let new = who.map_or("the new text".into(), |who| format!("what {who} wrote"));
    let at = at.map_or(String::new(), |at| format!(" at {at}"));
    format!("{count}. Red is what you wrote. Green is {new}{at}.")
}

pub fn picked_text(kept_mine: bool) -> &'static str {
    if kept_mine {
        "Your text is in the file now"
    } else {
        "The new text took the place of yours"
    }
}

// The one span where two texts differ: its bytes in `old`, and what replaces them.
pub fn changed_span<'a>(old: &str, new: &'a str) -> (std::ops::Range<usize>, &'a str) {
    let same = |(a, b): &(char, char)| a == b;
    let head: usize = (old.chars().zip(new.chars()))
        .take_while(same)
        .map(|(c, _)| c.len_utf8())
        .sum();
    let tail: usize = (old[head..].chars().rev().zip(new[head..].chars().rev()))
        .take_while(same)
        .map(|(c, _)| c.len_utf8())
        .sum();
    (head..old.len() - tail, &new[head..new.len() - tail])
}

// Where a 0-based line and column (in UTF-16 units) of `old` are in `new`, a text read again from disk.
pub fn moved_caret(old: &str, new: &str, (line, col): (usize, usize)) -> (usize, usize) {
    let (a, b): (Vec<&str>, Vec<&str>) = (old.split('\n').collect(), new.split('\n').collect());
    let head = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let tail = (a[head..].iter().rev().zip(b[head..].iter().rev()))
        .take_while(|(x, y)| x == y)
        .count();
    let line = if line >= head && line >= a.len() - tail {
        line + b.len() - a.len()
    } else {
        line.min(b.len() - 1)
    };
    (line, col.min(b[line].trim_end_matches('\r').encode_utf16().count()))
}

// A Markdown file, which opens rendered.
pub fn is_doc(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    [".md", ".markdown", ".mdx"].iter().any(|e| lower.ends_with(e))
}
