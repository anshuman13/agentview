// The picture of the open page, with the real drawing of the Mac: these compare pixels.
use std::sync::Arc;

use gpui_kit::{AnyWindowHandle, AppContext as _, Entity, HeadlessAppContext, px, size};
use image::RgbaImage;

use super::Shell;
use super::open_file_tests::store;
use super::quick::QuickEntry;
use crate::page_picture::{Taken, take};
use crate::sidebar::Page;

const W: f32 = 1440.;
const H: f32 = 900.;

struct Drawn {
    cx: HeadlessAppContext,
    window: AnyWindowHandle,
    shell: Entity<Shell>,
}

impl Drawn {
    fn new() -> Self {
        let text = Arc::new(gpui_platform_apple::AppleTextSystem::new());
        let mut cx = HeadlessAppContext::with_platform(text, Arc::new(()), gpui_platform::current_headless_renderer);
        cx.allow_parking();
        let dir = std::env::temp_dir().join(format!("agentview-picture-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let store = cx.update(|cx| store(&dir, cx));
        let mut shell = None;
        let window = cx
            .open_window(size(px(W), px(H)), |window, cx| {
                let made = cx.new(|cx| Shell::new(store, QuickEntry::default(), dir, window, cx));
                shell = Some(made.clone());
                made
            })
            .unwrap();
        cx.run_until_parked();
        Self {
            cx,
            window: window.into(),
            shell: shell.unwrap(),
        }
    }

    fn go(&mut self, page: Page) {
        let shell = self.shell.clone();
        self.cx.update(|cx| {
            let sidebar = shell.read(cx).sidebar.clone();
            sidebar.update(cx, |b, cx| b.open_page(page, cx));
        });
        self.cx.run_until_parked();
    }

    fn take(&mut self) -> Result<Taken, &'static str> {
        self.cx
            .update_window(self.window, |_, window, cx| take(window, cx))
            .unwrap()
    }

    // As it is on the screen.
    fn screen(&mut self) -> RgbaImage {
        let drawn = self.cx.update_window(self.window, |_, window, cx| {
            window.refresh();
            window.draw(cx).clear(cx);
            window.render_to_image()
        });
        drawn.unwrap().unwrap()
    }

    fn type_key(&mut self, key: &str) {
        let shell = self.shell.clone();
        self.cx
            .update_window(self.window, |_, window, cx| {
                let settings = shell.read(cx).settings.clone();
                settings.update(cx, |s, cx| {
                    s.open("Models", window, cx);
                    // Configure is open, where the field is.
                    s.router_open = true;
                    s.router = Some(Default::default());
                    s.public = Some(Default::default());
                    s.key.update(cx, |k, cx| k.set_value(key.to_owned(), window, cx));
                });
            })
            .unwrap();
        self.cx.run_until_parked();
    }
}

#[test]
fn a_picture_has_the_middle_pane_alone() {
    let mut app = Drawn::new();
    app.go(Page::Finance);
    let taken = app.take().expect("a picture");
    let shell = app.shell.clone();
    let (side, chat) = app.cx.update(|cx| {
        let s = shell.read(cx);
        let side = s.sidebar.read(cx).width(px(W));
        (f32::from(side), s.chat_beside(px(W) - side, cx).expect("the chat"))
    });
    let screen = app.screen();
    let scale = screen.width() as f32 / W;
    assert!(((W - side - chat) * scale - taken.image.width() as f32).abs() <= 2.);
    assert!(taken.image.height() < screen.height());
    // It is the part of the screen right after the sidebar.
    let left = (side * scale).ceil() as u32;
    let top = (0..screen.height() - taken.image.height()).find(|top| {
        taken
            .image
            .enumerate_pixels()
            .all(|(x, y, p)| screen.get_pixel(left + x, top + y) == p)
    });
    assert!(top.is_some(), "not a part of the screen");
    assert_eq!(taken.note, None);
}

#[test]
fn a_key_that_is_typed_is_covered_in_the_picture() {
    let mut app = Drawn::new();
    app.go(Page::Settings);
    app.type_key("key");
    let (short, short_screen) = (app.take().expect("a picture").image, app.screen());
    app.type_key("a-much-longer-key");
    let (long, long_screen) = (app.take().expect("a picture").image, app.screen());
    // On the screen its dots tell how long it is.
    assert!(short_screen != long_screen);
    assert!(short == long);
}

#[test]
fn the_chat_alone_has_no_picture() {
    let mut app = Drawn::new();
    app.go(Page::Chat);
    assert_eq!(app.take().err(), Some("no page shows beside the chat"));
}
