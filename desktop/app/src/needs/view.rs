use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Needs;
use super::rules::{Line, List};
use crate::shell::frames;
use crate::sidebar::RowState;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

fn name(part: &str, row: &str) -> SharedString {
    format!("needs-{part}-{row}").into()
}

impl Needs {
    // What it is, over the project and what it asks or last said.
    fn call(l: &Line, c: &Colors, cx: &App) -> Stateful<Div> {
        let (icon, tone) = match l.state {
            RowState::Needs => ("bell", c.accent),
            RowState::Failed => ("error", c.err),
            _ => ("check", c.ok),
        };
        let parts = [l.project.as_str(), l.text.as_str()];
        let parts: Vec<&str> = parts.into_iter().filter(|p| !p.is_empty()).collect();
        kit::stop(kit::row(name("row", &l.row), c), c, cx)
            .child(kit::icon(icon, px(16.), tone))
            .child(kit::lines(l.title.clone(), Some(parts.join(" · ")), c))
    }

    // One line: what it is, what it works on, how far it is.
    fn run(l: &Line, c: &Colors, cx: &App) -> Stateful<Div> {
        let dot = div().size(px(7.)).rounded_full().bg(c.agent);
        let small = |t: &str| {
            div()
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(t.to_owned())
        };
        kit::stop(kit::row(name("row", &l.row), c), c, cx)
            .min_h(tokens::ROW_H)
            .child(div().flex().flex_none().w(px(16.)).justify_center().child(dot))
            .child(
                div()
                    .flex_none()
                    .max_w(relative(0.5))
                    .truncate()
                    .text_color(c.fg_strong)
                    .child(l.title.clone()),
            )
            .child(small(&l.text).flex_1().min_w_0().truncate())
            .child(small(&l.progress).flex_none())
    }

    fn group(&self, label: &'static str, list: &List, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let draw = |l: &Line| {
            let id = l.row.clone();
            let row = match l.state {
                RowState::Running => Self::run(l, c, cx),
                _ => Self::call(l, c, cx),
            };
            row.debug_selector(|| name("row", &id).to_string())
                .on_click(cx.listener(move |n, _, _, cx| n.open(&id, cx)))
                .into_any_element()
        };
        let rows: Vec<AnyElement> = list.rows.iter().map(draw).collect();
        let more = (list.more > 0).then(|| {
            kit::more_link(name("more", label), format!("{} more in Sessions", list.more), c)
                .debug_selector(|| name("more", label).to_string())
                .on_click(cx.listener(|n, _, window, cx| n.open_sessions(window, cx)))
        });
        (!rows.is_empty())
            .then(|| kit::group(kit::section(label, c), kit::list(rows, kit::LEAD_INSET, c)).children(more))
    }
}

impl Render for Needs {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("needs", cx);
        let c = Theme::of(cx).c;
        let calls = self.group("Needs you", &self.calls, &c, cx);
        let running = self.group("Running", &self.running, &c, cx);
        div().flex().flex_col().gap(px(28.)).children(calls).children(running)
    }
}
