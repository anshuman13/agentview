// The Explorer's Outline: the shown file's symbols. TypeScript and Python come from the server's navtree, Markdown
// from its headings, Rust and other files from a scan of their declaration lines.

#[derive(Debug, Clone, PartialEq)]
pub struct Symbol {
    pub name: String,
    // A codicon name for the kind.
    pub icon: &'static str,
    // 1-based.
    pub line: usize,
    pub depth: usize,
}

pub fn markdown(text: &str) -> Vec<Symbol> {
    let mut out = vec![];
    let mut fence = false;
    for (i, line) in text.lines().enumerate() {
        let t = line.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            fence = !fence;
            continue;
        }
        if fence {
            continue;
        }
        let level = t.bytes().take_while(|&b| b == b'#').count();
        if (1..=6).contains(&level) && t[level..].starts_with(' ') {
            out.push(Symbol {
                name: t[level..].trim().trim_end_matches('#').trim().to_owned(),
                icon: "symbol-string",
                line: i + 1,
                depth: level - 1,
            });
        }
    }
    out
}

// Declarations by their leading keyword, nested by indentation (4 spaces or a tab a level).
pub fn scan(text: &str) -> Vec<Symbol> {
    const KINDS: &[(&str, &str)] = &[
        ("fn ", "symbol-method"),
        ("struct ", "symbol-structure"),
        ("enum ", "symbol-enum"),
        ("trait ", "symbol-interface"),
        ("impl ", "symbol-class"),
        ("impl<", "symbol-class"),
        ("mod ", "symbol-namespace"),
        ("const ", "symbol-constant"),
        ("static ", "symbol-constant"),
        ("type ", "symbol-interface"),
        ("macro_rules! ", "symbol-method"),
        ("func ", "symbol-method"),
        ("def ", "symbol-method"),
        ("class ", "symbol-class"),
        ("function ", "symbol-method"),
        ("interface ", "symbol-interface"),
    ];
    const PREFIXES: &[&str] = &[
        "pub(crate) ",
        "pub(super) ",
        "pub ",
        "async ",
        "unsafe ",
        "export ",
        "default ",
    ];
    let mut out = vec![];
    for (i, line) in text.lines().enumerate() {
        let indent: usize = line
            .chars()
            .take_while(|c| c.is_whitespace())
            .map(|c| if c == '\t' { 4 } else { 1 })
            .sum();
        let mut t = line.trim_start();
        while let Some(p) = PREFIXES.iter().find(|p| t.starts_with(**p)) {
            t = &t[p.len()..];
        }
        let Some((kw, icon)) = KINDS.iter().find(|(k, _)| t.starts_with(k)) else {
            continue;
        };
        let rest = &t[kw.len()..];
        let name: String = if kw.starts_with("impl") {
            let head = rest.split('{').next().unwrap_or(rest).trim();
            let head = if *kw == "impl<" {
                head.split_once('>').map_or(head, |(_, h)| h.trim())
            } else {
                head
            };
            head.split(" where").next().unwrap_or(head).trim().to_owned()
        } else {
            rest.chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect()
        };
        if name.is_empty() {
            continue;
        }
        out.push(Symbol {
            name,
            icon,
            line: i + 1,
            depth: indent / 4,
        });
    }
    out
}

// The codicon for a tsserver or pyright symbol kind.
pub fn kind_icon(kind: &str) -> &'static str {
    match kind {
        "class" | "local class" => "symbol-class",
        "interface" => "symbol-interface",
        "enum" => "symbol-enum",
        "enum member" => "symbol-enum-member",
        "module" | "namespace" => "symbol-namespace",
        "method" | "function" | "local function" | "constructor" | "getter" | "setter" => "symbol-method",
        "property" | "member" => "symbol-field",
        "type" | "type parameter" => "symbol-interface",
        "const" => "symbol-constant",
        _ => "symbol-variable",
    }
}

pub fn has_markdown(path: &str) -> bool {
    path.ends_with(".md") || path.ends_with(".mdx")
}
