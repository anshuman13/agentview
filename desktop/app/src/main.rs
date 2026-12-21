use gpui_kit::component::label::Label;
use gpui_kit::*;
use gpui_webview::WebView;

const SERVER: &str = "http://127.0.0.1:7777";

struct Hello {
    web: Entity<WebView>,
}

impl Render for Hello {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div()
            .flex()
            .size_full()
            .child(div().w(px(200.)).p_3().child(Label::new("AgentView")))
            .child(div().flex_1().child(self.web.clone()))
    }
}

fn main() {
    application().with_assets(assets::Assets).run(|cx| {
        init(cx);
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::centered(None, size(px(1200.), px(800.)), cx)),
            ..Default::default()
        };
        open_window(options, cx, |window, cx| {
            let builder = wry::WebViewBuilder::new().with_url(SERVER);
            let web = WebView::build(builder, window, cx).expect("web view");
            let web = cx.new(|_| web);
            cx.new(|_| Hello { web })
        })
        .detach_and_log_err(cx);
        cx.activate(true);
    });
}
