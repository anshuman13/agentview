// ⌘P: the chat folder's files ranked by the fuzzy match as you type; Up/Down pick, Enter opens, Escape closes.
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::{Match, OpenFile, best_matches, fetch};
use crate::net::Api;
use crate::shell::over_h;
use crate::theme::{Theme, kit, tokens};

const SHOWN: usize = 50;

pub struct Switcher {
    api: Api,
    pub open: bool,
    // The chat whose files these are; they stay on screen while they are read again.
    chat: String,
    files: Vec<String>,
    loading: bool,
    // Why the last read did not work.
    failed: Option<String>,
    // Bumped per read, so that a late answer to an older one is dropped.
    run: u64,
    // The best matches of what is typed, found once per letter.
    rows: Vec<(String, Match)>,
    pub picked: usize,
    input: Entity<InputState>,
    scroll: ScrollHandle,
    // What had the keys before, given back on Escape.
    back: Option<FocusHandle>,
    _sub: Subscription,
}

impl EventEmitter<OpenFile> for Switcher {}

impl Switcher {
    pub fn new(api: Api, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let input = cx.new(|cx| InputState::new(window, cx).placeholder("Go to file"));
        let sub = cx.subscribe(&input, |s, _, ev: &InputEvent, cx| match ev {
            InputEvent::PressEnter { .. } if s.rows.is_empty() && s.failed.is_some() => s.load(cx),
            InputEvent::PressEnter { .. } => s.choose(s.picked, cx),
            InputEvent::Change => {
                s.picked = 0;
                s.scroll.scroll_to_item(0);
                s.rank(cx);
            }
            _ => {}
        });
        Self {
            api,
            open: false,
            chat: String::new(),
            files: vec![],
            loading: false,
            failed: None,
            run: 0,
            rows: vec![],
            picked: 0,
            input,
            scroll: ScrollHandle::new(),
            back: None,
            _sub: sub,
        }
    }

    pub fn show(&mut self, chat: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.open = true;
        self.picked = 0;
        self.scroll.scroll_to_item(0);
        self.back = window.focused(cx);
        self.input.update(cx, |i, cx| {
            i.set_value("", window, cx);
            i.focus(window, cx);
        });
        if self.chat != chat {
            self.chat = chat.to_owned();
            self.files.clear();
        }
        self.load(cx);
    }

    fn load(&mut self, cx: &mut Context<Self>) {
        self.loading = true;
        self.failed = None;
        self.run += 1;
        let (api, chat, run) = (self.api.clone(), self.chat.clone(), self.run);
        fetch(
            cx,
            move || api.files(&chat),
            move |s, r, cx| {
                if s.run != run {
                    return;
                }
                s.loading = false;
                match r {
                    Ok(files) => s.files = files,
                    Err(e) => s.failed = Some(e.to_string()),
                }
                s.rank(cx);
            },
        );
        self.rank(cx);
    }

    fn rank(&mut self, cx: &mut Context<Self>) {
        let q = self.input.read(cx).value();
        self.rows = best_matches(&self.files, &q, SHOWN)
            .into_iter()
            .map(|(p, m)| (p.to_owned(), m))
            .collect();
        cx.notify();
    }

    pub fn hide(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !std::mem::take(&mut self.open) {
            return;
        }
        if let Some(back) = self.back.take() {
            back.focus(window, cx);
        }
        cx.notify();
    }

    pub fn shown(&self) -> Vec<&str> {
        self.rows.iter().map(|(p, _)| p.as_str()).collect()
    }

    fn choose(&mut self, i: usize, cx: &mut Context<Self>) {
        if let Some((path, _)) = self.rows.get(i).cloned() {
            self.open = false;
            cx.emit(OpenFile { path, line: None });
            cx.notify();
        }
    }

    fn key(&mut self, ev: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let n = self.rows.len();
        match ev.keystroke.key.as_str() {
            "up" => self.picked = self.picked.saturating_sub(1),
            "down" => self.picked = (self.picked + 1).min(n.saturating_sub(1)),
            "escape" => self.hide(window, cx),
            _ => return,
        }
        self.scroll.scroll_to_item(self.picked);
        cx.stop_propagation();
        cx.notify();
    }
}

impl Render for Switcher {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let rows: Vec<_> = self
            .rows
            .iter()
            .enumerate()
            .map(|(i, (path, m))| {
                let base = path.rfind('/').map_or(0, |b| b + 1);
                let name: String = path[base..].to_owned();
                let hits = m.hits.iter().map(|&h| h.saturating_sub(path[..base].chars().count()));
                let name_hits: Vec<usize> = if m.hits.first().is_some_and(|&h| h >= path[..base].chars().count()) {
                    hits.collect()
                } else {
                    vec![]
                };
                div()
                    .id(("switcher-row", i))
                    .flex()
                    .flex_none()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .h(tokens::H_NAV)
                    .px(tokens::SPACE_8)
                    .rounded(tokens::R_ROW)
                    .when(i == self.picked, |d| kit::at(d, None, &c))
                    .when(i != self.picked, |d| d.hover(|d| d.bg(c.list_hover)))
                    .child(StyledText::new(name.clone()).with_highlights(char_ranges(&name, &name_hits, c.accent)))
                    .child(
                        div()
                            .min_w_0()
                            .overflow_hidden()
                            .text_ellipsis()
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.fg_muted)
                            .child(path[..base].trim_end_matches('/').to_owned()),
                    )
                    .on_click(cx.listener(move |s, _, _, cx| s.choose(i, cx)))
            })
            .collect();
        let waits = self.loading && self.files.is_empty();
        let none = (rows.is_empty() && !waits && self.failed.is_none()).then(|| {
            let text = if self.files.is_empty() {
                "No files in this folder"
            } else {
                "No files match"
            };
            kit::meta(text, c.fg_muted).px(tokens::SPACE_8).py(tokens::SPACE_4)
        });
        let failed = self.failed.clone().map(|e| {
            let retry = kit::button("switcher-retry", "Retry", &c).on_click(cx.listener(|s, _, _, cx| s.load(cx)));
            kit::failed(format!("Could not list the files: {e}"), Some(retry), &c).flex_none()
        });
        div()
            .w(px(560.))
            .max_h(over_h(px(420.), window))
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .p(tokens::SPACE_8)
            .bg(c.surf_overlay)
            .border_1()
            .border_color(c.border_strong)
            .rounded(tokens::R_DIALOG)
            .shadow_lg()
            .on_mouse_down_out(cx.listener(|s, _, window, cx| s.hide(window, cx)))
            .capture_key_down(cx.listener(|s, ev, window, cx| s.key(ev, window, cx)))
            .child(Input::new(&self.input))
            .children(failed)
            .children(waits.then(|| kit::loading("switcher-loading", 4)))
            .child(
                div()
                    .id("switcher-rows")
                    .flex()
                    .flex_col()
                    .min_h_0()
                    .overflow_y_scroll()
                    .restrict_scroll_to_axis()
                    .track_scroll(&self.scroll)
                    .children(rows),
            )
            .children(none)
    }
}

// Byte ranges of the hit chars, bold in the accent colour.
pub fn char_ranges(text: &str, hits: &[usize], color: Hsla) -> Vec<(std::ops::Range<usize>, HighlightStyle)> {
    let style = HighlightStyle {
        color: Some(color),
        font_weight: Some(FontWeight::BOLD),
        ..Default::default()
    };
    text.char_indices()
        .enumerate()
        .filter(|(i, _)| hits.contains(i))
        .map(|(_, (b, ch))| (b..b + ch.len_utf8(), style))
        .collect()
}
