use agentview_desktop::shell::{self, instance};
use gpui_kit::{App, application, assets};

fn main() {
    let dir = instance::data_dir();
    let Some(raises) = instance::claim(&dir) else {
        return;
    };
    let app = application().with_assets(assets::Assets);
    app.on_reopen(|cx: &mut App| shell::raise(false, cx));
    app.run(move |cx| shell::run(dir, raises, cx));
}
