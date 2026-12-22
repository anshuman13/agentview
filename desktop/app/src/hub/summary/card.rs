// Home's Slack card: the latest brief, the asks that wait and Summarize. The brief opens the page.
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{num, text};

use super::{Summary, ago};
use crate::hub::home::Go;
use crate::sidebar::Page;
use crate::theme::{Theme, kit};

// A brief's first lines on one line, without its Markdown marks.
fn preview(brief: &str) -> String {
    let lines = brief
        .lines()
        .map(|l| l.trim().trim_start_matches(['#', '-', '*', '>', ' ']));
    let lines: Vec<&str> = lines.filter(|l| !l.is_empty()).take(3).collect();
    lines.join(" ").replace("**", "").replace('`', "")
}

impl Summary {
    pub(super) fn asks_row(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let c = Theme::of(cx).c;
        let asks = self.asks(cx);
        let row = || {
            kit::stop(kit::row("sm-asks", &c), &c, cx)
                .child(kit::icon("comment-discussion", px(16.), c.fg_muted))
                .child(kit::lines(
                    format!("{asks} from Slack to review"),
                    Some("Suggested tasks wait in Tasks".to_string()),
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

    // None without a brief and without asks.
    pub fn home_card(&self, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let brief = self.brief(cx).filter(|b| !text(b, "text").trim().is_empty());
        let brief = brief.map(|b| {
            kit::stop(kit::row("sm-home-brief", &c), &c, cx)
                .debug_selector(|| "home-slack-brief".into())
                .child(kit::icon("sparkle", px(16.), c.fg_muted))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .line_clamp(2)
                        .text_ellipsis()
                        .text_color(c.fg)
                        .child(preview(text(&b, "text"))),
                )
                .child(kit::meta(ago(num(&b, "to_at")), c.fg_muted))
                .child(kit::icon("chevron-right", px(14.), c.fg_muted))
                .on_click(cx.listener(|_, _, _, cx| cx.emit(Go(Page::Summary))))
                .into_any_element()
        });
        let rows: Vec<AnyElement> = brief.into_iter().chain(self.asks_row(cx)).collect();
        if rows.is_empty() {
            return None;
        }
        let summarize = if self.busy {
            kit::meta("Summarizing", c.fg_muted).into_any_element()
        } else {
            kit::action("sm-home-summarize", "Summarize", "sparkle", &c)
                .on_click(cx.listener(|s, _, _, cx| s.summarize(cx)))
                .into_any_element()
        };
        let head = kit::section("Slack summary", &c).child(summarize);
        Some(kit::group(head, kit::list(rows, kit::LEAD_INSET, &c)))
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_preview_has_no_markdown() {
        let brief = "## Rollout\n\n- **Twenty** percent agreed\n- `main` is frozen\n- More";
        assert_eq!(super::preview(brief), "Rollout Twenty percent agreed main is frozen");
    }
}
