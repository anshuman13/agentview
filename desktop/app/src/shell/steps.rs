// Back and Forward in the window: what it shows as a place of the trail, going to one again, and the keys, mouse buttons
// and swipe that ask for it. A page tells its open item with `place` and shows it again with `go_to`.
use gpui_kit::*;

use super::history::{Place, Spot};
use super::{Back, Forward, Shell};
use crate::hub::home;
use crate::sidebar::Page;
use crate::store::NEW;
use crate::theme::keys;
use tilework_gpui::swipe::Swipe;

impl Shell {
    // What shows now; none while a chat, a file, the trips or the pull requests are on their way.
    fn here(&self, cx: &App) -> Option<Place> {
        let sidebar = self.sidebar.read(cx);
        let page = sidebar.page;
        let chat = if page == Page::Chat || page.is_workspace() {
            Some(self.chat_on(page, cx)?.to_owned())
        } else {
            None
        };
        let spot = match page {
            Page::Chat => Spot::default(),
            Page::Files | Page::Search | Page::Changes => {
                let workspace = self.workspace.read(cx);
                if chat.as_deref() != Some(workspace.chat()) {
                    return None;
                }
                workspace.editor.read(cx).place()?
            }
            Page::Home => self.home.read(cx).place(),
            Page::Tasks => self.tasks.read(cx).place(cx),
            Page::Meetings => self.meetings.read(cx).place(),
            Page::Wiki => self.wiki.read(cx).place(),
            Page::Memory => self.memory.read(cx).place(cx),
            Page::Board | Page::Projects => self.board.read(cx).place(cx),
            Page::Jobs => self.jobs.read(cx).place(),
            Page::HubSearch => self.hub_search.read(cx).place(),
            Page::Summary => self.summary.read(cx).place(),
            Page::Finance => self.finance.read(cx).place(),
            Page::Travel => self.travel.read(cx).place()?,
            Page::Deploy => self.deploy.read(cx).place(),
            Page::Mcp => self.mcp.read(cx).place(),
            Page::Usage => self.usage.read(cx).place(),
            Page::Settings => self.settings.read(cx).place(),
            Page::Design => self.design.read(cx).place(),
            Page::Sketches => self.sketches.read(cx).place(),
            Page::Needs | Page::Project => self.chat_list.read(cx).place(cx),
            Page::AllChats => self.all_chats.read(cx).place(),
            Page::GitHub => self.pulls.read(cx).place()?,
        };
        Some(Place { page, chat, spot })
    }

