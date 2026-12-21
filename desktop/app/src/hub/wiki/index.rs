// How the Library index draws: the head (search, New page, Feed, Ask, Archived), search results, or Review, the
// overview, Memory, the sections and Needs a look; plus the shared row and button pieces the other views use.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::Input;
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};

use super::rules::{self, FeedKind, page_of, page_title};
use super::{Sheet, View, Wiki};
use crate::hub::meetings::list::{header, line, muted};
use crate::hub::now_ms;
use crate::hub::rows::{key, meeting_title};
use crate::hub::tasks::search::match_hits;
use crate::hub::time::when;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, tokens};
use crate::workspace::editor::gutter::age;
use crate::workspace::files::char_ranges;

const CLAIMS_SHOWN: usize = 50;
const LOOK_CAP: usize = 3;

pub fn small(id: impl Into<SharedString>, label: impl Into<SharedString>) -> Button {
    Button::new(ElementId::Name(id.into()))
        .label(label.into())
        .ghost()
        .xsmall()
}

pub fn ago(at: i64) -> String {
    let a = age(at as f64, now_ms() as f64);
    if a == "now" { a } else { format!("{a} ago") }
}

pub fn plural(n: usize, word: &str) -> String {
    format!("{n} {word}{}", if n == 1 { "" } else { "s" })
}

// A clickable row: label, muted meta and trailing pieces.
pub fn nav(
    id: impl Into<SharedString>,
    label: impl Into<SharedString>,
    meta: Option<String>,
    c: &Colors,
) -> Stateful<Div> {
    line(ElementId::Name(id.into()), label, meta, c)
        .cursor_pointer()
        .hover(|d| d.bg(c.list_hover))
}

fn lit(t: &str, query: &str, c: &Colors) -> StyledText {
    let hits = if query.is_empty() {
        Vec::new()
    } else {
        match_hits(t, query)
    };
    StyledText::new(t.to_string()).with_highlights(char_ranges(t, &hits, c.accent))
}

fn hit_row(id: String, label: StyledText, meta: String, c: &Colors) -> Stateful<Div> {
    div()
        .id(ElementId::Name(id.into()))
        .flex()
        .gap(tokens::SPACE_8)
        .px(tokens::SPACE_8)
        .py(tokens::SPACE_4)
        .rounded(tokens::R_CONTROL)
        .cursor_pointer()
        .hover(|d| d.bg(c.list_hover))
        .child(div().flex_1().min_w_0().text_color(c.fg_strong).child(label))
        .child(
            div()
                .flex_none()
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(meta),
        )
}

