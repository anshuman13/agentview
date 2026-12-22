use std::collections::HashSet;

use super::examples::EXAMPLES;
use super::guides::{Example, GUIDES, Part, parse_guide};
use super::rules::{filter, guide_link, step};
use super::{COMPONENTS, HELPERS, nav};
use crate::theme::hex;

#[test]
fn guide_parts_pair_do_and_dont() {
    let src = "# Title\n\nIntro\n\n```do\nexample: one-primary\n```\n\n```dont\nToo many words here\n```\nAfter\n";
    assert_eq!(
        parse_guide(src),
        vec![
            Part::Md("Intro\n\n".into()),
            Part::Pair {
                good: Example::Id("one-primary".into()),
                bad: Example::Text("Too many words here".into()),
            },
            Part::Md("After\n".into()),
        ]
    );
}

#[test]
fn guide_drops_a_lone_dont_and_mid_line_fences() {
    let src = "# T\n```dont\nx\n```\ntext ```do\ny\n```\n";
    assert_eq!(parse_guide(src), vec![Part::Md("text ```do\ny\n```\n".into())]);
}

#[test]
fn every_guide_parses_into_pairs() {
    for g in &GUIDES {
        let parts = parse_guide(g.source);
        let pairs = parts.iter().filter(|p| matches!(p, Part::Pair { .. })).count();
        let fences = g.source.matches("\n```dont\n").count();
        assert_eq!(pairs, fences, "{}", g.slug);
        assert!(
            parts.iter().all(|p| !matches!(p, Part::Md(t) if t.contains("```do\n"))),
            "{}",
            g.slug
        );
    }
}

#[test]
fn every_example_has_a_drawing() {
    let mut named = HashSet::new();
    for g in &GUIDES {
        for p in parse_guide(g.source) {
            if let Part::Pair { good, bad } = p {
                named.extend([good, bad].into_iter().filter_map(|e| match e {
                    Example::Id(id) => Some(id),
                    Example::Text(_) => None,
                }));
            }
        }
    }
    let drawn: HashSet<String> = EXAMPLES.iter().map(|(id, _)| id.to_string()).collect();
    assert_eq!(named, drawn);
}

#[test]
fn nav_slugs_are_unique() {
    let slugs: Vec<_> = nav()
        .into_iter()
        .flat_map(|(_, p)| p.into_iter().map(|p| p.slug))
        .collect();
    assert_eq!(slugs.len(), slugs.iter().collect::<HashSet<_>>().len());
    assert_eq!(slugs.len(), GUIDES.len() + 4 + COMPONENTS.len() + HELPERS.len());
}

#[test]
fn hex_shows_alpha_only_when_see_through() {
    assert_eq!(hex(gpui_kit::rgb(0x191919).into()), "#191919");
    assert_eq!(hex(gpui_kit::rgba(0x79797966).into()), "#79797966");
}

#[test]
fn every_kit_piece_has_a_page_and_a_demo() {
    let demos = include_str!("demos.rs");
    let pieces: Vec<&str> = COMPONENTS.iter().flat_map(|k| k.pieces).copied().collect();
    let kit: Vec<&str> = include_str!("../theme/kit.rs")
        .lines()
        .filter_map(|l| l.strip_prefix("pub fn ")?.split(['(', '<']).next())
        .collect();
    assert!(kit.len() > 20, "kit.rs was not read as expected");
    for name in &kit {
        let path = format!("kit::{name}");
        assert!(pieces.contains(&path.as_str()), "{path} is on no component page");
        assert!(demos.contains(&format!("{path}(")), "{path} has no demo");
    }
    assert_eq!(
        pieces.len(),
        kit.len(),
        "a component page names a piece the kit does not have"
    );
}

#[test]
fn search_matches_names_and_drops_empty_groups() {
    let names = |q: &str| -> Vec<(&str, Vec<&str>)> {
        filter(nav(), q)
            .into_iter()
            .map(|(l, p)| (l, p.into_iter().map(|p| p.slug).collect()))
            .collect()
    };
    assert_eq!(names("LAYOUT"), vec![("Guidelines", vec!["layout"])]);
    assert_eq!(names("chip pill"), vec![("Components", vec!["pill"])]);
    assert_eq!(names("  ").len(), nav().len());
    assert!(names("zzz").is_empty());
}

#[test]
fn keys_stop_at_the_ends() {
    let rows = ["", "a", "b"];
    assert_eq!(step(&rows, Some(""), true), Some("a"));
    assert_eq!(step(&rows, Some("b"), true), Some("b"));
    assert_eq!(step(&rows, Some(""), false), Some(""));
    assert_eq!(step(&rows, Some("gone"), true), Some(""));
    assert_eq!(step(&[], Some("a"), true), None);
}

#[test]
fn links_between_guides_open_their_page() {
    assert_eq!(guide_link("layout.md"), Some("layout"));
    assert_eq!(guide_link("voice.md#errors"), Some("voice"));
    assert_eq!(guide_link("../design-system.md#type"), None);
    assert_eq!(guide_link("https://example.com"), None);
}
