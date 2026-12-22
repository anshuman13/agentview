// The latest Slack brief read as lines per channel.
use std::sync::LazyLock;

use regex::Regex;

// A link that only says where a line comes from: one in brackets, or one called "link".
static SOURCE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\s*(?:\(\[[^\]]*\]\([^)]*\)\)|\[link\]\([^)]*\))").unwrap());
static LINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[([^\]]*)\]\([^)]*\)").unwrap());
static URL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\]\((https?://[^)\s]+)\)").unwrap());

fn plain(line: &str) -> String {
    let line = SOURCE.replace_all(line, "");
    let line = LINK.replace_all(&line, "$1");
    line.replace("**", "").replace('`', "").trim().to_string()
}

// The id of the chat a Slack link leads to.
fn chat_id(text: &str) -> Option<&str> {
    let (_, rest) = text.split_once("/archives/")?;
    rest.split(['/', '?', '#', ')']).next().filter(|id| !id.is_empty())
}

// "**rollout**: text" as its name and text, and "**rollout**" alone. Other bold words are no name.
fn named(line: &str) -> Option<(&str, &str)> {
    let (name, rest) = line.strip_prefix("**")?.split_once("**")?;
    let is_name = rest.is_empty() || rest.starts_with(':') || name.ends_with(':');
    is_name.then(|| (name.trim_end_matches(':'), rest.trim_start_matches([':', ' '])))
}

#[derive(Debug, PartialEq)]
pub struct Line {
    pub text: String,
    // The message it is about.
    pub url: Option<String>,
}

// The brief's lines by channel, in the order the channels first come up. The channel is a heading with #, else the chat
// its link leads to, else the heading above it. `chats` has each chat's url and name.
pub fn by_channel(brief: &str, chats: &[(String, String)]) -> Vec<(String, Vec<Line>)> {
    let mut out: Vec<(String, Vec<Line>)> = Vec::new();
    let mut head = String::new();
    for line in brief.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let bullet = line.strip_prefix("- ").or_else(|| line.strip_prefix("* "));
        let said = match (bullet, named(line)) {
            (Some(said), _) => said.trim(),
            (None, Some((name, said))) => {
                head = name.to_string();
                said
            }
            (None, None) if line.starts_with('#') => {
                // "## Rollout" is a heading, "#rollout" a channel.
                head = plain(line.trim_start_matches('#').trim_start());
                if !line.trim_start_matches('#').starts_with(' ') {
                    head.insert(0, '#');
                }
                ""
            }
            (None, None) => line,
        };
        let of_chat = || {
            let id = chat_id(said)?;
            let chat = chats.iter().find(|(url, _)| chat_id(url) == Some(id))?;
            Some(chat.1.clone()).filter(|n| !n.is_empty())
        };
        let (own, said) = match named(said).filter(|_| bullet.is_some()) {
            Some((name, rest)) if !rest.is_empty() => (Some(name.to_string()), rest),
            _ => (None, said),
        };
        let name = own
            .or_else(|| Some(head.clone()).filter(|h| h.starts_with('#')))
            .or_else(of_chat)
            .unwrap_or_else(|| head.clone());
        let line = Line {
            text: plain(said),
            url: URL.captures(said).map(|c| c[1].to_string()),
        };
        if line.text.is_empty() {
            continue;
        }
        let name = name.trim_start_matches('#').to_string();
        match out.iter_mut().find(|c| c.0 == name) {
            Some(channel) => channel.1.push(line),
            None => out.push((name, vec![line])),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::{Line, by_channel};

    fn channels(brief: &str) -> Vec<(String, Vec<Line>)> {
        let chat = |id: &str, name: &str| (format!("https://slack.example.com/archives/{id}/p1"), name.to_string());
        by_channel(brief, &[chat("C1", "rollout"), chat("C2", "#stores")])
    }

    // The first line of each channel.
    fn lines(brief: &str) -> Vec<(String, String)> {
        let first = |(name, mut lines): (String, Vec<Line>)| (name, lines.remove(0).text);
        channels(brief).into_iter().map(first).collect()
    }

    fn pair(name: &str, said: &str) -> (String, String) {
        (name.into(), said.into())
    }

    #[test]
    fn a_heading_with_a_hash_names_the_channel() {
        let brief = "**#rollout**\n- **Twenty** percent start ([Ada](https://slack.example.com/archives/C2/p1))\n- More\n\n#stores\n- `main` is frozen\n**design**: two *new* icons";
        assert_eq!(
            lines(brief),
            [
                pair("rollout", "Twenty percent start"),
                pair("stores", "main is frozen"),
                pair("design", "two *new* icons"),
            ]
        );
    }

    #[test]
    fn else_the_link_does_and_then_the_heading() {
        let brief = "**Needs you**\n- Pick a date [link](https://slack.example.com/archives/C1/p7) Ada\n- Also [this](https://slack.example.com/archives/C1/p8)\n\n## Decided\n- Freeze on the 23rd [link](https://slack.example.com/archives/C9/p1)\n- **stores**: training moves\n- **Late** again [link](https://slack.example.com/archives/C2/p1)";
        assert_eq!(
            lines(brief),
            [
                pair("rollout", "Pick a date Ada"),
                pair("Decided", "Freeze on the 23rd"),
                pair("stores", "training moves"),
            ]
        );
        assert_eq!(lines("All quiet"), [pair("", "All quiet")]);
    }

    #[test]
    fn a_channel_that_comes_up_again_keeps_one_group() {
        let brief = "**Needs you**\n- Pick a date [link](https://slack.example.com/archives/C1/p7) Ada\n\n**Decided**\n- Training moves [link](https://slack.example.com/archives/C2/p1)\n- Start on a Monday [link](https://slack.example.com/archives/C1/p8)\n- Freeze on the 23rd";
        let got: Vec<(String, Vec<String>)> = channels(brief)
            .into_iter()
            .map(|(name, lines)| (name, lines.into_iter().map(|l| l.text).collect()))
            .collect();
        let group = |name: &str, lines: &[&str]| -> (String, Vec<String>) {
            (name.to_string(), lines.iter().map(|l| l.to_string()).collect())
        };
        assert_eq!(
            got,
            [
                group("rollout", &["Pick a date Ada", "Start on a Monday"]),
                group("stores", &["Training moves"]),
                group("Decided", &["Freeze on the 23rd"]),
            ]
        );
        let first = &channels(brief)[0].1[0];
        assert_eq!(first.url.as_deref(), Some("https://slack.example.com/archives/C1/p7"));
    }
}
