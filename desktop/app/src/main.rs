use agentview_desktop::shell::{self, instance, link, system};
use agentview_desktop::theme::icons;
use gpui_kit::App;

fn main() {
    let dir = instance::data_dir();
    let Some((links, raises)) = instance::claim(&dir) else {
        return;
    };
    thin_text();
    let app = system::application().with_assets(icons::Assets);
    app.on_reopen(|cx: &mut App| {
        shell::menubar::start();
        shell::raise(false, cx)
    });
    app.on_open_urls(move |urls| {
        let _ = links.send_blocking(urls.iter().find_map(|u| link::chat_target(u)));
    });
    app.run(move |cx| {
        dock_icon();
        shell::run(dir, raises, cx)
    });
}

// The bundle names its icon; a run outside one (cargo run, a test copy) sets it here.
#[cfg(target_os = "macos")]
fn dock_icon() {
    use objc2::{AllocAnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::NSData;
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let data = NSData::with_bytes(include_bytes!("../../icon.icns"));
    if let Some(image) = NSImage::initWithData(NSImage::alloc(), &data) {
        unsafe { NSApplication::sharedApplication(mtm).setApplicationIconImage(Some(&image)) };
    }
}

#[cfg(not(target_os = "macos"))]
fn dock_icon() {}

// macOS thickens the strokes of light text, which blurs it. gpui reads this preference once, before the first text.
#[cfg(target_os = "macos")]
fn thin_text() {
    use objc2_foundation::{NSUserDefaults, ns_string};
    NSUserDefaults::standardUserDefaults().setInteger_forKey(0, ns_string!("AppleFontSmoothing"));
}

#[cfg(not(target_os = "macos"))]
fn thin_text() {}
