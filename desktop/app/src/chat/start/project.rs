// The list under the project's button: the ones used last, a search for the rest, and any other folder.
use gpui_kit::component::input::Escape;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::{Start, rules};
use crate::net::Repo;
use crate::sidebar::Places;
use crate::theme::{Colors, kit, tokens};
use crate::workspace::files::fetch;

impl Start {
    pub(super) fn list(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.listing {
            return self.close(window, cx);
        }
        self.listing = true;
        self.query.update(cx, |q, cx| {
            q.set_value("", window, cx);
            q.focus(window, cx);
        });
        let api = self.store.read(cx).api();
        fetch(
            cx,
            move || {
                let repos = api.repos()?;
                let chats = api.saved_sessions().unwrap_or_default();
                // A chat in its own copy counts for its project.
                let trees = api.worktrees();
                let root = String::new();
                Ok::<_, String>((Places { repos, trees, root }, chats))
            },
            |s, got, cx| {
                // Without an answer the last list stays, and Another folder works too.
                if let Ok((places, chats)) = got {
                    (s.places, s.chats) = (places, chats);
                    cx.notify();
                }
            },
        );
        cx.notify();
    }

    pub(super) fn shown(&self, cx: &App) -> Vec<&Repo> {
        rules::projects(&self.places, &self.chats, &self.query.read(cx).value())
    }

    pub(super) fn pick_first(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(cwd) = self.shown(cx).first().map(|r| r.cwd.clone()) {
            self.pick(&cwd, window, cx);
        }
    }

    fn pick(&mut self, cwd: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.store.update(cx, |s, cx| s.new_in(cwd, cx));
        self.close(window, cx);
    }

    fn other(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.close(window, cx);
        crate::sidebar::parts::pick_folder(cx, |s: &mut Self, cwd, cx| {
            s.store.update(cx, |s, cx| s.new_in(&cwd, cx));
        });
    }

    pub(super) fn projects(&self, c: &Colors, _: &Window, cx: &Context<Self>) -> impl IntoElement + use<> {
        let here = self.store.read(cx).fresh().map(|f| f.cwd.as_str());
        let row = |id: SharedString, name: SharedString| {
            div()
                .id(id)
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .px(tokens::SPACE_8)
                .py(tokens::SPACE_6)
                .rounded(tokens::R_ROW)
                .cursor_pointer()
                .hover(|d| d.bg(c.list_hover))
                .child(div().flex_1().min_w_0().truncate().child(name))
        };
        let rows = self.shown(cx).into_iter().map(|r| {
            let cwd = r.cwd.clone();
            row(format!("start-in-{cwd}").into(), r.name.clone().into())
                .when(here == Some(&cwd), |d| {
                    d.child(kit::icon("check", tokens::ICON, c.fg_muted))
                })
                .on_click(cx.listener(move |s, _, window, cx| s.pick(&cwd, window, cx)))
        });
        let list = div()
            .id("start-projects")
            .flex()
            .flex_col()
            .max_h(px(260.))
            .overflow_y_scroll()
            .children(rows);
        let other = row("start-in-other".into(), "Another folder".into())
            .on_click(cx.listener(|s, _, window, cx| s.other(window, cx)));
        let panel = div()
            .occlude()
            .flex()
            .flex_col()
            .w(px(260.))
            .p(tokens::SPACE_4)
            .rounded(tokens::R_MENU)
            .border_1()
            .border_color(c.border_strong)
            .bg(c.surf_overlay)
            .shadow_lg()
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg)
            .capture_action(cx.listener(|s, _: &Escape, window, cx| {
                cx.stop_propagation();
                s.close(window, cx);
            }))
            .on_mouse_down_out(cx.listener(|s, _, window, cx| s.close(window, cx)))
            .child(kit::search_small(&self.query, c).mb(tokens::SPACE_4))
            .child(list)
            .child(div().h(tokens::LINE).my(tokens::SPACE_4).bg(c.border))
            .child(other);
        div()
            .absolute()
            .left_0()
            .top(tokens::SPACE_32)
            .child(deferred(anchored().snap_to_window_with_margin(tokens::SPACE_8).child(panel)).with_priority(1))
    }
}