impl Wiki {
    fn head_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let archived = !rules::archived_pages(self.rows("pages", cx)).is_empty();
        let sheet = |w: &Self, s: Sheet, label: &'static str, cx: &mut Context<Self>| {
            let b = small(format!("wiki-sheet-{label}"), label).on_click(cx.listener(move |w, _, _, cx| {
                w.sheet = if w.sheet == Some(s) { None } else { Some(s) };
                cx.notify();
            }));
            if w.sheet == Some(s) { b.primary() } else { b }
        };
        div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .px(tokens::SPACE_8)
            .pb(tokens::SPACE_8)
            .child(div().text_color(c.fg_strong).child("Library"))
            .child(div().flex_1().child(Input::new(&self.search).small()))
            .child(
                small("wiki-new-page", "New page").on_click(cx.listener(|w, _, window, cx| w.start_adding(window, cx))),
            )
            .child(sheet(self, Sheet::Feed, "Feed", cx))
            .child(sheet(self, Sheet::Ask, "Ask", cx))
            .when(archived, |d| d.child(sheet(self, Sheet::Archived, "Archived", cx)))
    }

    fn sheet_el(&self, s: Sheet, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let (pages, facts) = (self.rows("pages", cx).to_vec(), self.rows("facts", cx).to_vec());
        let mut out = div()
            .mx(tokens::SPACE_8)
            .mb(tokens::SPACE_8)
            .p(tokens::SPACE_8)
            .rounded(tokens::R_DIALOG)
            .border_1()
            .border_color(c.border)
            .bg(c.surf_panel);
        match s {
            Sheet::Ask => out = out.child(Input::new(&self.ask).small()),
            Sheet::Feed => {
                let entries = rules::feed(&facts);
                out = out.child(header(format!("Recently updated ({})", entries.len()), &c));
                if entries.is_empty() {
                    out = out.child(muted("No claims yet", &c));
                }
                for (f, kind, at) in entries.into_iter().take(5) {
                    let page = match page_of(&f) {
                        Some(p) => pages
                            .iter()
                            .find(|x| text(x, "id") == p && text(x, "profile") == text(&f, "profile"))
                            .map_or_else(String::new, page_title),
                        None => "Memory".into(),
                    };
                    let by = match (kind, rules::contest_of(&f), rules::sources_of(&f).first()) {
                        (FeedKind::Contested, Some(c), _) => format!("by {} · ", c.by),
                        (_, _, Some(s)) => format!("{} · ", s.label),
                        _ => String::new(),
                    };
                    let flag = if kind == FeedKind::Contested {
                        " · Contested"
                    } else {
                        ""
                    };
                    let (pid, anchor) = (page_of(&f).map(str::to_string), key(&f));
                    out = out.child(
                        nav(
                            format!("feed-{anchor}"),
                            text(&f, "text").to_string(),
                            Some(format!("{page} · {by}{}{flag}", ago(at))),
                            &c,
                        )
                        .on_click(cx.listener(move |w, _, window, cx| w.open(pid.as_deref(), window, cx))),
                    );
                }
            }
            Sheet::Archived => {
                for p in rules::archived_pages(&pages) {
                    let section = Some(text(&p, "section")).filter(|s| !s.is_empty()).unwrap_or("Pages");
                    let meta = format!("{section} · Archived {}", ago(num(&p, "updated_at")));
                    let row = p.clone();
                    out = out.child(
                        line(
                            ElementId::Name(format!("archived-{}", key(&p)).into()),
                            page_title(&p),
                            Some(meta),
                            &c,
                        )
                        .child(small(format!("restore-{}", key(&p)), "Restore").on_click(
                            cx.listener(move |w, _, _, cx| {
                                let done = format!("Restored {}", page_title(&row));
                                w.edit_one(
                                    "pages",
                                    &row,
                                    serde_json::json!({ "state": null }),
                                    serde_json::json!({ "state": "retired" }),
                                    &done,
                                    cx,
                                );
                            }),
                        )),
                    );
                }
            }
        }
        out
    }

    fn results_el(&self, q: &str, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let (pages, facts) = (self.rows("pages", cx).to_vec(), self.rows("facts", cx).to_vec());
        let (hit_pages, hit_claims) = rules::search_wiki(&pages, &facts, q);
        let plain = q.to_lowercase().split_whitespace().collect::<Vec<_>>().join(" ");
        let mut els: Vec<AnyElement> = Vec::new();
        if hit_pages.is_empty() && hit_claims.is_empty() {
            els.push(muted(format!("Nothing in the wiki matches “{q}”"), &c).into_any_element());
            return els;
        }
        let stats = rules::stats_by_page(&facts);
        if !hit_pages.is_empty() {
            els.push(header(format!("Pages ({})", hit_pages.len()), &c).into_any_element());
        }
        for p in hit_pages {
            let st = stats.get(&Some(text(p, "id").to_string())).copied().unwrap_or_default();
            let title = page_title(p);
            let mut meta = plural(st.claims, "claim");
            if st.contested > 0 {
                meta = format!("⚠ {} · {meta}", st.contested);
            }
            let id = text(p, "id").to_string();
            els.push(
                hit_row(format!("hit-{}", key(p)), lit(&title, &plain, &c), meta, &c)
                    .on_click(cx.listener(move |w, _, window, cx| w.open(Some(&id), window, cx)))
                    .into_any_element(),
            );
        }
        if !hit_claims.is_empty() {
            els.push(header(format!("Claims ({})", hit_claims.len()), &c).into_any_element());
        }
        let title = |id: &str| {
            pages
                .iter()
                .find(|p| text(p, "id") == id)
                .map_or_else(String::new, page_title)
        };
        for f in hit_claims.iter().take(CLAIMS_SHOWN) {
            let body = text(f, "text").to_string();
            let pid = page_of(f).map(str::to_string);
            let meta = pid.as_deref().map_or_else(|| "Memory".to_string(), title);
            els.push(
                hit_row(format!("claim-hit-{}", key(f)), lit(&body, &plain, &c), meta, &c)
                    .on_click(cx.listener(move |w, _, window, cx| w.open(pid.as_deref(), window, cx)))
                    .into_any_element(),
            );
        }
        if hit_claims.len() > CLAIMS_SHOWN {
            els.push(
                muted(
                    format!("{} more claims; add words to narrow", hit_claims.len() - CLAIMS_SHOWN),
                    &c,
                )
                .into_any_element(),
            );
        }
        els
    }

    fn library_el(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let (pages, facts) = (self.rows("pages", cx).to_vec(), self.rows("facts", cx).to_vec());
        let meetings = self.rows("meetings", cx).to_vec();
        let stats = rules::stats_by_page(&facts);
        let proposed = rules::proposed_page_ids(&facts);
        let mut els: Vec<AnyElement> = Vec::new();
        let n = rules::proposals(&facts).len();
        if n > 0 {
            els.push(
                nav("wiki-to-review", format!("{} to review", plural(n, "claim")), None, &c)
                    .on_click(cx.listener(|w, _, window, cx| w.go(View::Review, window, cx)))
                    .into_any_element(),
            );
        }
        if let Some(o) = rules::overview(&pages) {
            let id = text(&o, "id").to_string();
            els.push(
                nav(
                    "wiki-overview",
                    page_title(&o),
                    Some(text(&o, "summary").to_string()),
                    &c,
                )
                .on_click(cx.listener(move |w, _, window, cx| w.open(Some(&id), window, cx)))
                .into_any_element(),
            );
        }
        let memory = stats.get(&None).map_or(0, |s| s.claims);
        els.push(
            nav("wiki-memory", "Memory", Some(plural(memory, "claim")), &c)
                .on_click(cx.listener(|w, _, window, cx| w.open(None, window, cx)))
                .into_any_element(),
        );
        let sections = rules::sections(&pages);
        if sections.is_empty() && !self.adding {
            els.push(muted("No pages yet", &c).into_any_element());
        }
        for (name, list) in sections {
            els.push(header(format!("{name} ({})", list.len()), &c).into_any_element());
            for p in list {
                let flag = rules::needs_review(&p, &proposed).then(|| "Needs review".to_string());
                let (id, row) = (text(&p, "id").to_string(), p.clone());
                els.push(
                    nav(format!("page-{}", key(&p)), page_title(&p), flag, &c)
                        .child(small(format!("archive-{}", key(&p)), "Archive").on_click(cx.listener(
                            move |w, _, window, cx| {
                                cx.stop_propagation();
                                w.archive(&row, window, cx);
                            },
                        )))
                        .on_click(cx.listener(move |w, _, window, cx| w.open(Some(&id), window, cx)))
                        .into_any_element(),
                );
            }
        }
        els.extend(self.look_el(&pages, &facts, &meetings, &c, cx));
        els
    }

    // Needs a look: stale claims to confirm and claims a later decision may have changed.
    fn look_el(
        &self,
        pages: &[Row],
        facts: &[Row],
        meetings: &[Row],
        c: &Colors,
        cx: &mut Context<Self>,
    ) -> Vec<AnyElement> {
        let now = now_ms();
        let stale = rules::stale_facts(facts, pages, meetings, now);
        let drift = rules::drift_facts(facts, pages, meetings, now, 90);
        if stale.is_empty() && drift.is_empty() {
            return Vec::new();
        }
        let title = |f: &Row| {
            pages
                .iter()
                .find(|p| Some(text(p, "id")) == page_of(f) && text(p, "profile") == text(f, "profile"))
                .map_or_else(String::new, page_title)
        };
        let mut els = vec![
            header(format!("Needs a look ({})", stale.len() + drift.len()), c)
                .child(
                    small("wiki-look", if self.look_open { "Hide" } else { "Show" }).on_click(cx.listener(
                        |w, _, _, cx| {
                            w.look_open = !w.look_open;
                            cx.notify();
                        },
                    )),
                )
                .into_any_element(),
        ];
        if !self.look_open {
            return els;
        }
        if !stale.is_empty() {
            els.push(muted(format!("Stale ({})", stale.len()), c).into_any_element());
        }
        for f in stale.iter().take(LOOK_CAP) {
            let months = (now - num(f, "at")) / (30 * 86_400_000);
            let used = num(f, "used_count");
            let used = if used > 0 {
                format!(" · Used on {}", plural(used as usize, "day"))
            } else {
                String::new()
            };
            let meta = format!("{} · {}{used}", title(f), plural(months as usize, "month"));
            let (pid, row) = (page_of(f).map(str::to_string), f.clone());
            els.push(
                nav(format!("stale-{}", key(f)), text(f, "text").to_string(), Some(meta), c)
                    .child(
                        small(format!("confirm-{}", key(f)), "Confirm").on_click(cx.listener(move |w, _, _, cx| {
                            cx.stop_propagation();
                            w.confirm(&row, cx);
                        })),
                    )
                    .on_click(cx.listener(move |w, _, window, cx| w.open(pid.as_deref(), window, cx)))
                    .into_any_element(),
            );
        }
        if !drift.is_empty() {
            els.push(muted(format!("Maybe changed ({})", drift.len()), c).into_any_element());
        }
        for (f, d) in drift.iter().take(LOOK_CAP) {
            let meta = format!(
                "{} · {}, {}: {}",
                title(f),
                meeting_title(&d.meeting),
                when(d.at, now),
                d.text
            );
            let pid = page_of(f).map(str::to_string);
            els.push(
                nav(format!("drift-{}", key(f)), text(f, "text").to_string(), Some(meta), c)
                    .on_click(cx.listener(move |w, _, window, cx| w.open(pid.as_deref(), window, cx)))
                    .into_any_element(),
            );
        }
        els
    }

    pub fn index_el(&self, cx: &mut Context<Self>) -> Div {
        let q = self.query(cx);
        let mut els: Vec<AnyElement> = Vec::new();
        if self.adding {
            els.push(
                div()
                    .px(tokens::SPACE_8)
                    .pb(tokens::SPACE_8)
                    .child(Input::new(&self.new_page).small())
                    .into_any_element(),
            );
        }
        if q.is_empty() {
            els.extend(self.library_el(cx));
        } else {
            els.extend(self.results_el(&q, cx));
        }
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(self.head_el(cx))
            .children(self.sheet.map(|s| self.sheet_el(s, cx)))
            .child(
                div()
                    .id("wiki-index")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .children(els),
            )
    }
}
