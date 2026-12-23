// Home's Slack card, one line per channel of the latest brief, and the row of asks that wait. The card opens the page.
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::num;

use super::{Summary, ago};
use crate::format::plural;
use crate::hub::home::Go;
use crate::sidebar::Page;
use crate::theme::{Theme, kit, tokens};
use crate::time::now_ms;

const CHANNELS: usize = 3;
// An older brief is no news. The page still has it.
const FRESH_FOR: i64 = 24 * 3_600_000;
const NAME_W: Pixels = px(168.);

impl Summary {
    pub fn asks_row(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let c = Theme::of(cx).c;
        let asks = self.asks(cx).len();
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

    // None without a brief of the last 24 hours.
    pub fn home_card(&self, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let b = self.brief(cx).filter(|b| now_ms() - num(b, "to_at") < FRESH_FOR)?;
        let lines = self.channels(&b, cx);
        if lines.is_empty() {
            return None;
        }
        let lines = lines.into_iter().take(CHANNELS).map(|(name, mut lines)| {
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
                .child(kit::cut(lines.swap_remove(0).text).flex_1().min_w_0().text_color(c.fg))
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
