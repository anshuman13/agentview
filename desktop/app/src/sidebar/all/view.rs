// How the All chats page draws: the search field and the filter, the chats by time, the bar over picked ones and the
// question before a delete.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::rules::{self, Chat, Filter, Group};
use super::{AllChats, Deed, Question, Said};
use crate::sidebar::list_page::{column, head};
use crate::sidebar::parts;
use crate::theme::Colors;
use crate::theme::menu::{self, Entry};
use crate::theme::{Theme, dialog, keys, kit, tokens};
use crate::time::now_ms;

const TITLE: &str = "All chats";
const LEAD_W: Pixels = px(18.);
const ARCHIVED_W: Pixels = px(80.);
const USED_W: Pixels = px(86.);

// Why nothing is listed, on the left edge of the title.
fn muted(text: &'static str, c: &Colors) -> Div {
    div()
        .line_height(tokens::LINE_READING)
        .text_color(c.fg_muted)
        .child(text)
}

// What could not be loaded or searched: a grey line with Retry.
fn failed(text: &'static str, retry: Stateful<Div>, c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_12)
        .min_h(tokens::ROW_H)
        .px(tokens::SPACE_12)
        .py(tokens::SPACE_8)
        .rounded(tokens::R_CARD)
        .bg(c.background_quiet)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(div().flex_1().min_w_0().child(text))
        .child(retry)
}

impl AllChats {
    fn filter_el(&self, cx: &Context<Self>) -> impl IntoElement {
        let entries = Filter::ALL
            .into_iter()
            .map(|f| {
                let page = cx.entity();
                Entry::toggle(f.label(), f == self.filter, move |_, cx| {
                    page.update(cx, |p, cx| p.narrow(f, cx));
                })
            })
            .collect();
        menu::choose("all-filter", entries).tall()
    }

    // The search, the filter, and Delete all while archived chats show.
    fn tools(&self, archived: bool, c: &Colors, cx: &Context<Self>) -> Div {
        let whole = self.filter == Filter::Archived && self.query(cx).is_empty() && self.picked.is_empty();
        let all = (whole && archived && self.busy.is_none()).then(|| {
            kit::button("all-delete", "Delete all", c)
                .debug_selector(|| "all-delete".into())
                .ml(tokens::SPACE_8)
                .on_click(cx.listener(|p, _, _, cx| {
                    let (ids, agreed) = (None, None);
                    p.run(Deed::Delete { ids, agreed }, cx);
                }))
        });
        div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .mb(tokens::SPACE_12)
            .child(kit::search_small(&self.search, c).flex_1())
            .child(self.filter_el(cx))
            .children(all)
    }

    // A sign, or the tick of an archived chat: it shows while you point at the row, and on every row once one is picked.
    fn lead(&self, chat: &Chat, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        if self.filter != Filter::Archived {
            return parts::chat_state(chat.id, chat.state, chat.at, c)
                .w(LEAD_W)
                .justify_center();
        }
        let on = self.picked.iter().any(|p| p == chat.id);
        let id = chat.id.to_owned();
        div()
            .id(SharedString::from(format!("all-pick-{id}")))
            .debug_selector(|| format!("all-pick-{id}"))
            .flex()
            .flex_none()
            .items_center()
            .justify_center()
            .w(LEAD_W)
            .h(parts::CHAT_LINE)
            .when(self.picked.is_empty(), |d| {
                d.opacity(0.).group_hover(kit::ROW_GROUP, |s| s.opacity(1.))
            })
            .child(kit::pick_mark(on, true, c).mt_0())
            .on_click(cx.listener(move |p, _, _, cx| {
                cx.stop_propagation();
                if p.busy.is_none() {
                    p.pick(&id, cx);
                }
            }))
    }

