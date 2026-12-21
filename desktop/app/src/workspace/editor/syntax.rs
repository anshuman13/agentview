// The editor's highlight colours from web's --syn-* tokens, mapped from the lezer classes web colours onto the
// tree-sitter capture names gpui-component's queries use. Calls and plain names stay in the text colour, as on web.
// A few query rules are renamed so definitions, literals and Rust attributes land on the class web gives them;
// "label" carries web's definition colour.
use std::sync::Arc;

use gpui_kit::component::highlighter::{HighlightTheme, LanguageRegistry};
use serde_json::{Value, json};

struct Syn {
    fg: &'static str,
    bg: &'static str,
    current: &'static str,
    muted: &'static str,
    keyword: &'static str,
    string: &'static str,
    number: &'static str,
    kind: &'static str,
    property: &'static str,
    definition: &'static str,
}

const DARK: Syn = Syn {
    fg: "#efefef",
    bg: "#191919",
    current: "#292929",
    muted: "#aaaaaa",
    keyword: "#cc7bf4",
    string: "#9be963",
    number: "#ff9d5c",
    kind: "#e0b94d",
    property: "#d97cf0",
    definition: "#70b8ff",
};

const LIGHT: Syn = Syn {
    fg: "#191919",
    bg: "#ffffff",
    current: "#f0f0f0",
    muted: "#616161",
    keyword: "#7633e4",
    string: "#008000",
    number: "#b42f00",
    kind: "#766100",
    property: "#a1309c",
    definition: "#0051c2",
};

fn theme_json(dark: bool) -> Value {
    let s = if dark { DARK } else { LIGHT };
    let color = |c: &str| json!({ "color": c });
    let italic = |c: &str| json!({ "color": c, "font_style": "italic" });
    json!({
        "name": if dark { "AgentView Dark" } else { "AgentView Light" },
        "appearance": if dark { "dark" } else { "light" },
        "style": {
            "editor.background": s.bg,
            "editor.foreground": s.fg,
            "editor.gutter.background": s.bg,
            "editor.active_line.background": s.current,
            "editor.line_number": s.muted,
            "editor.active_line_number": s.fg,
            "editor.invisible": s.muted,
            "syntax": {
                "keyword": color(s.keyword),
                "string": color(s.string),
                "string.special": color(s.string),
                "string.special.symbol": color(s.string),
                "string.escape": color(s.muted),
                "string.regex": color(s.muted),
                "operator": color(s.muted),
                "link_text": color(s.muted),
                "link_uri": color(s.muted),
                "number": color(s.number),
                "boolean": color(s.number),
                "comment": italic(s.muted),
                "comment.doc": italic(s.muted),
                "preproc": italic(s.muted),
                "type": color(s.kind),
                "enum": color(s.kind),
                "constructor": color(s.kind),
                "property": color(s.property),
                "title": { "color": s.property, "font_weight": 700 },
                "label": color(s.definition),
                "emphasis": { "font_style": "italic" },
                "emphasis.strong": { "font_weight": 700 },
            },
        },
    })
}

const JS: &[&str] = &["javascript", "typescript", "tsx"];

// (languages, query text, replacement)
const PATCHES: &[(&[&str], &str, &str)] = &[
    (&["rust"], "_literal) @constant.builtin", "_literal) @number"),
    (
        &["rust"],
        "(function_item (identifier) @function)",
        "(function_item (identifier) @label)",
    ),
    (
        &["rust"],
        "(function_signature_item (identifier) @function)",
        "(function_signature_item (identifier) @label)",
    ),
    (&["rust"], "@function.macro", "@label"),
    (&["rust"], "_item) @attribute", "_item) @preproc"),
    (JS, "] @constant.builtin", "] @number"),
    (
        JS,
        "(function_declaration\n  name: (identifier) @function)",
        "(function_declaration\n  name: (identifier) @label)",
    ),
    (
        JS,
        "(function_expression\n  name: (identifier) @function)",
        "(function_expression\n  name: (identifier) @label)",
    ),
    (
        JS,
        "(method_definition\n  name: (property_identifier) @function.method)",
        "(method_definition\n  name: (property_identifier) @label)",
    ),
    (
        JS,
        "(variable_declarator\n  name: (identifier) @function\n",
        "(variable_declarator\n  name: (identifier) @label\n",
    ),
    (
        JS,
        "    property: (property_identifier) @function.method))",
        "    property: (property_identifier) @property))",
    ),
];

// Applies the query patches to the registered grammars; the count of (language, patch) pairs that matched.
pub fn tune_grammars() -> usize {
    let registry = LanguageRegistry::singleton();
    let mut applied = 0;
    for name in ["rust", "javascript", "typescript", "tsx"] {
        let Some(mut config) = registry.language(name) else {
            continue;
        };
        let mut text = config.highlights.to_string();
        for (langs, from, to) in PATCHES {
            if langs.contains(&name) && text.contains(from) {
                text = text.replace(from, to);
                applied += 1;
            }
        }
        config.highlights = text.into();
        registry.register(name, &config);
    }
    applied
}

pub fn highlight_theme(dark: bool) -> Arc<HighlightTheme> {
    Arc::new(serde_json::from_value(theme_json(dark)).expect("the highlight theme parses"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_query_patch_still_finds_its_rule() {
        let registry = LanguageRegistry::singleton();
        for (langs, from, _) in PATCHES {
            let found = langs
                .iter()
                .any(|l| registry.language(l).is_some_and(|c| c.highlights.contains(from)));
            assert!(found, "no grammar has {from:?}");
        }
    }

    #[test]
    fn both_themes_parse_with_the_web_keyword_colour() {
        for dark in [true, false] {
            let t = highlight_theme(dark);
            let want = if dark { DARK.keyword } else { LIGHT.keyword };
            let got = t.style("keyword").and_then(|s| s.color).unwrap();
            assert_eq!(got, gpui_kit::rgb(u32::from_str_radix(&want[1..], 16).unwrap()).into());
            assert!(t.style("function").is_none());
            assert!(t.style("constant").is_none());
            assert!(t.style("number").is_some());
        }
    }
}
