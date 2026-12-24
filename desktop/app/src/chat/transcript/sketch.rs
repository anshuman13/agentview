// A sketch the chat opened: the title of its page over a picture of it in the theme of the app, as on the Board. A click
// opens it large, on the Sketches page.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::row::RowView;
use super::timeline::file_of;
use crate::hub::board::figure::{bar, frame, picture, stage};
use crate::hub::board::pictures::{Ask, Page, Pictures, Source};
use crate::net::Api;
use crate::protocol::ChatEvent;
use crate::sketches::rules::{is_sketch_path, sketch_heading};
use crate::store::{ShowFile, Store};
use crate::theme::{Colors, Theme, keys, kit};

pub struct Sketch {
    path: String,
    page: Page,
    source: Source,
    pictures: Entity<Pictures>,
    // The theme its picture was last asked for in, dark or not.
    asked: Option<bool>,
}

impl Sketch {
    // None for any other file.
    pub fn of(event: &ChatEvent, chat: &str, pictures: &Entity<Pictures>) -> Option<Self> {
        let path = file_of(event).map(|(path, _)| path).filter(|p| is_sketch_path(p))?;
        let (chat, path) = (chat.to_owned(), path.to_owned());
        Some(Self {
            page: Page {
                slug: chat.clone(),
                screen: path.clone(),
                version: 0,
                at: event.at(),
            },
            source: Source::Opened {
                chat,
                path: path.clone(),
            },
            path,
            pictures: pictures.clone(),
            asked: None,
        })
    }

    // Called while the row draws, so the picture is asked for right after.
    pub fn want(&mut self, api: Api, window: &mut Window, cx: &mut App) {
        let dark = Theme::of(cx).dark;
        if self.asked.replace(dark) == Some(dark) {
            return;
        }
        let ask = Ask {
            page: self.page.clone(),
            source: self.source.clone(),
            phone: false,
            dark,
        };
        let pictures = self.pictures.clone();
        window.defer(cx, move |window, cx| {
            pictures.update(cx, |p, cx| {
                p.want(ask, &api, window, cx);
                cx.notify();
            });
        });
    }

    pub fn again(&mut self, cx: &mut Context<RowView>) {
        self.asked = None;
        self.pictures.update(cx, |p, cx| {
            p.forget(&self.page);
            cx.notify();
        });
    }

    pub fn element(
        &self,
        store: &Entity<Store>,
        key: &str,
        mark: Option<&FocusHandle>,
        c: &Colors,
        cx: &Context<RowView>,
    ) -> AnyElement {
        let pictures = self.pictures.read(cx);
        let page = pictures.page(&self.page);
        let html = page.and_then(|p| p.as_ref().ok()).map_or("", |html| &**html);
        let top = bar(sketch_heading(html, &self.path), c);
        let top = match mark {
            Some(keys) => keys::at(top, Some(keys), c),
            None => top,
        };
        let below = match (pictures.shot(&self.page, Theme::of(cx).dark), page) {
            (Some(Ok(image)), _) => stage(c).child(picture(image.clone())),
            (Some(Err(why)), _) | (None, Some(Err(why))) => {
                let id = ElementId::Name(format!("sketch-again-{key}").into());
                let again = kit::button(id, "Retry", c).on_click(cx.listener(|row, _, _, cx| {
                    // The card under it opens the sketch.
                    cx.stop_propagation();
                    row.sketch_again(cx);
                }));
                stage(c)
                    .child(format!("The sketch cannot be shown: {why}"))
                    .child(again)
            }
            _ => stage(c),
        };
        let (store, path) = (store.clone(), self.path.clone());
        frame(c)
            .my(px(0.))
            .id(ElementId::Name(format!("sketch-{key}").into()))
            .debug_selector(|| "chat-sketch".into())
            .cursor_pointer()
            .on_click(move |_, _, cx| {
                let path = path.clone();
                store.update(cx, |_, cx| cx.emit(ShowFile { path, line: None }));
            })
            .child(top)
            .child(below)
            .into_any_element()
    }
}
