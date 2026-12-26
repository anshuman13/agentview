// What can be done to one claim and where it was said, for the rows of a page and of Review. The first acts are icons
// at the end of the row, which show on hover and on the row the keys act on; all of them are in the row's menu.
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};

use super::claims::{chat_of, proposal_source, state};
use super::rules::{self, REJECT_REASONS, Source};
use super::{View, Wiki};
use crate::hub::memory::OpenSession;
use crate::hub::rows::key;
use crate::theme::kit::Tip;
use crate::theme::menu::{self, Entry};
use crate::theme::{Theme, kit, tokens};

type Run = Rc<dyn Fn(&mut Wiki, &mut Window, &mut Context<Wiki>)>;

pub struct Act {
    label: SharedString,
    icon: &'static str,
    // It has an icon in the row too.
    first: bool,
    run: Run,
}

impl Act {
    fn new(
        label: impl Into<SharedString>,
        icon: &'static str,
        run: impl Fn(&mut Wiki, &mut Window, &mut Context<Wiki>) + 'static,
    ) -> Self {
        Self {
            label: label.into(),
            icon,
            first: false,
            run: Rc::new(run),
        }
    }

    fn first(mut self) -> Self {
        self.first = true;
        self
    }
}

pub fn entry(
    label: impl Into<SharedString>,
    icon: &'static str,
    cx: &Context<Wiki>,
    run: impl Fn(&mut Wiki, &mut Window, &mut Context<Wiki>) + 'static,
) -> Entry {
    let me = cx.entity().downgrade();
    Entry::new(label, icon, move |window, cx| {
        let _ = me.update(cx, |w, cx| run(w, window, cx));
    })
}

pub fn entries(acts: &[Act], cx: &Context<Wiki>) -> Rc<Vec<Entry>> {
    let all = acts.iter().map(|a| {
        let run = a.run.clone();
        entry(a.label.clone(), a.icon, cx, move |w, window, cx| run(w, window, cx))
    });
    Rc::new(all.collect())
}

impl Wiki {
    // `page` is the title of the claim's page, for the copied text.
    pub fn claim_acts(&self, f: &Row, page: &str, stale: bool, cx: &App) -> Vec<Act> {
        if state(f) == Some("proposed") {
            return self.proposal_acts(f, cx);
        }
        let retired = state(f) == Some("retired");
        let mut out = Vec::new();
        if stale {
            let row = f.clone();
            out.push(
                Act::new("Confirm", "check", move |w, _, cx| {
                    w.act(cx, |d, cx| d.confirm(&row, cx))
                })
                .first(),
            );
        }
        let row = f.clone();
        out.push(
            Act::new("Edit", "edit", move |w, window, cx| {
                w.start_edit(&row, false, window, cx)
            })
            .first(),
        );
        let (row, title) = (f.clone(), page.to_string());
        out.push(Act::new("Copy with source", "copy", move |w, _, cx| {
            w.cite(&row, &title, cx)
        }));
        for s in rules::sources_of(f) {
            if let Some(url) = s.url {
                out.push(Act::new(
                    format!("Open {}", s.label),
                    "link-external",
                    move |_, _, cx| cx.open_url(&url),
                ));
            }
        }
        let row = f.clone();
        out.push(if rules::contest_of(f).is_some() {
            Act::new("Resolve", "check", move |w, _, cx| {
                w.act(cx, |d, cx| d.resolve(&row, cx))
            })
        } else {
            Act::new("Contest", "warning", move |w, window, cx| {
                w.start_edit(&row, true, window, cx)
            })
        });
        let row = f.clone();
        let (label, icon) = if retired {
            ("Restore", "history")
        } else {
            ("Retire", "archive")
        };
        out.push(Act::new(label, icon, move |w, _, cx| {
            w.act(cx, |d, cx| d.set_state(&row, !retired, cx));
        }));
        out
    }

