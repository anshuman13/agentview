// Link a sketch: the designs of the task's project, newest first, with a picture of each and a search.
use std::ops::Range;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use super::pictures::{Ask, Page, Pictures, Source};
use crate::net::Api;
use crate::protocol::LinkableSketch;
use crate::theme::Colors;
use crate::theme::{Theme, kit, tokens};
use crate::workspace::files::fetch;

const ROW_H: Pixels = tokens::H_ROW_TWO;
const PICTURE: (Pixels, Pixels) = (px(72.), px(45.));

pub struct Picked(pub LinkableSketch);
pub struct Closed;

impl EventEmitter<Picked> for Linker {}
impl EventEmitter<Closed> for Linker {}

pub struct Linker {
    api: Api,
    pictures: Entity<Pictures>,
    card: String,
    project: String,
    field: Entity<InputState>,
    // None until they are read.
    all: Option<Result<Vec<LinkableSketch>, String>>,
    at: usize,
    scroll: UniformListScrollHandle,
    _subs: [Subscription; 2],
}

// Every word is in the name of the screen or in its design's.
fn matches(l: &LinkableSketch, query: &str) -> bool {
    let text = format!("{} {} {}", l.name, l.title, l.slug).to_lowercase();
    query.to_lowercase().split_whitespace().all(|word| text.contains(word))
}

impl Linker {
    pub fn new(
        api: Api,
        pictures: Entity<Pictures>,
        card: String,
        project: String,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let field = cx.new(|cx| InputState::new(window, cx).placeholder("Search designs"));
        field.update(cx, |f, cx| f.focus(window, cx));
        let subs = [
            cx.subscribe(&field, |l: &mut Self, _, ev: &InputEvent, cx| match ev {
                InputEvent::Change => {
                    l.at = 0;
                    l.scroll.scroll_to_item(0, ScrollStrategy::Top);
                    cx.notify();
                }
                InputEvent::PressEnter { .. } => l.pick(l.at, cx),
                _ => {}
            }),
            cx.observe(&pictures, |_, _, cx| cx.notify()),
        ];
        let mut linker = Self {
            api,
            pictures,
            card,
            project,
            field,
            all: None,
            at: 0,
            scroll: UniformListScrollHandle::new(),
            _subs: subs,
        };
        linker.read(cx);
        linker
    }

    fn read(&mut self, cx: &mut Context<Self>) {
        self.all = None;
        let (api, card, project) = (self.api.clone(), self.card.clone(), self.project.clone());
        fetch(
            cx,
            move || api.card_designs(&card, &project).map_err(|e| e.to_string()),
            |l: &mut Self, got, cx| {
                l.all = Some(got);
                cx.notify();
            },
        );
        cx.notify();
    }

    fn shown(&self, cx: &App) -> Vec<LinkableSketch> {
        let query = self.field.read(cx).value();
        let all = self.all.iter().flatten().flatten();
        all.filter(|l| matches(l, &query)).cloned().collect()
    }

    fn pick(&self, i: usize, cx: &mut Context<Self>) {
        if let Some(l) = self.shown(cx).into_iter().nth(i) {
            cx.emit(Picked(l));
        }
    }

    fn key(&mut self, ev: &KeyDownEvent, cx: &mut Context<Self>) {
        let n = self.shown(cx).len();
        match ev.keystroke.key.as_str() {
            "up" => self.at = self.at.saturating_sub(1),
            "down" => self.at = (self.at + 1).min(n.saturating_sub(1)),
            "escape" => cx.emit(Closed),
            _ => return,
        }
        self.scroll.scroll_to_item(self.at, ScrollStrategy::Nearest);
        cx.stop_propagation();
        cx.notify();
    }

