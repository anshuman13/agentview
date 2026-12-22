// Home's Slack card, one line per channel of the latest brief, and the row of asks that wait. The card opens the page.
use std::sync::LazyLock;

use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{num, text};
use regex::Regex;

use super::{Summary, ago};
use crate::hub::home::Go;
use crate::hub::wiki::index::plural;
use crate::sidebar::Page;
use crate::theme::{Theme, kit, tokens};

const CHANNELS: usize = 3;
const NAME_W: Pixels = px(128.);

// A link that only says where a line comes from: one in brackets, or one called "link".
static SOURCE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\s*(?:\(\[[^\]]*\]\([^)]*\)\)|\[link\]\([^)]*\))").unwrap());
static LINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[([^\]]*)\]\([^)]*\)").unwrap());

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

// The first line of the brief for each channel. The channel is a heading with #, else the chat its link leads to, else
// the heading above it. `chats` has each chat's url and name.
fn per_channel(brief: &str, chats: &[(String, String)]) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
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
        let (name, said) = (name.trim_start_matches('#').to_string(), plain(said));
        if !said.is_empty() && !out.iter().any(|l| l.0 == name) {
            out.push((name, said));
        }
    }
    out.truncate(CHANNELS);
    out
}

impl Summary {
    pub(super) fn asks_row(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let c = Theme::of(cx).c;
        let asks = self.asks(cx);
        let row = || {
            kit::stop(kit::row("sm-asks", &c), &c, cx)
                .child(kit::icon("comment-discussion", px(16.), c.fg_muted))
                .child(kit::lines(
                    format!("{} from Slack to review", plural(asks, "ask")),
                    None,
                    &c,
                ))
                .child(kit::icon("chevron-right", px(14.), c.fg_muted))
                .on_click(cx.listener(|_, _, _, cx| cx.emit(Go(Page::Tasks))))
                .into_any_element()
        };
        (asks > 0).then(row)
    }

    pub fn note_el(&self, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let close = kit::icon_button("sm-note-close", "close", &c).on_click(cx.listener(|s, _, _, cx| {
            s.note = None;
            cx.notify();
        }));
        let note = self.note.clone()?;
        Some(kit::note(note, c.fg_strong, vec![close], &c))
    }

    // None without a brief.
    pub fn home_card(&self, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let b = self.brief(cx)?;
        let chats = self.hub.read(cx).rows("chats").iter();
        let chats: Vec<(String, String)> = chats
            .map(|r| (text(r, "url").to_string(), text(r, "name").to_string()))
            .collect();
        let lines = per_channel(text(&b, "text"), &chats);
        if lines.is_empty() {
            return None;
        }
        let lines = lines.into_iter().map(|(name, said)| {
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_12)
                .when(!name.is_empty(), |d| {
                    d.child(
                        kit::cut(name)
                            .flex_none()
                            .w(NAME_W)
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(c.fg_strong),
                    )
                })
                .child(kit::cut(said).flex_1().min_w_0().text_color(c.fg))
        });
        let row = kit::stop(kit::row("sm-home-brief", &c), &c, cx)
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .gap(tokens::SPACE_8)
                    .py(tokens::SPACE_6)
                    .children(lines),
            )
            .on_click(cx.listener(|_, _, _, cx| cx.emit(Go(Page::Summary))))
            .into_any_element();
        let open = kit::more_link("sm-home-open", ago(num(&b, "to_at")), &c)
            .on_click(cx.listener(|_, _, _, cx| cx.emit(Go(Page::Summary))));
        let head = kit::section("Slack summary", &c).child(open);
        Some(kit::group(head, kit::list(vec![row], kit::ROW_PAD, &c)))
    }
}

#[cfg(test)]
mod tests {
    use super::per_channel;

    fn lines(brief: &str) -> Vec<(String, String)> {
        let chat = |id: &str, name: &str| (format!("https://slack.example.com/archives/{id}/p1"), name.to_string());
        per_channel(brief, &[chat("C1", "rollout"), chat("C2", "#stores")])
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
}