    fn proposal_acts(&self, f: &Row, cx: &App) -> Vec<Act> {
        let decide = |label: SharedString, icon: &'static str, approve: bool, reason: Option<&'static str>| {
            let row = f.clone();
            Act::new(label, icon, move |w, _, cx| {
                w.decide(std::slice::from_ref(&row), approve, reason, cx);
            })
        };
        let mut out = vec![
            decide("Approve".into(), "check", true, None).first(),
            decide("Reject".into(), "close", false, None).first(),
        ];
        if let Some(old) = self.desk.similar(cx).get(&key(f)).cloned() {
            let row = f.clone();
            out.push(Act::new("Replace the similar one", "arrow-swap", move |w, _, cx| {
                w.replace_similar(&row, &old, cx);
            }));
        }
        if self.view == View::Review {
            let row = f.clone();
            out.push(Act::new("Open page", "book", move |w, window, cx| {
                w.open_from_review(&row, window, cx)
            }));
        }
        for r in REJECT_REASONS {
            out.push(decide(format!("Reject: {r}").into(), "close", false, Some(r)));
        }
        out
    }

    // The icons and the menu button at the end of a claim's row. They keep their place while hidden.
    pub fn acts_el(&self, k: &str, acts: &[Act], menu: Rc<Vec<Entry>>, on: bool, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let icons: Vec<Stateful<Div>> = acts
            .iter()
            .filter(|a| a.first)
            .map(|a| {
                let run = a.run.clone();
                kit::icon_button(
                    SharedString::from(format!("act-{}-{k}", a.label)),
                    a.label.clone(),
                    a.icon,
                    &c,
                )
                .tip(a.label.clone())
                .when(!on, |d| d.opacity(0.).group_hover(kit::ROW_GROUP, |s| s.opacity(1.)))
                .on_click(cx.listener(move |w, _, window, cx| {
                    cx.stop_propagation();
                    run(w, window, cx);
                }))
            })
            .collect();
        div()
            .flex()
            .flex_none()
            .items_center()
            .children(icons)
            .child(menu::button_on(k, on, menu))
    }

    // Where a proposal was said: its sources, as links where they lead somewhere, with the words it was made of in a
    // tooltip.
    pub fn said_el(&self, f: &Row, cx: &mut Context<Self>) -> Vec<Stateful<Div>> {
        let c = Theme::of(cx).c;
        let chat = chat_of(f).map(str::to_string);
        let mut sources = rules::sources_of(f);
        // As in Memory, a chat without a name is no way to go.
        sources.retain(|s| !s.label.trim().is_empty());
        if sources.is_empty() {
            sources.extend(proposal_source(f).map(|from| Source {
                kind: String::new(),
                label: from.into(),
                url: None,
            }));
        }
        let why = text(f, "why").trim().to_string();
        let k = key(f);
        let one = |(i, s): (usize, Source)| {
            let chat = chat.clone().filter(|_| s.kind == "chat");
            let el = div()
                .id(SharedString::from(format!("said-{i}-{k}")))
                .min_w_0()
                .truncate()
                .child(s.label)
                .when(!why.is_empty(), |d| d.tip(format!("“{why}”")));
            let link = |d: Stateful<Div>| d.text_color(c.accent).cursor_pointer().hover(|d| d.underline());
            match (s.url, chat) {
                (Some(url), _) => link(el).on_click(cx.listener(move |_, _, _, cx| {
                    cx.stop_propagation();
                    cx.open_url(&url);
                })),
                (None, Some(id)) => link(el).on_click(cx.listener(move |_, _, _, cx| {
                    cx.stop_propagation();
                    cx.emit(OpenSession(id.clone()));
                })),
                (None, None) => el,
            }
        };
        sources.into_iter().enumerate().map(one).collect()
    }

    // The muted line under a claim, its parts with a dot between them.
    pub fn dotted(parts: Vec<AnyElement>, cx: &App) -> Div {
        let c = Theme::of(cx).c;
        let mut line = div()
            .flex()
            .flex_wrap()
            .gap_x(tokens::SPACE_4)
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg_muted);
        for (i, part) in parts.into_iter().enumerate() {
            if i > 0 {
                line = line.child("·");
            }
            line = line.child(part);
        }
        line
    }
}
