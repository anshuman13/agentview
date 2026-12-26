// The line above the box after the last answer in the open chat: the next chat that waits, with Open. The app never opens
// it by itself.
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::protocol::LiveChat;
use crate::sidebar::next_waiting;
use crate::store::Store;
use crate::theme::{Colors, kit, tokens};

pub fn next(store: &Store) -> Option<&LiveChat> {
    let here = store.answered().filter(|_| store.chats.asks.is_empty())?;
    next_waiting(&store.chats.live, here)
}

pub fn title(chat: &LiveChat) -> &str {
    if chat.title.is_empty() { "New chat" } else { &chat.title }
}

pub fn line(store: &Entity<Store>, c: &Colors, cx: &App) -> Option<Div> {
    let chat = next(store.read(cx))?;
    let (id, store) = (chat.id.clone(), store.clone());
    let open = kit::primary("next-open", "Open", "", c)
        .debug_selector(|| "next-open".into())
        .on_click(move |_, _, cx| store.update(cx, |s, cx| s.open(&id, cx)));
    let said = kit::cut(format!("Next: {}", title(chat)));
    let line = div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_12)
        .px(tokens::SPACE_12)
        .py(tokens::SPACE_8)
        .rounded(tokens::R_CARD)
        .bg(c.background_quiet)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg)
        .child(div().flex_1().min_w_0().child(said))
        .child(open);
    Some(div().flex_none().px(tokens::SPACE_16).pb(tokens::SPACE_8).child(line))
}
