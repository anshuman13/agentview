// The window's content: the `Shell` of the Mac in use. Picking another Mac puts a new one in its place, since every view
// holds its Mac's address, with what was typed saved first as on a quit.
use std::path::PathBuf;

use gpui_kit::*;

use super::Shell;
use super::quick::QuickEntry;
use crate::net::{Api, server_of};
use crate::settings::UseMac;
use crate::settings::prefs::Prefs;
use crate::sidebar::Page;
use crate::store::Store;

pub struct Root {
    pub shell: Entity<Shell>,
    dir: PathBuf,
    _picked: Subscription,
}

impl Root {
    pub fn new(quick: QuickEntry, dir: PathBuf, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let shell = Self::open(quick, dir.clone(), window, cx);
        Self {
            _picked: Self::follow(&shell, window, cx),
            shell,
            dir,
        }
    }

    fn open(quick: QuickEntry, dir: PathBuf, window: &mut Window, cx: &mut Context<Self>) -> Entity<Shell> {
        let store = Store::connect(Api::new(server_of(&Prefs::of(cx).mac)), "", cx);
        cx.new(|cx| Shell::new(store, quick, dir, window, cx))
    }

    fn follow(shell: &Entity<Shell>, window: &mut Window, cx: &mut Context<Self>) -> Subscription {
        let settings = shell.read(cx).settings.clone();
        cx.subscribe_in(&settings, window, |r, _, _: &UseMac, window, cx| r.switch(window, cx))
    }

    fn switch(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (quick, side, page) = self.shell.update(cx, |s, cx| {
            s.close_overlay(window, cx);
            s.save_typed(cx);
            s.send_held(cx);
            let side = s.sidebar.read(cx);
            (std::mem::take(&mut s.quick), side.shown, side.page)
        });
        self.shell = Self::open(quick, self.dir.clone(), window, cx);
        self._picked = Self::follow(&self.shell, window, cx);
        self.shell.update(cx, |s, cx| {
            s.sidebar.update(cx, |b, _| b.shown = side);
            // Picked in the status bar, the new Mac opens on its chats.
            if page == Page::Settings {
                s.show_settings("Macs", window, cx);
            }
        });
        cx.notify();
    }
}

impl Render for Root {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        self.shell.clone()
    }
}

#[cfg(test)]
mod tests {
    use gpui_kit::{TestAppContext, VisualTestContext, WindowAppearance};
    use serde_json::json;

    use super::super::open_file_tests::go;
    use super::{Page, Prefs, QuickEntry, Root};
    use crate::settings::prefs;
    use crate::shell::{FocusComposer, wake};
    use crate::theme::Theme;

    #[gpui_kit::test]
    fn another_mac_takes_the_window_and_the_old_one_is_let_go(cx: &mut TestAppContext) {
        cx.executor().allow_parking();
        let dir = std::env::temp_dir().join(format!("agentview-root-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        cx.update(|cx| {
            gpui_kit::init(cx);
            cx.set_global(crate::held::Unsaved::open(&dir));
            prefs::apply(Prefs::load(&dir), cx);
            Theme::follow(WindowAppearance::Dark, cx);
            wake::stand(true, true, cx);
        });
        let at = dir.clone();
        let (root, cx) = cx.add_window_view(|window, cx| Root::new(QuickEntry::default(), at, window, cx));
        let state = |cx: &mut VisualTestContext| {
            cx.update(|window, cx| {
                let shell = root.read(cx).shell.clone();
                let s = shell.read(cx).state(window, cx);
                json!([s["page"], s["settings"]["server"], s["composer"]])
            })
        };
        let first = root.read_with(cx, |r, _| r.shell.clone());
        first.update_in(cx, |s, window, cx| s.focus_composer(&FocusComposer, window, cx));
        cx.simulate_input("half a thought");
        go(&first, Page::Settings, cx);
        let (old, store) = first.read_with(cx, |s, _| (first.downgrade(), s.store.downgrade()));
        let settings = first.read_with(cx, |s, _| s.settings.clone());
        drop(first);
        let mac = serde_json::from_value(json!({ "name": "Studio", "url": "http://0.0.0.0:9" })).unwrap();
        settings.update_in(cx, |s, window, cx| s.use_mac(&mac, window, cx));
        drop(settings);
        cx.run_until_parked();
        assert_eq!(state(cx), json!(["settings", "http://0.0.0.0:9", "half a thought"]));
        assert_eq!(Prefs::load(&dir).mac, "http://0.0.0.0:9");
        assert!(old.upgrade().is_none(), "the old window content still runs");
        assert!(store.upgrade().is_none(), "the old Mac's stream is still open");
    }
}
