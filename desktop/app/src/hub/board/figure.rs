// A sketch or an image in the description of a task: the bar of a sketch with its versions, and its picture. A sketch in
// a chat has the same frame, bar and picture.
use std::rc::Rc;
use std::sync::Arc;

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::sketch::PartKind;
use super::task::{Got, Key, TaskEvent, TaskPage};
use crate::protocol::DrawState;
use crate::theme::Colors;
use crate::theme::kit::Tip as _;
use crate::theme::menu::{self, Entry};
use crate::theme::{Theme, kit, tokens};

const BAR_H: Pixels = tokens::ROW_H;
// The picture of a desktop screen, as wide as the text. A phone's stands in the middle of the same frame.
const SHAPE: f32 = 1280. / 800.;

pub(crate) fn frame(c: &Colors) -> Div {
    div()
        .mt(tokens::SPACE_24)
        .mb(tokens::SPACE_12)
        .rounded(tokens::R_CARD)
        .border_1()
        .border_color(c.border_card)
        .bg(c.surf_bg)
        .overflow_hidden()
        .text_size(tokens::TEXT_SMALL)
}

// The place of the picture, or of the words that stand there without one.
pub(crate) fn stage(c: &Colors) -> Div {
    div()
        .flex()
        .flex_col()
        .items_center()
        .justify_center()
        .gap(tokens::SPACE_12)
        .w_full()
        .aspect_ratio(SHAPE)
        .bg(c.card)
        .text_color(c.fg_muted)
}

pub(crate) fn picture(image: Arc<Image>) -> Img {
    img(image).size_full().object_fit(ObjectFit::Contain)
}

// The top of the frame, with the name of the sketch.
pub(crate) fn bar(name: String, c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap(tokens::SPACE_8)
        .h(BAR_H)
        .pl(tokens::SPACE_12)
        .pr(tokens::SPACE_6)
        .border_b_1()
        .border_color(c.border)
        .text_size(tokens::TEXT_SMALL)
        .child(kit::icon("panels", tokens::ICON_ROW, c.fg_muted))
        .child(
            div()
                .min_w_0()
                .truncate()
                .font_weight(FontWeight::MEDIUM)
                .text_color(c.fg)
                .child(name),
        )
}

impl TaskPage {
    // Where the sketch stands among the pieces of the text.
    pub(super) fn place_of(&self, key: &Key, cx: &App) -> Option<usize> {
        self.body.input.read(cx).sketch(key)
    }

    // The bar over a sketch, link `i` of the text; `large` over the one that fills the page.
    pub(super) fn bar_el(&self, i: usize, key: &Key, large: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        let sketch = self.sketches.get(key);
        let shown = sketch.and_then(|s| s.shown());
        let name = match (shown, self.body.input.read(cx).link(i)) {
            (Some((s, _)), _) => s.name.clone(),
            (None, Some(PartKind::Sketch { name, .. })) => name.clone(),
            _ => String::new(),
        };
        let drawn = self.drawn_now(key);
        let versions = shown.map(|(_, on)| {
            let all = sketch.map(|s| s.versions()).unwrap_or_default();
            let newest = all.first().copied();
            let entries = all.into_iter().map(|n| {
                let (me, key) = (cx.entity().downgrade(), key.clone());
                Entry::toggle(format!("Version {n}"), n == on.version, move |_, cx| {
                    let _ = me.update(cx, |p, cx| p.pick_version(&key, n, cx));
                })
            });
            // While a version is drawn that one becomes the newest.
            let older = newest != Some(on.version) && drawn.is_none() && !self.is_new();
            let again = older.then(|| {
                let (me, key, n) = (cx.entity().downgrade(), key.clone(), on.version);
                Entry::new(format!("Make version {n} the newest"), "", move |window, cx| {
                    let _ = me.update(cx, |p, cx| p.make_newest(&key, n, window, cx));
                })
                .apart()
            });
            menu::choose(("sketch-version", i), entries.chain(again).collect()).quiet()
        });
        // Without a version yet the place of the picture says it.
        let drawing = drawn.filter(|_| shown.is_some()).map(|n| {
            div()
                .flex_none()
                .text_color(c.fg_muted)
                .child(format!("Drawing version {n}"))
        });
        let buttons: Vec<Stateful<Div>> = if large {
            self.zoom_el(c, cx).into()
        } else {
            let of = key.clone();
            let larger = shown.map(|_| {
                kit::icon_button(("sketch-larger", i), "Larger", "screen-full", c)
                    .debug_selector(|| "sketch-larger".into())
                    .tip("Larger")
                    .on_click(cx.listener(move |p, _, window, cx| p.open_larger(&of, window, cx)))
            });
            larger.into_iter().collect()
        };
        bar(name, c)
            .children(versions)
            .children(drawing)
            .child(div().flex_1())
            .children(buttons)
            .child(menu::more(("sketch-more", i), self.entries(i, key, cx)))
    }

