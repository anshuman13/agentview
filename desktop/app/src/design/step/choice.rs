// The card a build starts with: the three paths, with the one its screens ask for marked and why.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::{DesignStep, rules};
use crate::protocol::BuildDesign;
use crate::theme::{Colors, kit, tokens};

const PATHS: [(&str, &str, &str); 3] = [
    (
        "design",
        "Design first",
        "A new page, or parts of a page move. You approve versions before the spec.",
    ),
    (
        "picture",
        "Picture at the end",
        "A change inside a page that keeps its layout, such as a label, an icon or one more row. You see before and after.",
    ),
    (
        "none",
        "No design",
        "No screen changes, such as sync, speed or a server fix.",
    ),
];

impl DesignStep {
    // The path the button starts: the one you clicked, else the one the rules picked. Without a list of screens it is
    // yours to pick, and a design is what cannot go wrong.
    pub(super) fn path_picked(&self) -> &'static str {
        let ruled = self.design.as_ref().and_then(|d| d.path.as_deref());
        let known = ruled.and_then(|p| PATHS.iter().map(|(id, ..)| *id).find(|id| *id == p));
        self.path.or(known).unwrap_or("design")
    }

    pub(super) fn choice(&self, d: &BuildDesign, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let picked = self.path_picked();
        let choosing = self.choosing || d.path.is_none();
        let rows = PATHS.iter().enumerate().map(|(i, (id, name, about))| {
            let on = *id == picked;
            let ruled = d.path.as_deref() == Some(*id);
            let right = match (on, ruled) {
                (true, true) => format!("Picked: {}", d.reason),
                (true, false) if d.path.is_none() => d.reason.clone(),
                (true, false) => "Your choice".into(),
                (false, _) => String::new(),
            };
            let (id, hover) = (*id, c.card_hover);
            div()
                .id(id)
                .debug_selector(|| format!("design-path-{id}"))
                .flex()
                .items_center()
                .gap(tokens::SPACE_16)
                .px(tokens::SPACE_16)
                .py(tokens::SPACE_12)
                .when(i > 0, |r| r.border_t_1().border_color(c.border))
                .when(on, |r| r.bg(c.list_selected))
                .when(choosing, |r| {
                    r.cursor_pointer()
                        .when(!on, |r| r.hover(move |r| r.bg(hover)))
                        .on_click(cx.listener(move |s, _, _, cx| {
                            s.path = Some(id);
                            cx.notify();
                        }))
                })
                .child(
                    div()
                        .flex_none()
                        .w(px(130.))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(c.fg_strong)
                        .child(*name),
                )
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child(*about),
                )
                .child(
                    div()
                        .flex_none()
                        .w(px(150.))
                        .text_right()
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_strong)
                        .child(right),
                )
        });
        let label = if picked == "design" {
            "Start design"
        } else {
            "Write the spec"
        };
        let start = if self.busy || self.running() {
            kit::primary_off("design-start", label, "arrow-right", c)
        } else {
            kit::primary("design-start", label, "arrow-right", c)
                .on_click(cx.listener(move |s, _, _, cx| s.start(picked, cx).detach()))
        };
        let change = (!choosing).then(|| {
            kit::button("design-change", "Change", c)
                .debug_selector(|| "design-change".into())
                .on_click(cx.listener(|s, _, _, cx| {
                    s.choosing = true;
                    cx.notify();
                }))
        });
        let line = |text: String, tone: Hsla| div().text_size(tokens::TEXT_SMALL).text_color(tone).child(text);
        let card = kit::card(c)
            .overflow_hidden()
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .px(tokens::SPACE_16)
                    .py(tokens::SPACE_12)
                    .border_b_1()
                    .border_color(c.border)
                    .child(
                        div()
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(c.fg_strong)
                            .child(d.title.clone()),
                    )
                    .child(line(rules::counted(&d.screens), c.fg_muted)),
            )
            .children(rows)
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .px(tokens::SPACE_16)
                    .py(tokens::SPACE_12)
                    .border_t_1()
                    .border_color(c.border)
                    .child(
                        line(
                            "If a build without design ends up adding a screen, it stops and shows you that screen first."
                                .into(),
                            c.fg_muted,
                        )
                        .flex_1()
                        .min_w_0(),
                    )
                    .children(change)
                    .child(start.debug_selector(|| "design-start".into())),
            );
        div()
            .id("design-choice")
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .p(tokens::SPACE_24)
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(tokens::SPACE_8)
                    .w_full()
                    .max_w(px(820.))
                    .mx_auto()
                    .child(card)
                    .children(self.refused.clone().map(|why| line(why, c.err))),
            )
    }
}
