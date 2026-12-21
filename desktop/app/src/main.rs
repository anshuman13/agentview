use agentview_desktop::shell::{self, instance, link};
use agentview_desktop::theme::icons;
use gpui_kit::{App, application};

fn main() {
    let dir = instance::data_dir();
    let Some((links, raises)) = instance::claim(&dir) else {
        return;
    };
    let app = application().with_assets(icons::Assets);
    app.on_reopen(|cx: &mut App| shell::raise(false, cx));
    app.on_open_urls(move |urls| {
        let _ = links.send_blocking(urls.iter().find_map(|u| link::chat_target(u)));
    });
    app.run(move |cx| shell::run(dir, raises, cx));
}
