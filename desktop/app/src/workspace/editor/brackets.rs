// Bracket pair colours as web's bracketColors.ts: (), [] and {} coloured by nesting depth, three colours cycling,
// brackets inside strings and comments left alone. Web reads the syntax tree; this scans the text with the
// language's comment and string rules.

pub const DEPTHS: usize = 3;

struct Rules {
    line: &'static [&'static str],
    block: bool,
    quotes: &'static [u8],
    // Rust: a quote opens a char literal only when it closes within a few bytes, else it is a lifetime.
    char_quote: bool,
}

fn rules(lang: &str) -> Option<Rules> {
    let c_like = Rules {
        line: &["//"],
        block: true,
        quotes: b"\"'`",
        char_quote: false,
    };
    Some(match lang {
        "rs" => Rules {
            quotes: b"\"",
            char_quote: true,
            ..c_like
        },
        "ts" | "tsx" | "js" | "jsx" | "go" | "java" | "kt" | "swift" | "c" | "cpp" | "cs" | "php" | "css" => c_like,
        "json" => Rules {
            quotes: b"\"",
            ..c_like
        },
        "py" | "sh" | "env" | "yaml" | "toml" | "rb" | "makefile" => Rules {
            line: &["#"],
            block: false,
            quotes: b"\"'",
            char_quote: false,
        },
        "sql" => Rules {
            line: &["--"],
            block: true,
            quotes: b"'\"",
            char_quote: false,
        },
        _ => return None,
    })
}

// The byte offset and depth (0 to DEPTHS - 1) of every bracket outside strings and comments.
pub fn bracket_depths(text: &str, lang: &str) -> Vec<(usize, usize)> {
    let Some(r) = rules(lang) else {
        return Vec::new();
    };
    let b = text.as_bytes();
    let mut out = Vec::new();
    let mut depth = 0usize;
    let mut i = 0;
    while i < b.len() {
        let rest = &b[i..];
        if r.line.iter().any(|p| rest.starts_with(p.as_bytes())) {
            i += rest.iter().position(|&c| c == b'\n').unwrap_or(rest.len());
            continue;
        }
        if r.block && rest.starts_with(b"/*") {
            i += 2 + b[i + 2..]
                .windows(2)
                .position(|w| w == b"*/")
                .map_or(b.len() - i - 2, |p| p + 2);
            continue;
        }
        let c = b[i];
        if r.char_quote && c == b'\'' {
            let close = if rest.get(1) == Some(&b'\\') { 3 } else { 2 };
            if rest.get(close) == Some(&b'\'') {
                i += close + 1;
                continue;
            }
        }
        if r.quotes.contains(&c) {
            let triple = rest.len() >= 3 && rest[1] == c && rest[2] == c;
            let fence: &[u8] = if triple { &rest[..3] } else { &rest[..1] };
            let mut j = i + fence.len();
            while j < b.len() && !b[j..].starts_with(fence) {
                j += if b[j] == b'\\' { 2 } else { 1 };
            }
            i = (j + fence.len()).min(b.len());
            continue;
        }
        match c {
            b'(' | b'[' | b'{' => {
                out.push((i, depth % DEPTHS));
                depth += 1;
            }
            b')' | b']' | b'}' => {
                depth = depth.saturating_sub(1);
                out.push((i, depth % DEPTHS));
            }
            _ => {}
        }
        i += 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn depths(text: &str, lang: &str) -> Vec<usize> {
        bracket_depths(text, lang).into_iter().map(|(_, d)| d).collect()
    }

    #[test]
    fn brackets_cycle_three_depths_and_close_at_their_opening_depth() {
        assert_eq!(depths("f(a[{b}])", "ts"), [0, 1, 2, 2, 1, 0]);
        assert_eq!(depths("((((x))))", "rs"), [0, 1, 2, 0, 0, 2, 1, 0]);
    }

    #[test]
    fn brackets_in_strings_and_comments_are_skipped() {
        assert_eq!(depths("f(\"(\") // )\n/* { */ g()", "ts"), [0, 0, 0, 0]);
        assert_eq!(depths("x = '(' # )\n[1]", "py"), [0, 0]);
        assert_eq!(depths("s = \"\"\"(\"\"\" + f()", "py"), [0, 0]);
        assert_eq!(depths("a(\"\\\")\")", "ts"), [0, 0]);
    }

    #[test]
    fn rust_lifetimes_are_not_strings_but_chars_are() {
        assert_eq!(depths("fn f<'a>(x: &'a str) { '(' }", "rs"), [0, 0, 0, 0]);
        assert_eq!(depths("'\\'' (", "rs"), [0]);
    }

    #[test]
    fn a_language_without_rules_has_no_brackets() {
        assert!(bracket_depths("(a)", "md").is_empty());
    }
}