    fn row_el(&self, i: usize, l: &LinkableSketch, c: &Colors, cx: &mut Context<Self>) -> AnyElement {
        let page = page_of(l);
        let picture = match self.pictures.read(cx).shot(&page, Theme::of(cx).dark) {
            Some(Ok(image)) => Some(img(image.clone()).size_full().object_fit(ObjectFit::Contain)),
            _ => None,
        };
        let row = div()
            .id(("link-row", i))
            .flex()
            .items_center()
            .gap(tokens::SPACE_12)
            .h(ROW_H)
            .px(tokens::SPACE_8)
            .rounded(tokens::R_CONTROL)
            .cursor_pointer()
            .when(i == self.at, |d| kit::at(d, None, c))
            .when(i != self.at, |d| d.hover(|d| d.bg(c.list_hover)))
            .child(
                div()
                    .flex_none()
                    .w(PICTURE.0)
                    .h(PICTURE.1)
                    .rounded(tokens::R_ROW)
                    .overflow_hidden()
                    .border_1()
                    .border_color(c.border_card)
                    .bg(c.card)
                    .children(picture),
            )
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(div().truncate().text_color(c.fg).child(l.name.clone()))
                    .child(
                        div()
                            .truncate()
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.fg_muted)
                            .child(l.title.clone()),
                    ),
            )
            .on_click(cx.listener(move |l, _, _, cx| l.pick(i, cx)));
        row.into_any_element()
    }

    // Only the rows in view are built, and only their pictures are made.
    fn rows_el(&self, rows: Vec<LinkableSketch>, c: Colors, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let n = rows.len();
        let draw = cx.processor(move |l: &mut Self, range: Range<usize>, window, cx| {
            let seen: Vec<LinkableSketch> = rows[range.clone()].to_vec();
            let els: Vec<AnyElement> = range.zip(&seen).map(|(i, row)| l.row_el(i, row, &c, cx)).collect();
            cx.defer_in(window, move |l, window, cx| l.want(&seen, window, cx));
            els
        });
        uniform_list("link-rows", n, draw)
            .track_scroll(&self.scroll)
            .h((ROW_H * n as f32).min(px(420.)))
    }

    fn want(&self, rows: &[LinkableSketch], window: &mut Window, cx: &mut Context<Self>) {
        let dark = Theme::of(cx).dark;
        self.pictures.update(cx, |p, cx| {
            for l in rows {
                let source = Source::Linkable {
                    card: self.card.clone(),
                    project: self.project.clone(),
                };
                let ask = Ask {
                    page: page_of(l),
                    source,
                    phone: l.app == "phone",
                    dark,
                };
                p.want(ask, &self.api, window, cx);
            }
        });
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        json!({
            "query": self.field.read(cx).value().to_string(),
            "at": self.at,
            "rows": self.shown(cx).iter().map(|l| &l.name).collect::<Vec<_>>(),
        })
    }
}

fn page_of(l: &LinkableSketch) -> Page {
    Page {
        slug: l.slug.clone(),
        screen: l.screen.clone(),
        version: l.version,
        at: l.at as i64,
    }
}

impl Render for Linker {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let rows = self.shown(cx);
        let line = |text: &'static str| kit::hint_line(text, &c).into_any_element();
        let list = match &self.all {
            None => kit::loading("link-loading", 4).into_any_element(),
            Some(Err(e)) => {
                let retry = kit::button("link-retry", "Retry", &c).on_click(cx.listener(|l, _, _, cx| l.read(cx)));
                kit::failed(format!("Designs not loaded: {e}"), Some(retry), &c).into_any_element()
            }
            Some(Ok(all)) if all.is_empty() => line("This project has no designs yet."),
            Some(Ok(_)) if rows.is_empty() => line("No design has that name."),
            Some(Ok(_)) => self.rows_el(rows, c, cx).into_any_element(),
        };
        div()
            .debug_selector(|| "board-link".into())
            .occlude()
            .flex()
            .flex_col()
            .w(px(520.))
            .max_w_full()
            .gap(tokens::SPACE_8)
            .p(tokens::SPACE_8)
            .rounded(tokens::R_DIALOG)
            .border_1()
            .border_color(c.border_strong)
            .bg(c.surf_overlay)
            .shadow_lg()
            .on_mouse_down_out(cx.listener(|_, _, _, cx| cx.emit(Closed)))
            .capture_key_down(cx.listener(|l, ev, _, cx| l.key(ev, cx)))
            .child(kit::search(&self.field, &c))
            .child(list)
    }
}

#[cfg(test)]
mod tests {
    // Over the test macro that gpui_kit exports.
    use core::prelude::v1::test;

    use super::*;

    #[test]
    fn a_design_is_found_by_the_words_of_its_name_and_title() {
        let l = LinkableSketch {
            name: "Order".into(),
            title: "Refunds at the till".into(),
            slug: "refunds".into(),
            ..Default::default()
        };
        assert!(matches(&l, ""));
        assert!(matches(&l, "TILL ord"));
        assert!(!matches(&l, "order shop"));
    }
}
