// The opened file, read only, scrolled to the asked line with that line marked. The editor task replaces it.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::fetch;
use crate::net::Api;
use crate::theme::{Theme, tokens};

pub struct Viewer {
    api: Api,
    pub path: Option<String>,
    pub line: Option<usize>,
    lines: Vec<SharedString>,
    error: Option<String>,
    scroll: UniformListScrollHandle,
}

impl Viewer {
    pub fn new(api: Api) -> Self {
        Self {
            api,
            path: None,
            line: None,
            lines: vec![],
            error: None,
            scroll: UniformListScrollHandle::new(),
        }
    }

    pub fn open(&mut self, chat: &str, path: &str, line: Option<usize>, cx: &mut Context<Self>) {
        self.path = Some(path.to_owned());
        self.line = line;
        let (api, chat, p) = (self.api.clone(), chat.to_owned(), path.to_owned());
        fetch(
            cx,
            move || api.read_file(&chat, &p),
            |v, r, cx| {
                match r {
                    Ok(f) if f.binary => v.show(Err("Binary file".into())),
                    Ok(f) => v.show(Ok(f.content)),
                    Err(e) => v.show(Err(e.to_string())),
                }
                cx.notify();
            },
        );
        cx.notify();
    }

    // Reads the shown file again, after a replace or rename wrote it.
    pub fn reload(&mut self, chat: &str, cx: &mut Context<Self>) {
        if let Some(p) = self.path.clone() {
            let line = self.line;
            self.open(chat, &p, line, cx);
        }
    }

    pub fn close(&mut self, cx: &mut Context<Self>) {
        self.path = None;
        self.lines.clear();
        cx.notify();
    }

    fn show(&mut self, text: Result<String, String>) {
        match text {
            Ok(t) => {
                self.error = None;
                self.lines = t
                    .split('\n')
                    .map(|l| SharedString::from(l.trim_end_matches('\r').to_owned()))
                    .collect();
            }
            Err(e) => {
                self.error = Some(e);
                self.lines.clear();
            }
        }
        if let Some(l) = self.line {
            self.scroll.scroll_to_item(l.saturating_sub(1), ScrollStrategy::Center);
        }
    }
}

impl Render for Viewer {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let Some(path) = self.path.clone() else {
            return div()
                .p(tokens::SPACE_16)
                .text_color(c.fg_muted)
                .child("No file open")
                .into_any_element();
        };
        let digits = self.lines.len().to_string().len();
        let lines = self.lines.clone();
        let mark = self.line;
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(
                div()
                    .flex()
                    .items_center()
                    .h(tokens::H_HEADER)
                    .px(tokens::SPACE_12)
                    .border_b_1()
                    .border_color(c.border)
                    .text_color(c.fg_strong)
                    .child(path),
            )
            .children(
                self.error
                    .clone()
                    .map(|e| div().p(tokens::SPACE_16).text_color(c.err).child(e)),
            )
            .child(
                uniform_list("viewer-lines", lines.len(), move |range, _, _| {
                    range
                        .map(|i| {
                            div()
                                .flex()
                                .gap(tokens::SPACE_16)
                                .px(tokens::SPACE_12)
                                .whitespace_nowrap()
                                .when(mark == Some(i + 1), |d| d.bg(c.list_selected))
                                .child(div().text_color(c.fg_muted).child(format!("{:>digits$}", i + 1)))
                                .child(lines[i].clone())
                        })
                        .collect()
                })
                .track_scroll(&self.scroll)
                .flex_1()
                .font_family(tokens::FONT_CODE)
                .text_size(tokens::CODE),
            )
            .into_any_element()
    }
}
