// What never goes into the wiki or memory: a port of `shared/wiki/neverStore.ts`, checked by
// `shared/fixtures/never-store.json`.
use std::sync::LazyLock;

use regex::Regex;

const PASS: &str = "(?:password|passwd|passphrase|passord|pwd)";
const KEY: &str = "(?:secret|token|(?:api|access|private)[ _-]?key)";
const Q: &str = "[\"'`]?";
const VALUE: &str = r#"[^\s"'`=<>$*%{(\[][^\s"'`]"#;

const ACCESS_KEYS: [&str; 15] = [
    r"sk-[A-Za-z0-9_-]{20,}",
    r"[rs]k_(?:live|test)_[A-Za-z0-9]{10,}",
    r"gh[oprsu]_[A-Za-z0-9]{20,}",
    r"github_pat_[A-Za-z0-9_]{20,}",
    r"glpat-[A-Za-z0-9_-]{20,}",
    r"xox[a-z]-[A-Za-z0-9-]{10,}",
    r"xapp-[A-Za-z0-9-]{10,}",
    r"(?:AKIA|ASIA)[A-Z0-9]{16}",
    r"AIza[A-Za-z0-9_-]{30,}",
    r"ya29\.[A-Za-z0-9_-]{20,}",
    r"npm_[A-Za-z0-9]{30,}",
    r"hf_[A-Za-z0-9]{30,}",
    r"lin_api_[A-Za-z0-9]{20,}",
    r"SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}",
    r"hooks\.slack\.com/services/[A-Z0-9]+/[A-Z0-9]+/[A-Za-z0-9]+",
];

fn re(pattern: &str) -> Regex {
    Regex::new(pattern).unwrap()
}

static SHAPES: LazyLock<[(&str, Regex); 6]> = LazyLock::new(|| {
    [
        ("a private key", re("-----BEGIN [A-Z0-9 ]*PRIVATE KEY")),
        (
            "a sign-in token",
            re(r"(?:^|[^A-Za-z0-9])eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}"),
        ),
        (
            "an access key",
            re(&format!("(?:^|[^A-Za-z0-9])(?:{})", ACCESS_KEYS.join("|"))),
        ),
        (
            "a login in a link",
            re(r"[A-Za-z][A-Za-z0-9+.-]*://[^\s/@:]*:[^\s/@]+@"),
        ),
        ("a password", re(&format!(r"(?i){PASS}{Q}\s*=\s*{Q}{VALUE}{{3,}}"))),
        ("a password", re(&format!(r"(?i){KEY}{Q}\s*=\s*{Q}{VALUE}{{7,}}"))),
    ]
});

// A value after the word itself: only one with letters and digits counts, so a rule about passwords passes.
static SAID: LazyLock<[Regex; 2]> = LazyLock::new(|| {
    [
        re(&format!(
            r#"(?i){PASS}{Q}(?:\s*:\s*|\s+(?:is|er)\s+){Q}([^\s"'`]{{6,}})"#
        )),
        re(&format!(
            r"(?i){KEY}{Q}(?:\s*:\s*|\s+(?:is|er)\s+|\s+){Q}([A-Za-z0-9_+=-]{{16,}})"
        )),
    ]
});
static CARD: LazyLock<Regex> = LazyLock::new(|| {
    re("(?:[3-6][0-9]{3}|2[2-7][0-9]{2})(?:(?:[ -][0-9]{4}){3}|[0-9]{9,15})|3[47][0-9]{2}[ -][0-9]{6}[ -][0-9]{5}")
});
static NATIONAL: LazyLock<Regex> = LazyLock::new(|| re("[0-9]{6}[ -]?[0-9]{5}"));
static EMAIL: LazyLock<Regex> = LazyLock::new(|| re(r"[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}"));

fn mixed(v: &str) -> bool {
    v.contains(|c: char| c.is_ascii_alphabetic()) && v.contains(|c: char| c.is_ascii_digit()) && !v.contains("://")
}

// The digits of each match that is not part of a longer word or number.
fn numbers(text: &str, re: &Regex) -> Vec<Vec<u32>> {
    let joined = |c: Option<char>| c.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_' || c == '+');
    re.find_iter(text)
        .filter(|m| !joined(text[..m.start()].chars().next_back()) && !joined(text[m.end()..].chars().next()))
        .map(|m| m.as_str().chars().filter_map(|c| c.to_digit(10)).collect())
        .collect()
}

fn luhn(d: &[u32]) -> bool {
    let sum: u32 = d
        .iter()
        .rev()
        .enumerate()
        .map(|(i, n)| if i % 2 == 0 { *n } else { n * 2 / 10 + n * 2 % 10 })
        .sum();
    sum.is_multiple_of(10)
}

// Both check digits of a Norwegian national id.
fn national_id(d: &[u32]) -> bool {
    let weights: [&[u32]; 2] = [&[3, 7, 6, 1, 8, 9, 4, 5, 2, 1], &[5, 4, 3, 2, 7, 6, 5, 4, 3, 2, 1]];
    weights
        .iter()
        .all(|w| w.iter().zip(d).map(|(a, b)| a * b).sum::<u32>().is_multiple_of(11))
}

// The kind of thing in the text that is never stored. The answer never repeats the text.
pub fn never_store(text: &str) -> Option<&'static str> {
    if let Some((kind, _)) = SHAPES.iter().find(|(_, re)| re.is_match(text)) {
        return Some(kind);
    }
    if SAID.iter().any(|re| re.captures_iter(text).any(|c| mixed(&c[1]))) {
        return Some("a password");
    }
    if numbers(text, &CARD).iter().any(|d| luhn(d)) {
        return Some("a card number");
    }
    if numbers(text, &NATIONAL).iter().any(|d| national_id(d)) {
        return Some("a national id number");
    }
    let email = EMAIL.find_iter(text).any(|m| !m.as_str().starts_with("git@"));
    email.then_some("an email address")
}
