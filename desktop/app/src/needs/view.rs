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

    fn rows(list: &List, c: &Colors, cx: &mut Context<Self>) -> Vec<AnyElement> {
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
        list.rows.iter().map(draw).collect()
    }

    fn more(label: &str, list: &List, c: &Colors, cx: &mut Context<Self>) -> Option<Stateful<Div>> {
        (list.more > 0).then(|| {
            let link = kit::more_link(name("more", label), format!("{} more in Sessions", list.more), c);
            kit::stop(link, c, cx)
                .debug_selector(|| name("more", label).to_string())
                .on_click(cx.listener(|n, _, window, cx| n.open_sessions(window, cx)))
        })
    }

    // The chats that wait for you or failed, as rows for Home's list, and the line under it that leads to the rest.
    pub fn call_rows(&self, cx: &mut Context<Self>) -> (Vec<AnyElement>, Option<Stateful<Div>>) {
        frames::drew("needs", cx);
        let c = Theme::of(cx).c;
        (
            Self::rows(&self.calls, &c, cx),
            Self::more("calls", &self.calls, &c, cx),
        )
    }

    // The chats that finished since you looked.
    pub fn finished_group(&self, cx: &mut Context<Self>) -> Option<Div> {
        Self::group("Finished", &self.finished, cx)
    }

    pub fn running_group(&self, cx: &mut Context<Self>) -> Option<Div> {
        Self::group("Running", &self.running, cx)
    }

    fn group(label: &'static str, list: &List, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let rows = Self::rows(list, &c, cx);
        let more = Self::more(label, list, &c, cx);
        (!rows.is_empty())
            .then(|| kit::group(kit::section(label, &c), kit::list(rows, kit::LEAD_INSET, &c)).children(more))
    }
}