    fn row(&self, chat: &Chat, words: &[String], c: &Colors, cx: &Context<Self>) -> kit::Stop {
        let id = chat.id.to_owned();
        let on = self.picked.contains(&id);
        let hover = c.list_hover;
        let bold = HighlightStyle {
            font_weight: Some(FontWeight::MEDIUM),
            ..HighlightStyle::default()
        };
        let line = chat.line.map(|text| {
            let marks = rules::marks(text, words).into_iter().map(|r| (r, bold));
            div()
                .truncate()
                .text_size(tokens::TEXT_META)
                .line_height(tokens::LINE_SMALL)
                .text_color(c.fg_muted)
                .child(StyledText::new(text.to_owned()).with_highlights(marks))
        });
        let meta = |text: String| div().flex_none().text_color(c.fg_muted).child(text);
        let archived = (chat.archived && self.filter == Filter::All).then(|| meta("Archived".to_owned()).w(ARCHIVED_W));
        let row = div()
            .id(SharedString::from(format!("all-{id}")))
            .debug_selector(|| format!("all-{id}"))
            .group(kit::ROW_GROUP)
            .relative()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .text_size(tokens::TEXT_SMALL)
            .line_height(tokens::LINE_BODY)
            .text_color(c.fg_strong)
            .min_h(px(if chat.line.is_some() { 52. } else { 36. }))
            .py(tokens::SPACE_4)
            .px(tokens::SPACE_8)
            .rounded(tokens::R_CONTROL)
            .cursor_pointer()
            .when(on, |d| d.bg(c.list_selected))
            .when(!on, |d| d.hover(move |d| d.bg(hover)))
            .child(self.lead(chat, c, cx))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(kit::cut(rules::named(chat.title).to_owned()))
                    .children(line),
            )
            .children(archived)
            .child(meta(rules::used(chat.at as i64, now_ms())).w(USED_W).text_right())
            .on_click(cx.listener(move |p, _, _, cx| {
                if p.picked.is_empty() {
                    p.open(&id, cx);
                } else if p.busy.is_none() {
                    p.pick(&id, cx);
                }
            }));
        kit::stop(row, c, cx)
    }

    fn group(&self, group: &Group<Chat>, c: &Colors, cx: &Context<Self>) -> Div {
        let label = group.label.clone();
        let open = self.folds.get(&label).copied().unwrap_or(group.open);
        let name = if open { "chevron-down" } else { "chevron-right" };
        let strong = c.fg_strong;
        let head = div()
            .id(SharedString::from(format!("all-group-{label}")))
            .debug_selector(|| format!("all-group-{label}"))
            .relative()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .h(tokens::ROW_H)
            .px(tokens::SPACE_8)
            .rounded(tokens::R_CONTROL)
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg_muted)
            .cursor_pointer()
            .hover(move |d| d.text_color(strong))
            .child(kit::icon(name, tokens::ICON_ROW, c.fg_muted))
            .child(label.clone())
            .on_click(cx.listener(move |p, _, _, cx| {
                p.folds.insert(label.clone(), !open);
                cx.notify();
            }));
        let rows = group.rows.iter().filter(|_| open).map(|r| self.row(r, &[], c, cx));
        div()
            .flex()
            .flex_col()
            .mb(tokens::SPACE_4)
            .child(kit::stop(head, c, cx))
            .children(rows)
    }

    // What a search found, the last used first. The names stand there before what was said is searched.
    fn results(&self, chats: &[Chat], words: &[String], c: &Colors, cx: &Context<Self>) -> Div {
        let list = div()
            .flex()
            .flex_col()
            .children(chats.iter().map(|r| self.row(r, words, c, cx)));
        match self.said {
            Said::Asking if chats.is_empty() => list.child(kit::loading_lines("all-searching", 6)),
            Said::Failed => {
                let retry = kit::button("all-search-retry", "Retry", c).on_click(cx.listener(|p, _, _, cx| p.look(cx)));
                list.child(failed("What was said could not be searched.", retry, c))
            }
            Said::Rest if chats.is_empty() => list.child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .py(tokens::SPACE_24)
                    .child(muted("No chat matches", c))
                    .child(
                        kit::button("all-clear", "Clear search", c).on_click(cx.listener(|p, _, window, cx| {
                            p.search.update(cx, |f, cx| f.set_value("", window, cx));
                            p.look(cx);
                        })),
                    ),
            ),
            _ => list,
        }
    }

    fn body(&self, c: &Colors, cx: &Context<Self>) -> Div {
        let sidebar = self.sidebar.read(cx);
        let words = rules::words(&self.query(cx));
        let archived = self.filter == Filter::Archived;
        let no_saved = !archived && !sidebar.read;
        let no_bin = (archived || !words.is_empty()) && sidebar.bin.is_none();
        let has_bin = sidebar.bin.as_ref().is_some_and(|b| !b.is_empty());
        let chats = self.shown(sidebar, cx);
        let page = div().flex().flex_col();
        // Another filter or a search can still have something to show.
        let whole = self.filter == Filter::All && words.is_empty();
        let tools = |page: Div, on: bool| page.when(on, |d| d.child(self.tools(has_bin, c, cx)));
        if no_saved && sidebar.failed || no_bin && sidebar.bin_failed {
            let retry = kit::button("all-retry", "Retry", c)
                .on_click(cx.listener(|p, _, _, cx| p.sidebar.update(cx, |s, cx| s.load_saved(cx))));
            return tools(page, !whole).child(failed("The chats could not be loaded.", retry, c));
        }
        if no_saved || no_bin {
            return tools(page, !whole).child(kit::loading_lines("all-loading", 6));
        }
        if !words.is_empty() {
            return tools(page, true).child(self.results(&chats, &words, c, cx));
        }
        if chats.is_empty() {
            let new = whole.then(|| {
                kit::primary("all-first", "New chat", "", c)
                    .font_weight(FontWeight::NORMAL)
                    .on_click(cx.listener(|p, _, _, cx| p.sidebar.update(cx, |s, cx| s.new_here(cx))))
            });
            let tooled = !whole || has_bin;
            let nothing = muted(self.filter.nothing(), c)
                .mb(tokens::SPACE_8)
                .when(tooled, |d| d.pt(tokens::SPACE_24));
            return tools(page, tooled).child(nothing).child(div().flex().children(new));
        }
        let groups = rules::groups(chats, |r| r.at, now_ms());
        tools(page, true).children(groups.iter().map(|g| self.group(g, c, cx)))
    }

    // At the foot: what it does now, what it did or why that failed, else what can be done with the picked chats.
    fn foot(&self, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        if let Some(busy) = &self.busy {
            return Some(kit::note(busy.clone(), c.fg_muted, vec![], c));
        }
        if let Some(note) = &self.note {
            let retry = note.failed.clone().map(|deed| {
                kit::button("all-again", "Retry", c).on_click(cx.listener(move |p, _, _, cx| p.run(deed.clone(), cx)))
            });
            let close = kit::icon_button("all-note", "Close", "close", c).on_click(cx.listener(|p, _, _, cx| {
                p.note = None;
                cx.notify();
            }));
            let tone = if note.failed.is_some() { c.err } else { c.fg_strong };
            let end = retry.into_iter().chain([close]).collect();
            return Some(kit::note(note.text.clone(), tone, end, c));
        }
        if self.picked.is_empty() {
            return None;
        }
        let restore = kit::primary("all-restore", "Restore", "", c)
            .font_weight(FontWeight::NORMAL)
            .debug_selector(|| "all-restore".into())
            .on_click(cx.listener(|p, _, _, cx| p.run(Deed::Restore(p.picked.clone()), cx)));
        let delete = kit::button("all-delete-picked", "Delete for good", c)
            .debug_selector(|| "all-delete-picked".into())
            .text_color(c.err)
            .on_click(cx.listener(|p, _, _, cx| {
                let ids = Some(p.picked.clone());
                p.run(Deed::Delete { ids, agreed: None }, cx);
            }));
        let close = kit::icon_button("all-unpick", "Close", "close", c).on_click(cx.listener(|p, _, _, cx| {
            p.picked.clear();
            cx.notify();
        }));
        let text = format!("{} selected", self.picked.len());
        Some(kit::note(text, c.fg_strong, vec![restore, delete, close], c))
    }

    fn question_el(&self, cx: &Context<Self>) -> Option<impl IntoElement + use<>> {
        let Question { ids, unmerged } = self.question.as_ref()?;
        let (title, text) = rules::question(ids.as_ref().map(Vec::len), unmerged);
        let yes = cx.listener(|p: &mut Self, _, _, cx| {
            if let Some(q) = p.question.take() {
                p.delete(q.ids, q.unmerged, cx);
            }
        });
        let no = cx.listener(|p: &mut Self, _, _, cx| {
            p.question = None;
            cx.notify();
        });
        Some(dialog::dialog("all-question", title, text, "Delete for good", yes, no).for_good())
    }
}

impl Render for AllChats {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let page = kit::page("all-scroll", column(TITLE, self.body(&c, cx), &c)).track_scroll(&self.scroll);
        let root = div()
            .flex()
            .flex_col()
            .size_full()
            .child(head(&self.sidebar, TITLE, None, &c))
            .child(div().flex_1().min_h_0().child(page));
        keys::over(div().id("all-page"), "ChatLists", Some(&self.scroll))
            .track_focus(&self.focus)
            .size_full()
            .child(kit::noted(root, self.foot(&c, cx)))
            .children(self.question_el(cx))
    }
}
