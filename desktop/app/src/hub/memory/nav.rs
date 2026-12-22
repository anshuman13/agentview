// The Memory page's list in the side column: Overview with how many memories wait, the memories of Work and Personal,
// and the folders with rule or memory files.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::groups::name_of;
use super::{Memory, Place};
use crate::sidebar::parts;
use crate::theme::{Theme, kit, tokens};

pub struct Nav {
    memory: Entity<Memory>,
    _sub: Subscription,
}

impl Nav {
    pub fn new(memory: Entity<Memory>, cx: &mut Context<Self>) -> Self {
        Self {
            _sub: cx.observe(&memory, |_, _, cx| cx.notify()),
            memory,
        }
    }

    fn row(&self, icon: &str, label: &str, to: Place, count: Option<Div>, cx: &App) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let id = match &to {
            Place::Overview => "memory-to-overview".to_string(),
            Place::Profile(p) => format!("memory-to-{p}"),
            Place::Folder(path) => format!("memory-to-{path}"),
        };
        let on = self.memory.read(cx).place == to;
        let memory = self.memory.clone();
        parts::nav_row(id, icon, label.to_string(), (on, false), &c)
            .children(count)
            .on_click(move |_, window, cx| memory.update(cx, |m, cx| m.go(to.clone(), window, cx)))
    }
}

impl Render for Nav {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let all = self.memory.read(cx).all(cx);
        let waiting = (!all.waiting.is_empty()).then(|| parts::count_pill(all.waiting.len(), &c));
        let number = |p: &str| {
            let rows = all.yours.iter().chain(&all.stale);
            let n = rows.filter(|f| super::profile_of(f) == p).count();
            (n > 0).then(|| kit::meta(n.to_string(), c.fg_muted))
        };
        let folders: Vec<_> = all
            .projects
            .iter()
            .map(|f| self.row("folder", name_of(&f.path), Place::Folder(f.path.clone()), None, cx))
            .collect();
        let section = |name: &'static str| parts::section(name, name, None, &c).mt(tokens::SPACE_12);
        div()
            .id("memory-nav")
            .flex()
            .flex_col()
            .size_full()
            .overflow_y_scroll()
            .restrict_scroll_to_axis()
            .pb(tokens::SPACE_8)
            .gap(tokens::SPACE_2)
            .child(parts::title("Memory", &c))
            .child(self.row("inbox", "Overview", Place::Overview, waiting, cx))
            .child(section("Remembered"))
            .child(self.row("briefcase", "Work", Place::Profile("work"), number("work"), cx))
            .child(self.row("person", "Personal", Place::Profile("personal"), number("personal"), cx))
            .when(!folders.is_empty(), |d| d.child(section("Projects")).children(folders))
    }
}