    // The open chat, once it is here.
    fn chat<'a>(&self, cx: &'a App) -> Option<&'a str> {
        let store = self.store.read(cx);
        Some(store.chat_id()).filter(|id| store.chats.settled && !id.is_empty())
    }

    // The page of a new chat is a place of its own to go back from.
    fn chat_on<'a>(&self, page: Page, cx: &'a App) -> Option<&'a str> {
        match self.store.read(cx).fresh() {
            Some(_) if page == Page::Chat => Some(NEW),
            _ => self.chat(cx),
        }
    }

    // Shows the item on its page again; false when it is gone, and then nothing changed.
    fn go_to(&mut self, place: &Place, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let spot = &place.spot;
        match place.page {
            Page::Chat => true,
            Page::Files | Page::Search | Page::Changes => self.workspace.update(cx, |w, cx| w.go_to(spot, window, cx)),
            Page::Home => self.home.update(cx, |p, cx| p.go_to(spot, window, cx)),
            Page::Tasks => self.tasks.update(cx, |p, cx| p.go_to(spot, window, cx)),
            Page::Meetings => self.meetings.update(cx, |p, cx| p.go_to(spot, window, cx)),
            Page::Wiki => self.wiki.update(cx, |p, cx| p.go_to(spot, window, cx)),
            Page::Memory => self.memory.update(cx, |p, cx| p.go_to(spot, window, cx)),
            Page::Board | Page::Projects => self.board.update(cx, |p, cx| {
                p.show_projects(place.page == Page::Projects, window, cx);
                p.go_to(spot, window, cx)
            }),
            Page::Jobs => self.jobs.update(cx, |p, cx| p.go_to(spot, window, cx)),
            Page::HubSearch => self.hub_search.update(cx, |p, cx| p.go_to(spot, window, cx)),
            Page::Summary => self.summary.update(cx, |p, cx| p.go_to(spot, window, cx)),
            Page::Finance => self.finance.update(cx, |p, cx| p.go_to(spot, window, cx)),
            Page::Travel => self.travel.update(cx, |p, cx| p.go_to(spot, window, cx)),
            Page::Deploy => self.deploy.update(cx, |p, cx| p.go_to(spot, window, cx)),
            Page::Mcp => self.mcp.update(cx, |p, cx| p.go_to(spot, window, cx)),
            Page::Usage => self.usage.update(cx, |p, cx| p.go_to(spot, window, cx)),
            Page::Settings => self.settings.update(cx, |p, cx| p.go_to(spot, window, cx)),
            Page::Design => self.design.update(cx, |p, cx| p.go_to(spot, window, cx)),
            Page::Sketches => self.sketches.update(cx, |p, cx| p.go_to(spot, window, cx)),
            Page::Needs | Page::Project => self.chat_list.update(cx, |p, cx| p.go_to(spot, window, cx)),
            Page::AllChats => self.all_chats.update(cx, |p, cx| p.go_to(spot, cx)),
            Page::GitHub => self.pulls.update(cx, |p, cx| p.go_to(spot, window, cx)),
        }
    }

    // Notes where the window is, after every change of a page, the chat or the editor's place.
    pub(super) fn trace(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(to) = self.going.take() {
            let sidebar = self.sidebar.read(cx);
            if sidebar.page == to.page && sidebar.selected(cx) == to.chat.as_deref() {
                let here = self.chat(cx).is_some_and(|id| id == self.workspace.read(cx).chat());
                if !here {
                    self.going = Some(to);
                    return;
                }
                self.go_to(&to, window, cx);
            }
        }
        if let Some(here) = self.here(cx) {
            let walked = here
                .page
                .is_workspace()
                .then(|| self.workspace.read(cx).editor.read(cx).walked());
            self.trail.see(here, walked.flatten());
        }
    }

    // False when there is no such place, and then nothing changed.
    pub(super) fn travel(&mut self, back: bool, window: &mut Window, cx: &mut Context<Self>) -> bool {
        self.trace(window, cx);
        if !self.trail.has(back) {
            return false;
        }
        self.close_overlay(window, cx);
        let mut trail = std::mem::take(&mut self.trail);
        let went = trail.step(back, |to| self.show_place(to, window, cx));
        self.trail = trail;
        went
    }

    fn show_place(&mut self, to: &Place, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let here = to.chat.is_none() || self.chat_on(to.page, cx) == to.chat.as_deref();
        let open = |id: &String| self.store.read(cx).chats.rows().any(|c| c.id == *id);
        if !here && !to.chat.as_ref().is_some_and(open) {
            return false;
        }
        if here && !self.go_to(to, window, cx) {
            return false;
        }
        self.going = None;
        if !here && let Some(id) = &to.chat {
            self.sidebar.update(cx, |b, cx| b.open_chat(id, cx));
            // The file waits until the chat's tabs are here.
            self.going = to.page.is_workspace().then(|| to.clone());
        }
        if self.sidebar.read(cx).page != to.page {
            self.sidebar.update(cx, |b, cx| b.open_page(to.page, cx));
            self.follow_page(window, cx);
            // Some pages start at their top when they open.
            if here {
                self.go_to(to, window, cx);
            }
            if to.page == Page::Home {
                keys::again(home::CONTEXT, window, cx);
            }
        }
        cx.notify();
        true
    }

    pub(super) fn on_back(&mut self, _: &Back, window: &mut Window, cx: &mut Context<Self>) {
        self.travel(true, window, cx);
    }

    pub(super) fn on_forward(&mut self, _: &Forward, window: &mut Window, cx: &mut Context<Self>) {
        self.travel(false, window, cx);
    }

    // Hears every scroll and mouse button before the page does; painted first.
    pub(super) fn gestures(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let scroll = cx.listener(|s, ev: &ScrollEvent, window, cx| s.swiped(ev, window, cx));
        let press = cx.listener(|s, ev: &MouseDownEvent, window, cx| {
            if let MouseButton::Navigate(way) = ev.button {
                cx.stop_propagation();
                s.travel(way == NavigationDirection::Back, window, cx);
            }
        });
        canvas(
            |_, _, _| (),
            move |_, (), window, _| {
                window.on_mouse_event(move |ev: &ScrollEvent, phase, window, cx| {
                    if phase == DispatchPhase::Capture {
                        scroll(ev, window, cx);
                    }
                });
                window.on_mouse_event(move |ev: &MouseDownEvent, phase, window, cx| {
                    if phase == DispatchPhase::Capture {
                        press(ev, window, cx);
                    }
                });
            },
        )
        .absolute()
    }

    fn swiped(&mut self, ev: &ScrollEvent, window: &mut Window, cx: &mut Context<Self>) {
        let swipe = cx.default_global::<Swipe>();
        if ev.touch_phase == TouchPhase::Moved && swipe.is_spent(ev.delta) {
            cx.stop_propagation();
            return;
        }
        swipe.feed(ev.delta, ev.touch_phase);
        let edge = swipe.edge().filter(|back| self.trail.has(*back));
        if self.edge != edge {
            self.edge = edge;
            cx.notify();
        }
        if ev.touch_phase == TouchPhase::Ended {
            // After the page has seen this event too, which can still claim the gesture.
            cx.defer_in(window, |s, window, cx| {
                if let Some(back) = cx.default_global::<Swipe>().finish() {
                    s.travel(back, window, cx);
                }
            });
        }
    }
}