    fn entries(&self, i: usize, key: &Key, cx: &Context<Self>) -> Vec<Entry> {
        let me = cx.entity().downgrade();
        let chat = self.sketches.get(key).and_then(|s| s.shown()?.0.chat.clone());
        let open = chat.map(|chat| {
            let me = me.clone();
            Entry::new("Open in Design", "comment-discussion", move |_, cx| {
                let _ = me.update(cx, |_, cx| cx.emit(TaskEvent::Chat(chat.clone())));
            })
        });
        let (other, of) = (me.clone(), key.clone());
        let replace = Entry::new("Replace", "panels", move |window, cx| {
            let _ = other.update(cx, |p, cx| p.choose_sketch(Some(of.clone()), window, cx));
        });
        open.into_iter().chain([replace, self.remove_entry(i, cx)]).collect()
    }

    fn remove_entry(&self, i: usize, cx: &Context<Self>) -> Entry {
        let me = cx.entity().downgrade();
        Entry::new("Remove from the task", "remove", move |window, cx| {
            let _ = me.update(cx, |p, cx| p.remove(i, window, cx));
        })
    }

    pub(super) fn sketch_el(&self, i: usize, key: &Key, c: &Colors, cx: &mut Context<Self>) -> Div {
        frame(c)
            .debug_selector(|| "task-sketch".into())
            .child(self.bar_el(i, key, false, c, cx))
            .child(self.stage_el(i, key, c, cx))
            .children(self.change_el(i, key, c, cx))
    }

    fn stage_el(&self, i: usize, key: &Key, c: &Colors, cx: &mut Context<Self>) -> Div {
        let of = key.clone();
        let again =
            kit::button(("sketch-again", i), "Retry", c).on_click(cx.listener(move |p, _, _, cx| p.again(&of, cx)));
        let failed = |why: &str| {
            stage(c)
                .child(format!("The sketch cannot be shown: {why}"))
                .child(again)
        };
        let Some((page, _, _)) = self.page_of(key) else {
            if let Some(d) = self.drawing(key) {
                return stage(c).child(match d.state {
                    DrawState::Drawing => format!("Drawing version {}", d.version),
                    DrawState::Failed => "No version yet".to_owned(),
                });
            }
            let of = key.clone();
            let another = kit::button(("sketch-another", i), "Link another", c)
                .on_click(cx.listener(move |p, _, window, cx| p.choose_sketch(Some(of.clone()), window, cx)));
            return match self.sketches.get(key).map(|s| &s.got) {
                None | Some(Got::Wait) => stage(c),
                Some(Got::Failed(why)) => failed(why),
                Some(Got::Gone | Got::Here(_)) => stage(c).child("This sketch is gone").child(another),
            };
        };
        let pictures = self.pictures.read(cx);
        let shot = pictures.shot(&page, Theme::of(cx).dark);
        match (shot, pictures.page(&page)) {
            (Some(Ok(image)), _) => {
                let of = key.clone();
                let open = div()
                    .id(("sketch-open", i))
                    .size_full()
                    .cursor_pointer()
                    .on_click(cx.listener(move |p, _, window, cx| p.open_larger(&of, window, cx)));
                stage(c).child(open.child(picture(image.clone())))
            }
            (Some(Err(why)), _) | (None, Some(Err(why))) => failed(why),
            _ => stage(c),
        }
    }

    // An image as wide as the text at most, with its menu on a right click.
    pub(super) fn image_el(&self, i: usize, name: &str, path: &str, c: &Colors, cx: &mut Context<Self>) -> AnyElement {
        let got = self.pictures.read(cx).image(path);
        let stage = match got {
            Some(Ok(image)) => stage(c).child(img(image.clone()).size_full().object_fit(ObjectFit::ScaleDown)),
            Some(Err(why)) => stage(c).child(format!("{name} cannot be shown: {why}")),
            None => stage(c),
        };
        let entries = Rc::new(vec![self.remove_entry(i, cx)]);
        menu::on_right_click(&format!("task-image-{i}"), frame(c).child(stage), entries)
    }
}
