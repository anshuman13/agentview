// How the Library index draws: the head (search, New page, Feed, Ask, Archived), search results, or Review, the
// overview, Memory, the sections and Needs a look; plus the shared row and button pieces the other views use.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::Input;
use gpui_kit::component::tooltip::Tooltip;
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
use crate::theme::{Theme, kit, tokens};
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
        .hover(|d| d.bg(c.card_hover))
}

fn lit(t: &str, query: &str, c: &Colors) -> StyledText {
    let hits = if query.is_empty() {
        Vec::new()
    } else {
        match_hits(t, query)
    };
    StyledText::new(t.to_string()).with_highlights(char_ranges(t, &hits, c.accent))
}

fn hit_row(id: String, icon: &str, label: StyledText, meta: String, c: &Colors) -> Stateful<Div> {
    kit::row(ElementId::Name(id.into()), c)
        .child(kit::icon(icon, px(15.), c.fg_muted))
        .child(div().flex_1().min_w_0().text_color(c.fg_strong).child(label))
        .child(kit::meta(meta, c.fg_muted))
}

// A page row's leading tile.
fn page_tile(c: &Colors) -> Div {
    kit::tile("book", c.fg_muted)
}

impl Wiki {
    fn head_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let pages = self.rows("pages", cx);
        let archived = !rules::archived_pages(pages).is_empty();
        let waiting = !rules::proposals(self.rows("facts", cx)).is_empty();
        let count: usize = rules::sections(pages).iter().map(|s| s.1.len()).sum();
        let sheet = |w: &Self, s: Sheet, label: &'static str, icon: &'static str, cx: &mut Context<Self>| {
            let on = w.sheet == Some(s);
            kit::action(format!("wiki-sheet-{label}"), label, icon, &c)
                .when(on, |d| d.bg(c.card_hover))
                .on_click(cx.listener(move |w, _, window, cx| {
                    w.sheet = if w.sheet == Some(s) { None } else { Some(s) };
                    if w.sheet == Some(Sheet::Ask) {
                        w.ask.update(cx, |i, cx| i.focus(window, cx));
                    }
                    cx.notify();
                }))
        };
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .child(
                kit::title_bar("Library", Some(plural(count, "page")), &c)
                    .child(sheet(self, Sheet::Feed, "Feed", "history", cx))
                    .child(sheet(self, Sheet::Ask, "Ask", "sparkle", cx))
                    .when(archived, |d| {
                        d.child(sheet(self, Sheet::Archived, "Archived", "archive", cx))
                    })
                    .child(
                        // Claims to review take the page's blue button.
                        if waiting {
                            kit::action("wiki-new-page", "New page", "add", &c)
                        } else {
                            kit::primary("wiki-new-page", "New page", "add", &c)
                        }
                        .on_click(cx.listener(|w, _, window, cx| w.start_adding(window, cx))),
                    ),
            )
            .child(
                kit::field(&c)
                    .child(kit::icon("search", px(14.), c.fg_muted))
                    .child(div().flex_1().child(Input::new(&self.search).appearance(false))),
            )
    }

    fn sheet_el(&self, s: Sheet, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let (pages, facts) = (self.rows("pages", cx).to_vec(), self.rows("facts", cx).to_vec());
        let mut out = kit::card(&c).p(tokens::SPACE_8).gap(px(2.));
        match s {
            Sheet::Ask => {
                out = out.child(
                    div()
                        .flex()
                        .items_center()
                        .gap(tokens::SPACE_8)
                        .px(tokens::SPACE_8)
                        .child(kit::icon("sparkle", px(14.), c.accent))
                        .child(div().flex_1().child(Input::new(&self.ask).appearance(false))),
                )
            }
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
                        .child(
                            kit::chip(format!("restore-{}", key(&p)), "Restore", false, &c).on_click(cx.listener(
                                move |w, _, _, cx| {
                                    let done = format!("Restored {}", page_title(&row));
                                    w.edit_one(
                                        "pages",
                                        &row,
                                        serde_json::json!({ "state": null }),
                                        serde_json::json!({ "state": "retired" }),
                                        &done,
                                        cx,
                                    );
                                },
                            )),
                        ),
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
            els.push(kit::empty(format!("Nothing in the wiki matches “{q}”"), &c).into_any_element());
            return els;
        }
        let stats = rules::stats_by_page(&facts);
        if !hit_pages.is_empty() {
            let rows: Vec<AnyElement> = hit_pages
                .iter()
                .map(|p| {
                    let st = stats.get(&Some(text(p, "id").to_string())).copied().unwrap_or_default();
                    let title = page_title(p);
                    let mut meta = plural(st.claims, "claim");
                    if st.contested > 0 {
                        meta = format!("{} contested · {meta}", st.contested);
                    }
                    let id = text(p, "id").to_string();
                    hit_row(format!("hit-{}", key(p)), "book", lit(&title, &plain, &c), meta, &c)
                        .on_click(cx.listener(move |w, _, window, cx| w.open(Some(&id), window, cx)))
                        .into_any_element()
                })
                .collect();
            els.push(
                kit::group(
                    kit::section("Pages", &c).child(kit::pill(hit_pages.len().to_string(), c.fg_muted)),
                    kit::list(rows, px(41.), &c),
                )
                .into_any_element(),
            );
        }
        if !hit_claims.is_empty() {
            let title = |id: &str| {
                pages
                    .iter()
                    .find(|p| text(p, "id") == id)
                    .map_or_else(String::new, page_title)
            };
            let mut rows: Vec<AnyElement> = hit_claims
                .iter()
                .take(CLAIMS_SHOWN)
                .map(|f| {
                    let body = text(f, "text").to_string();
                    let pid = page_of(f).map(str::to_string);
                    let meta = pid.as_deref().map_or_else(|| "Memory".to_string(), title);
                    hit_row(
                        format!("claim-hit-{}", key(f)),
                        "note",
                        lit(&body, &plain, &c),
                        meta,
                        &c,
                    )
                    .on_click(cx.listener(move |w, _, window, cx| w.open(pid.as_deref(), window, cx)))
                    .into_any_element()
                })
                .collect();
            if hit_claims.len() > CLAIMS_SHOWN {
                rows.push(
                    muted(
                        format!("{} more claims; add words to narrow", hit_claims.len() - CLAIMS_SHOWN),
                        &c,
                    )
                    .p(tokens::SPACE_12)
                    .into_any_element(),
                );
            }
            els.push(
                kit::group(
                    kit::section("Claims", &c).child(kit::pill(hit_claims.len().to_string(), c.fg_muted)),
                    kit::list(rows, px(41.), &c),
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
                div()
                    .id("wiki-to-review")
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_12)
                    .p(px(14.))
                    .rounded(tokens::R_CARD)
                    .bg(c.accent_soft)
                    .cursor_pointer()
                    .child(kit::tile("lightbulb-sparkle", c.accent))
                    .child(kit::lines(
                        div()
                            .font_weight(FontWeight::SEMIBOLD)
                            .child(format!("{} to review", plural(n, "claim"))),
                        Some("Proposed by Claude from your chats and meetings".into()),
                        &c,
                    ))
                    .child(kit::primary("wiki-review-go", "Review", "check", &c))
                    .on_click(cx.listener(|w, _, window, cx| w.go(View::Review, window, cx)))
                    .into_any_element(),
            );
        }
        let mut top: Vec<AnyElement> = Vec::new();
        if let Some(o) = rules::overview(&pages) {
            let id = text(&o, "id").to_string();
            top.push(
                kit::row("wiki-overview", &c)
                    .child(kit::tile("home", c.accent))
                    .child(kit::lines(page_title(&o), Some(text(&o, "summary").to_string()), &c))
                    .child(kit::icon("chevron-right", px(14.), c.fg_muted))
                    .on_click(cx.listener(move |w, _, window, cx| w.open(Some(&id), window, cx)))
                    .into_any_element(),
            );
        }
        let memory = stats.get(&None).map_or(0, |s| s.claims);
        top.push(
            kit::row("wiki-memory", &c)
                .child(kit::tile("sparkle", c.accent))
                .child(kit::lines("Memory", Some("What Claude remembers about you".into()), &c))
                .child(kit::meta(plural(memory, "claim"), c.fg_muted))
                .child(kit::icon("chevron-right", px(14.), c.fg_muted))
                .on_click(cx.listener(|w, _, window, cx| w.open(None, window, cx)))
                .into_any_element(),
        );
        els.push(kit::list(top, px(54.), &c).into_any_element());
        let sections = rules::sections(&pages);
        if sections.is_empty() && !self.adding {
            els.push(kit::empty("No pages yet", &c).into_any_element());
        }
        for (name, list) in sections {
            let n = list.len();
            let rows: Vec<AnyElement> = list
                .into_iter()
                .map(|p| {
                    let review = rules::needs_review(&p, &proposed);
                    let claims = stats.get(&Some(text(&p, "id").to_string())).map_or(0, |s| s.claims);
                    let (id, row) = (text(&p, "id").to_string(), p.clone());
                    kit::row(SharedString::from(format!("page-{}", key(&p))), &c)
                        .child(page_tile(&c))
                        .child(kit::lines(page_title(&p), Some(plural(claims, "claim")), &c))
                        .when(review, |d| d.child(kit::pill("Needs review", c.accent)))
                        .child(
                            kit::hover_button(SharedString::from(format!("archive-{}", key(&p))), "archive", &c)
                                .tooltip(|w, cx| Tooltip::new("Archive").build(w, cx))
                                .on_click(cx.listener(move |w, _, window, cx| {
                                    cx.stop_propagation();
                                    w.archive(&row, window, cx);
                                })),
                        )
                        .on_click(cx.listener(move |w, _, window, cx| w.open(Some(&id), window, cx)))
                        .into_any_element()
                })
                .collect();
            els.push(
                kit::group(
                    kit::section(name, &c).child(kit::pill(n.to_string(), c.fg_muted)),
                    kit::list(rows, px(54.), &c),
                )
                .into_any_element(),
            );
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
    ) -> Option<AnyElement> {
        let now = now_ms();
        let stale = rules::stale_facts(facts, pages, meetings, now);
        let drift = rules::drift_facts(facts, pages, meetings, now, 90);
        if stale.is_empty() && drift.is_empty() {
            return None;
        }
        let title = |f: &Row| {
            pages
                .iter()
                .find(|p| Some(text(p, "id")) == page_of(f) && text(p, "profile") == text(f, "profile"))
                .map_or_else(String::new, page_title)
        };
        let head = kit::section("Needs a look", c)
            .child(kit::pill((stale.len() + drift.len()).to_string(), c.warn))
            .child(
                small("wiki-look", if self.look_open { "Hide" } else { "Show" }).on_click(cx.listener(
                    |w, _, _, cx| {
                        w.look_open = !w.look_open;
                        cx.notify();
                    },
                )),
            );
        if !self.look_open {
            return Some(head.into_any_element());
        }
        let mut rows: Vec<AnyElement> = Vec::new();
        for f in stale.iter().take(LOOK_CAP) {
            let months = (now - num(f, "at")) / (30 * 86_400_000);
            let used = num(f, "used_count");
            let used = if used > 0 {
                format!(" · Used on {}", plural(used as usize, "day"))
            } else {
                String::new()
            };
            let meta = format!("Stale · {} · {}{used}", title(f), plural(months as usize, "month"));
            let (pid, row) = (page_of(f).map(str::to_string), f.clone());
            rows.push(
                kit::row(SharedString::from(format!("stale-{}", key(f))), c)
                    .child(kit::icon("history", px(15.), c.warn))
                    .child(kit::lines(text(f, "text").to_string(), Some(meta), c))
                    .child(
                        kit::chip(format!("confirm-{}", key(f)), "Confirm", false, c).on_click(cx.listener(
                            move |w, _, _, cx| {
                                cx.stop_propagation();
                                w.confirm(&row, cx);
                            },
                        )),
                    )
                    .on_click(cx.listener(move |w, _, window, cx| w.open(pid.as_deref(), window, cx)))
                    .into_any_element(),
            );
        }
        for (f, d) in drift.iter().take(LOOK_CAP) {
            let meta = format!(
                "Maybe changed · {} · {}, {}: {}",
                title(f),
                meeting_title(&d.meeting),
                when(d.at, now),
                d.text
            );
            let pid = page_of(f).map(str::to_string);
            rows.push(
                kit::row(SharedString::from(format!("drift-{}", key(f))), c)
                    .child(kit::icon("warning", px(15.), c.warn))
                    .child(kit::lines(text(f, "text").to_string(), Some(meta), c))
                    .on_click(cx.listener(move |w, _, window, cx| w.open(pid.as_deref(), window, cx)))
                    .into_any_element(),
            );
        }
        Some(kit::group(head, kit::list(rows, px(41.), c)).into_any_element())
    }

    pub fn index_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let q = self.query(cx);
        // Restoring the last archived page takes the Archived button away, so its sheet goes too.
        let sheet = self
            .sheet
            .filter(|s| *s != Sheet::Archived || !rules::archived_pages(self.rows("pages", cx)).is_empty());
        let mut els: Vec<AnyElement> = Vec::new();
        if self.adding {
            els.push(
                kit::field(&c)
                    .child(kit::icon("add", px(14.), c.fg_muted))
                    .child(div().flex_1().child(Input::new(&self.new_page).appearance(false)))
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
            .gap(px(24.))
            .child(self.head_el(cx))
            .children(sheet.map(|s| self.sheet_el(s, cx)))
            .children(els)
    }
}
