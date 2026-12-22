// The editor's highlight colours, the `syn_*` colours of the theme, mapped from the lezer classes web colours onto the
// tree-sitter capture names gpui-component's queries use. Calls and plain names stay in the text colour, as on web.
// A few query rules are renamed so definitions, literals and Rust attributes land on the class web gives them;
// "label" carries web's definition colour.
use std::sync::Arc;

use gpui_kit::Hsla;
use gpui_kit::component::highlighter::{HighlightTheme, LanguageRegistry};
use serde_json::{Value, json};

use crate::theme::{Colors, hex};

fn theme_json(c: &Colors, dark: bool) -> Value {
    let color = |h: Hsla| json!({ "color": hex(h) });
    let italic = |h: Hsla| json!({ "color": hex(h), "font_style": "italic" });
    json!({
        "name": if dark { "AgentView Dark" } else { "AgentView Light" },
        "appearance": if dark { "dark" } else { "light" },
        "style": {
            "editor.background": hex(c.surf_bg),
            "editor.foreground": hex(c.fg),
            "editor.gutter.background": hex(c.surf_bg),
            "editor.active_line.background": hex(c.current_line),
            "editor.line_number": hex(c.fg_muted),
            "editor.active_line_number": hex(c.fg),
            "editor.invisible": hex(c.fg_muted),
            "syntax": {
                "keyword": color(c.syn_keyword),
                "string": color(c.syn_string),
                "string.special": color(c.syn_string),
                "string.special.symbol": color(c.syn_string),
                "string.escape": color(c.fg_muted),
                "string.regex": color(c.fg_muted),
                "operator": color(c.fg_muted),
                "link_text": color(c.fg_muted),
                "link_uri": color(c.fg_muted),
                "number": color(c.syn_number),
                "boolean": color(c.syn_number),
                "comment": italic(c.fg_muted),
                "comment.doc": italic(c.fg_muted),
                "preproc": italic(c.fg_muted),
                "type": color(c.syn_type),
                "enum": color(c.syn_type),
                "constructor": color(c.syn_type),
                "property": color(c.syn_property),
                "title": { "color": hex(c.syn_property), "font_weight": 700 },
                "label": color(c.syn_definition),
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

pub fn highlight_theme(c: &Colors, dark: bool) -> Arc<HighlightTheme> {
    Arc::new(serde_json::from_value(theme_json(c, dark)).expect("the highlight theme parses"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::theme::tokens;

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
    fn both_themes_parse_with_our_colours() {
        for (c, dark) in [(tokens::dark(), true), (tokens::light(), false)] {
            let t = highlight_theme(&c, dark);
            let color = |name: &str| t.style(name).and_then(|s| s.color);
            assert_eq!(color("keyword"), Some(c.syn_keyword));
            assert_eq!(color("string"), Some(c.syn_string));
            assert_eq!(color("comment"), Some(c.fg_muted));
            assert!(t.style("function").is_none());
            assert!(t.style("constant").is_none());
            assert!(t.style("number").is_some());
        }
    }
}
