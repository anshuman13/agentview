// How the Library index draws: the head (search, New page, Feed, Ask, Archived), search results, or Review, the
// overview, Memory, the sections and Needs a look; plus the shared row and button pieces the other views use.
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::Input;
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};

use super::rules::{self, FeedKind, page_of, page_title};
use super::{Sheet, View, Wiki};
use crate::hub::long::{card_row, in_column};
use crate::hub::meetings::list::{header, line, muted};
use crate::hub::meetings::rules::Decision;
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

#[derive(Clone, Copy)]
enum Item {
    Head,
    Sheet(Sheet),
    NewPage,
    ToReview,
    Top,
    NoPages,
    Section(usize),
    Page(usize, usize),
    Look,
    Stale(usize),
    AllStale,
    Drift(usize),
    AllDrift,
    NoHits,
    HitPages,
    HitPage(usize),
    HitClaims,
}

// What the index shows of all pages and claims, computed once per change of the rows.
pub struct Library {
    pub sections: Vec<(String, Vec<Row>)>,
    pub stats: HashMap<Option<String>, rules::PageStats>,
    pub proposed: HashSet<String>,
    pub waiting: usize,
    pub archived: bool,
    pub stale: Vec<Row>,
    pub drift: Vec<(Row, Decision)>,
}

// What a search found, with the first claims of `claims_n`.
pub struct Hits {
    pages: Vec<Row>,
    claims: Vec<Row>,
    claims_n: usize,
}

impl Wiki {
    pub fn library(&self, cx: &App) -> Rc<Library> {
        self.library.get(self.hub.read(cx).stamp(), || {
            let (pages, facts, meetings) = (
                self.rows("pages", cx),
                self.rows("facts", cx),
                self.rows("meetings", cx),
            );
            let now = now_ms();
            Library {
                sections: rules::sections(pages),
                stats: rules::stats_by_page(facts),
                proposed: rules::proposed_page_ids(facts),
                waiting: rules::page_proposals(facts).len(),
                archived: !rules::archived_pages(pages).is_empty(),
                stale: rules::stale_facts(facts, pages, meetings, now),
                drift: rules::drift_facts(facts, pages, meetings, now, 90),
            }
        })
    }

