// Pages not yet built in GPUI, each shown as the web app's framed page (`?page=<id>&frame`) in its own web view. A web
// view is made on first open and kept, hidden while another page shows, so it keeps its state.
use gpui_kit::*;
use gpui_webview::WebView;

use crate::net::SERVER;

// Page id and sidebar title: hub lists first, then the workbench pages.
pub const PAGES: &[(&str, &str)] = &[
    ("today", "Home"),
    ("tasks", "Tasks"),
    ("meetings", "Meetings"),
    ("wiki", "Library"),
    ("board", "Board"),
    ("jobs", "Routines"),
    ("summary", "Slack summary"),
    ("finance", "Finance"),
    ("travel", "Travel"),
    ("deploy", "Deploy"),
    ("mcp", "MCP servers"),
    ("usage", "Usage"),
    ("sketches", "Sketches"),
    ("settings", "Settings"),
];

pub fn url(page: &str) -> String {
    format!("{SERVER}/?page={page}&frame")
}

#[derive(Default)]
pub struct WebPages {
    views: Vec<(&'static str, Entity<WebView>)>,
    pub error: Option<String>,
}

impl WebPages {
    pub fn view(&self, page: &str) -> Option<&Entity<WebView>> {
        self.views.iter().find(|(p, _)| *p == page).map(|(_, v)| v)
    }

    pub fn opened(&self) -> Vec<&'static str> {
        self.views.iter().map(|(p, _)| *p).collect()
    }

    // Shows `page`'s web view, making it on first use, and hides the others; None hides all.
    pub fn show(&mut self, page: Option<&'static str>, window: &mut Window, cx: &mut App) {
        if let Some(page) = page.filter(|p| self.view(p).is_none()) {
            let builder = wry::WebViewBuilder::new().with_url(url(page));
            match WebView::build(builder, window, cx) {
                Ok(web) => self.views.push((page, cx.new(|_| web))),
                Err(e) => self.error = Some(format!("{page}: {e}")),
            }
        }
        for (p, v) in &self.views {
            let on = Some(*p) == page;
            v.update(cx, |w, _| if on { w.show() } else { w.hide() });
        }
    }
}
