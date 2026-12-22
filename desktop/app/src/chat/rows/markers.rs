// The lines a build's agent writes for the server, which a reply shows without: a last "ROUND: done Fixed it" and
// "Task 4: 1a2b3c4". The server and the phone take off the first (`shared/fixtures/strip-round.json`); only the desktop
// takes off the second, since the server reads each task's commits from it.
use std::borrow::Cow;
use std::sync::LazyLock;

use regex::Regex;

// Only commits after the colon: "Task 4: it only measures" is a sentence.
static COMMITS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?im)^[^\w\n]*Task \d+[^\w\n]*:[^\w\n]*[0-9a-f]{7,40}(?:(?:[^\w\n]|\band\b)+[0-9a-f]{7,40})*[^\w\n]*$")
        .expect("pattern")
});

// A reply as the chat shows it.
pub fn said(text: &str) -> Cow<'_, str> {
    match without_commits(text) {
        Cow::Borrowed(text) => Cow::Borrowed(without_round(text)),
        Cow::Owned(text) => Cow::Owned(without_round(&text).to_owned()),
    }
}

// The words of a ROUND line stay when the reply says nothing else and the round is done.
fn without_round(text: &str) -> &str {
    let (rest, round) = split_round(text);
    if rest.trim().is_empty() { done(round) } else { rest }
}

// The reply before its last line when that is the ROUND line, and what the line says.
fn split_round(text: &str) -> (&str, &str) {
    let all = text.trim_end();
    let at = all.rfind('\n').map_or(0, |i| i + 1);
    let line = all[at..].trim_start_matches([' ', '\t']);
    match line.split_at_checked("ROUND:".len()) {
        Some((mark, round)) if mark.eq_ignore_ascii_case("ROUND:") => (all[..at].trim_end(), round.trim()),
        _ => (text, ""),
    }
}

fn done(round: &str) -> &str {
    match round.split_at_checked("done".len()) {
        Some((word, rest)) if word.eq_ignore_ascii_case("done") && !rest.starts_with(char::is_alphanumeric) => {
            rest.trim_start_matches(|c: char| c == ':' || c == '-' || c.is_whitespace())
        }
        _ => "",
    }
}

fn without_commits(text: &str) -> Cow<'_, str> {
    if !COMMITS.is_match(text) {
        return Cow::Borrowed(text);
    }
    let mut code = false;
    let kept: Vec<&str> = text
        .split('\n')
        .filter(|line| {
            if line.trim_start().starts_with("```") {
                code = !code;
            }
            code || !COMMITS.is_match(line)
        })
        .collect();
    Cow::Owned(kept.join("\n").trim_end().to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_round_line_goes_as_the_shared_list_says() {
        #[derive(serde::Deserialize)]
        struct Case {
            name: String,
            text: String,
            expected: String,
        }
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/strip-round.json");
        let cases: Vec<Case> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in cases {
            assert_eq!(split_round(&c.text).0, c.expected, "{}", c.name);
        }
    }

    #[test]
    fn the_words_of_a_done_round_stay_when_nothing_else_was_said() {
        assert_eq!(said("ROUND: done Fixed the header"), "Fixed the header");
        assert_eq!(
            said("Task 4: 1a2b3c4\nROUND: done Fixed the header"),
            "Fixed the header"
        );
        assert_eq!(said("It draws.\nROUND: done Fixed the header"), "It draws.");
        assert_eq!(said("ROUND: progress Half way"), "");
        assert_eq!(said("ROUND: nothing"), "");
    }

    #[test]
    fn a_tasks_commits_go_and_a_sentence_about_it_stays() {
        let reply = "Both are in.\n\nTask 4: 1a2b3c4\n- **Task 12:** `5d6e7f8`, 9a0b1c2 and 3d4e5f6\nROUND: done Both";
        assert_eq!(said(reply), "Both are in.");
        for sentence in [
            "Task 4: it only measures, so it has no commit.",
            "Task 4: 1a2b3c4 broke the header.",
            "The commit of Task 4: 1a2b3c4",
            "```\nTask 4: 1a2b3c4\n```",
        ] {
            assert_eq!(said(sentence), sentence);
        }
    }
}