    fn head_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let lib = self.library(cx);
        let archived = lib.archived;
        let waiting = lib.waiting > 0;
        let count: usize = lib.sections.iter().map(|s| s.1.len()).sum();
        let sheet = |w: &Self, s: Sheet, label: &'static str, icon: &'static str, cx: &mut Context<Self>| {
            let on = w.sheet == Some(s);
            kit::action(format!("wiki-sheet-{label}"), label, icon, &c)
                .when(on, |d| d.bg(c.card_hover))
                .on_click(cx.listener(move |w, _, window, cx| {
                    w.sheet = if w.sheet == Some(s) { None } else { Some(s) };
                    if w.sheet == Some(Sheet::Ask) {
                        w.fill_ask(window, cx);
                        w.ask.input.update(cx, |i, cx| i.focus(window, cx));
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
                        .child(div().flex_1().child(Input::new(&self.ask.input).appearance(false))),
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

    fn hit_page(&self, p: &Row, plain: &str, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let lib = self.library(cx);
        let id = text(p, "id").to_string();
        let st = lib.stats.get(&Some(id.clone())).copied().unwrap_or_default();
        let mut meta = plural(st.claims, "claim");
        if st.contested > 0 {
            meta = format!("{} contested · {meta}", st.contested);
        }
        hit_row(
            format!("hit-{}", key(p)),
            "book",
            lit(&page_title(p), plain, &c),
            meta,
            &c,
        )
        .on_click(cx.listener(move |w, _, window, cx| w.open(Some(&id), window, cx)))
    }

    fn hit_claims(&self, hits: &Hits, plain: &str, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let title = |id: &str| {
            self.rows("pages", cx)
                .iter()
                .find(|p| text(p, "id") == id)
                .map_or_else(String::new, page_title)
        };
        let mut rows: Vec<AnyElement> = hits
            .claims
            .iter()
            .map(|f| {
                let body = text(f, "text").to_string();
                let pid = page_of(f).map(str::to_string);
                let meta = pid.as_deref().map_or_else(|| "Memory".to_string(), title);
                hit_row(format!("claim-hit-{}", key(f)), "note", lit(&body, plain, &c), meta, &c)
                    .on_click(cx.listener(move |w, _, window, cx| w.open(pid.as_deref(), window, cx)))
                    .into_any_element()
            })
            .collect();
        if hits.claims_n > CLAIMS_SHOWN {
            rows.push(
                muted(
                    format!("{} more claims; add words to narrow", hits.claims_n - CLAIMS_SHOWN),
                    &c,
                )
                .p(tokens::SPACE_12)
                .into_any_element(),
            );
        }
        kit::group(
            kit::section("Claims", &c).child(kit::pill(hits.claims_n.to_string(), c.fg_muted)),
            kit::list(rows, px(41.), &c),
        )
    }

    fn to_review(&self, n: usize, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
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
    }

    // The overview page and Memory.
    fn top_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let mut top: Vec<AnyElement> = Vec::new();
        if let Some(o) = rules::overview(self.rows("pages", cx)) {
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
        let memory = self.library(cx).stats.get(&None).map_or(0, |s| s.claims);
        top.push(
            kit::row("wiki-memory", &c)
                .child(kit::tile("sparkle", c.accent))
                .child(kit::lines("Memory", Some("What Claude remembers about you".into()), &c))
                .child(kit::meta(plural(memory, "claim"), c.fg_muted))
                .child(kit::icon("chevron-right", px(14.), c.fg_muted))
                .on_click(cx.listener(|w, _, window, cx| w.open(None, window, cx)))
                .into_any_element(),
        );
        kit::list(top, px(54.), &c)
    }

    fn page_row(&self, p: &Row, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let lib = self.library(cx);
        let review = rules::needs_review(p, &lib.proposed);
        let claims = lib.stats.get(&Some(text(p, "id").to_string())).map_or(0, |s| s.claims);
        let (id, row) = (text(p, "id").to_string(), p.clone());
        kit::row(SharedString::from(format!("page-{}", key(p))), &c)
            .child(page_tile(&c))
            .child(kit::lines(page_title(p), Some(plural(claims, "claim")), &c))
            .when(review, |d| d.child(kit::pill("Needs review", c.accent)))
            .child(
                kit::hover_button(SharedString::from(format!("archive-{}", key(p))), "archive", &c)
                    .tooltip(|w, cx| Tooltip::new("Archive").build(w, cx))
                    .on_click(cx.listener(move |w, _, window, cx| {
                        cx.stop_propagation();
                        w.archive(&row, window, cx);
                    })),
            )
            .on_click(cx.listener(move |w, _, window, cx| w.open(Some(&id), window, cx)))
    }

    // Needs a look: stale claims to confirm and claims a later decision may have changed.
    fn look_head(&self, n: usize, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        kit::section("Needs a look", &c)
            .child(kit::pill(n.to_string(), c.warn))
            .child(
                small("wiki-look", if self.look_open { "Hide" } else { "Show" }).on_click(cx.listener(
                    |w, _, _, cx| {
                        w.look_open = !w.look_open;
                        cx.notify();
                    },
                )),
            )
    }

    fn claim_page(&self, f: &Row, cx: &App) -> String {
        if page_of(f).is_none() {
            return "Memory".into();
        }
        self.rows("pages", cx)
            .iter()
            .find(|p| Some(text(p, "id")) == page_of(f) && text(p, "profile") == text(f, "profile"))
            .map_or_else(String::new, page_title)
    }

    fn stale_row(&self, f: &Row, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let months = (now_ms() - num(f, "at")) / (30 * 86_400_000);
        let used = num(f, "used_count");
        let used = if used > 0 {
            format!(" · Used on {}", plural(used as usize, "day"))
        } else {
            String::new()
        };
        let page = self.claim_page(f, cx);
        let meta = format!("Stale · {page} · {}{used}", plural(months as usize, "month"));
        let (pid, row) = (page_of(f).map(str::to_string), f.clone());
        kit::row(SharedString::from(format!("stale-{}", key(f))), &c)
            .child(kit::icon("history", px(15.), c.warn))
            .child(kit::lines(text(f, "text").to_string(), Some(meta), &c))
            .child(
                kit::chip(format!("confirm-{}", key(f)), "Confirm", false, &c).on_click(cx.listener(
                    move |w, _, _, cx| {
                        cx.stop_propagation();
                        w.confirm(&row, cx);
                    },
                )),
            )
            .on_click(cx.listener(move |w, _, window, cx| w.open(pid.as_deref(), window, cx)))
    }

    fn drift_row(&self, f: &Row, d: &Decision, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let meta = format!(
            "Maybe changed · {} · {}, {}: {}",
            self.claim_page(f, cx),
            meeting_title(&d.meeting),
            when(d.at, now_ms()),
            d.text
        );
        let pid = page_of(f).map(str::to_string);
        kit::row(SharedString::from(format!("drift-{}", key(f))), &c)
            .child(kit::icon("warning", px(15.), c.warn))
            .child(kit::lines(text(f, "text").to_string(), Some(meta), &c))
            .on_click(cx.listener(move |w, _, window, cx| w.open(pid.as_deref(), window, cx)))
    }

    pub fn index_el(&self, cx: &mut Context<Self>) -> AnyElement {
        let q = self.query(cx);
        let lib = self.library(cx);
        let mut items = vec![(Item::Head, "head".to_string(), Some(self.search.focus_handle(cx)))];
        // Restoring the last archived page takes the Archived button away, so its sheet goes too.
        if let Some(s) = self.sheet.filter(|s| *s != Sheet::Archived || lib.archived) {
            let focus = (s == Sheet::Ask).then(|| self.ask.input.focus_handle(cx));
            items.push((Item::Sheet(s), format!("{s:?}"), focus));
        }
        if self.adding {
            items.push((Item::NewPage, "new".into(), Some(self.new_page.input.focus_handle(cx))));
        }
        let hits = self.hits.get((self.hub.read(cx).rev, q.clone()), || {
            let (pages, claims) = rules::search_wiki(self.rows("pages", cx), self.rows("facts", cx), &q);
            Hits {
                pages: pages.into_iter().cloned().collect(),
                claims_n: claims.len(),
                claims: claims.into_iter().take(CLAIMS_SHOWN).cloned().collect(),
            }
        });
        let shown = |all: bool, n: usize| if all { n } else { n.min(LOOK_CAP) };
        let stale_shown = shown(self.all_stale, lib.stale.len());
        let drift_shown = shown(self.all_drift, lib.drift.len());
        if q.is_empty() {
            if lib.waiting > 0 {
                items.push((Item::ToReview, "review".into(), None));
            }
            items.push((Item::Top, "top".into(), None));
            if lib.sections.is_empty() && !self.adding {
                items.push((Item::NoPages, "none".into(), None));
            }
            for (i, (name, pages)) in lib.sections.iter().enumerate() {
                items.push((Item::Section(i), format!("section:{name}"), None));
                let rows = pages.iter().enumerate();
                items.extend(rows.map(|(j, p)| (Item::Page(i, j), key(p), None)));
            }
            if !lib.stale.is_empty() || !lib.drift.is_empty() {
                items.push((Item::Look, "look".into(), None));
            }
            if self.look_open {
                let rows = lib.stale.iter().take(stale_shown).enumerate();
                items.extend(rows.map(|(i, f)| (Item::Stale(i), format!("stale:{}", key(f)), None)));
                if stale_shown < lib.stale.len() {
                    items.push((Item::AllStale, "all-stale".into(), None));
                }
                let rows = lib.drift.iter().take(drift_shown).enumerate();
                items.extend(rows.map(|(i, (f, _))| (Item::Drift(i), format!("drift:{}", key(f)), None)));
                if drift_shown < lib.drift.len() {
                    items.push((Item::AllDrift, "all-drift".into(), None));
                }
            }
        } else {
            if hits.pages.is_empty() && hits.claims.is_empty() {
                items.push((Item::NoHits, "none".into(), None));
            }
            if !hits.pages.is_empty() {
                items.push((Item::HitPages, "hit-pages".into(), None));
                let rows = hits.pages.iter().enumerate();
                items.extend(rows.map(|(i, p)| (Item::HitPage(i), format!("hit:{}", key(p)), None)));
            }
            if !hits.claims.is_empty() {
                items.push((Item::HitClaims, "hit-claims".into(), None));
            }
        }
        let (items, rows): (Vec<Item>, Vec<_>) = items.into_iter().map(|(i, k, f)| (i, (k, f))).unzip();
        self.list.set(rows, None);
        let plain = q.to_lowercase().split_whitespace().collect::<Vec<_>>().join(" ");
        // The rows of each card, with its Show all.
        let stale_rows = stale_shown + usize::from(stale_shown < lib.stale.len());
        let drift_rows = drift_shown + usize::from(drift_shown < lib.drift.len());
        let row = move |w: &mut Self, i: usize, _: &mut Window, cx: &mut Context<Self>| {
            let c = Theme::of(cx).c;
            let gap = px(24.);
            let card = |row: Stateful<Div>, i: usize, n: usize, inset| {
                let above = if i == 0 { tokens::SPACE_8 } else { px(0.) };
                in_column(
                    card_row(row.into_any_element(), i == 0, i + 1 == n, Some(inset), &c),
                    above,
                )
            };
            let label = |name: String, n: usize| kit::section(name, &c).child(kit::pill(n.to_string(), c.fg_muted));
            let el = match items[i] {
                Item::Head => in_column(w.head_el(cx), px(36.)),
                Item::Sheet(s) => in_column(w.sheet_el(s, cx), gap),
                Item::NewPage => {
                    let icon = kit::icon("add", px(14.), c.fg_muted);
                    in_column(w.field_el(icon, &w.new_page.input, &c), gap)
                }
                Item::ToReview => in_column(w.to_review(lib.waiting, cx), gap),
                Item::Top => in_column(w.top_el(cx), gap),
                Item::NoPages => in_column(kit::empty("No pages yet", &c), gap),
                Item::Section(i) => {
                    let (name, pages) = &lib.sections[i];
                    in_column(label(name.clone(), pages.len()), gap)
                }
                Item::Page(i, j) => {
                    let pages = &lib.sections[i].1;
                    card(w.page_row(&pages[j], cx), j, pages.len(), px(54.))
                }
                Item::Look => in_column(w.look_head(lib.stale.len() + lib.drift.len(), cx), gap),
                Item::Stale(i) => card(w.stale_row(&lib.stale[i], cx), i, stale_rows, px(41.)),
                Item::AllStale => {
                    let more = kit::more_row("wiki-all-stale", format!("Show all {} stale", lib.stale.len()), &c);
                    let more = more.on_click(cx.listener(|w, _, _, cx| {
                        w.all_stale = true;
                        cx.notify();
                    }));
                    card(more, stale_shown, stale_rows, px(41.))
                }
                Item::Drift(i) => {
                    let (f, d) = &lib.drift[i];
                    card(w.drift_row(f, d, cx), i, drift_rows, px(41.))
                }
                Item::AllDrift => {
                    let label = format!("Show all {} maybe changed", lib.drift.len());
                    let more = kit::more_row("wiki-all-drift", label, &c).on_click(cx.listener(|w, _, _, cx| {
                        w.all_drift = true;
                        cx.notify();
                    }));
                    card(more, drift_shown, drift_rows, px(41.))
                }
                Item::NoHits => in_column(kit::empty(format!("Nothing in the wiki matches “{q}”"), &c), gap),
                Item::HitPages => in_column(label("Pages".into(), hits.pages.len()), gap),
                Item::HitPage(i) => card(w.hit_page(&hits.pages[i], &plain, cx), i, hits.pages.len(), px(41.)),
                Item::HitClaims => in_column(w.hit_claims(&hits, &plain, cx), gap),
            };
            el.when(i + 1 == items.len(), |d| d.pb(px(48.))).into_any_element()
        };
        self.list.view(cx.processor(row)).into_any_element()
    }
}
