// How the Library index draws: the head (search, New page, Ask, Archived), search results, or Review, the pages changed
// last, the overview, the sections and Needs a look; plus the shared row and button pieces the other views use.
use crate::format::plural;
use crate::theme::kit::Tip as _;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::Input;
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};
use serde_json::json;

use super::claims::state;
use super::rules::{self, page_of, page_title};
use super::{Sheet, View, Wiki};
use crate::hub::long::{card_row, in_column};
use crate::hub::meetings::list::line;
use crate::hub::meetings::rules::Decision;
use crate::hub::rows::{key, meeting_title};
use crate::hub::tasks::search::match_hits;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};
use crate::time::{day, now_ms, when};
use crate::workspace::editor::gutter::age;
use crate::workspace::files::char_ranges;

// The pages under Recently changed.
const RECENT: usize = 5;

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

fn lit(t: &str, query: &str, c: &Colors) -> StyledText {
    let hits = if query.is_empty() {
        Vec::new()
    } else {
        match_hits(t, query)
    };
    StyledText::new(t.to_string()).with_highlights(char_ranges(t, &hits, c.accent))
}

#[derive(Clone, Copy)]
enum Item {
    Sheet(Sheet),
    NewPage,
    ToReview,
    Loading,
    RecentHead,
    Recent(usize),
    Overview,
    NoPages,
    Section(usize),
    Page(usize, usize),
    AllPages(usize),
    Look,
    Stale(usize),
    AllStale,
    Drift(usize),
    AllDrift,
    NoHits,
    HitClaims,
    HitClaim(usize),
    AllClaims,
    HitPages,
    HitPage(usize),
}

// Where a page's row stands, which decides what stands at its end.
#[derive(Clone, Copy, PartialEq)]
enum At {
    Recent,
    Section,
    Hit,
}

// What the index shows of all pages and claims, computed once per change of the rows.
pub struct Library {
    overview: Option<Row>,
    pub sections: Vec<(String, Vec<Row>)>,
    // By page key.
    pub lines: HashMap<String, rules::PageLine>,
    recent: Vec<Row>,
    pub proposed: HashSet<String>,
    pub waiting: usize,
    pub archived: bool,
    pub stale: Vec<Row>,
    pub drift: Vec<(Row, Decision)>,
}

// What a search found, with the first claims of `claims_n` until all are asked for.
pub struct Hits {
    pages: Vec<Row>,
    claims: Vec<Row>,
    claims_n: usize,
}

// The claims to confirm here. The memories among them are on the Memory page.
pub fn stale_on_pages(facts: &[Row], pages: &[Row], meetings: &[Row], now: i64) -> Vec<Row> {
    let mut out = rules::stale_facts(facts, pages, meetings, now);
    out.retain(|f| page_of(f).is_some());
    out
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
            let lines = rules::page_lines(pages, facts);
            Library {
                recent: rules::recent_pages(pages, &lines, RECENT),
                lines,
                overview: rules::overview(pages),
                sections: rules::sections(pages),
                proposed: rules::proposed_page_ids(facts),
                waiting: rules::page_proposals(facts).len(),
                archived: !rules::archived_pages(pages).is_empty(),
                stale: stale_on_pages(facts, pages, meetings, now),
                drift: rules::drift_facts(facts, pages, meetings, now, 90),
            }
        })
    }

    fn head_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let lib = self.library(cx);
        let archived = lib.archived;
        let waiting = lib.waiting > 0;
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
                kit::title_bar("Library", None, &c)
                    .child(sheet(self, Sheet::Ask, "Ask", "sparkle", cx))
                    .when(archived, |d| {
                        d.child(sheet(self, Sheet::Archived, "Archived", "archive", cx))
                    })
                    .child(
                        // Claims to review take the page's one filled button.
                        if waiting {
                            kit::action("wiki-new-page", "New page", "add", &c)
                        } else {
                            kit::primary("wiki-new-page", "New page", "add", &c)
                        }
                        .on_click(cx.listener(|w, _, window, cx| w.start_adding(window, cx))),
                    ),
            )
            .child(kit::search(&self.search, &c))
    }

    fn sheet_el(&self, s: Sheet, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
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
            Sheet::Archived => {
                for p in rules::archived_pages(self.rows("pages", cx)) {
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
                                    let (to, from) = (json!({ "state": null }), json!({ "state": "retired" }));
                                    w.act(cx, |d, cx| d.edit_one("pages", &row, to, from, done, cx));
                                },
                            )),
                        ),
                    );
                }
            }
        }
        out
    }

    // A claim a search found, whole, over the name of its page.
    fn hit_claim(&self, f: &Row, plain: &str, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let mut place = match page_of(f) {
            Some(_) => self.claim_page(f, cx),
            None => "Memory".into(),
        };
        if state(f) == Some("retired") {
            place.push_str(" · Retired");
        }
        let claim = f.clone();
        kit::row(SharedString::from(format!("claim-hit-{}", key(f))), &c)
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .gap(px(1.))
                    .child(div().text_color(c.fg_strong).child(lit(text(f, "text"), plain, &c)))
                    .child(div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(place)),
            )
            .on_click(cx.listener(move |w, _, window, cx| w.open_claim(&claim, window, cx)))
    }

    fn to_review(&self, n: usize, cx: &mut Context<Self>) -> kit::Stop {
        let c = Theme::of(cx).c;
        kit::stop(div().id("wiki-to-review"), &c, cx)
            .flex()
            .items_center()
            .gap(tokens::SPACE_12)
            .p(px(14.))
            .rounded(tokens::R_CARD)
            .border_1()
            .border_color(c.border_card)
            .cursor_pointer()
            .child(kit::tile("lightbulb-sparkle", c.accent))
            .child(kit::lines(
                div()
                    .font_weight(FontWeight::MEDIUM)
                    .child(format!("{} to review", plural(n, "claim"))),
                Some("Proposed from your chats and meetings".into()),
                &c,
            ))
            .child(kit::primary("wiki-review-go", "Review", "check", &c))
            .on_click(cx.listener(|w, _, window, cx| w.go(View::Review, window, cx)))
    }

    fn overview_el(&self, o: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let id = text(o, "id").to_string();
        let row = kit::stop(kit::row("wiki-overview", &c), &c, cx)
            .child(kit::lines(page_title(o), Some(text(o, "summary").to_string()), &c))
            .child(kit::icon("chevron-right", px(14.), c.fg_muted))
            .on_click(cx.listener(move |w, _, window, cx| w.open(&id, window, cx)));
        kit::list(vec![row.into_any_element()], kit::ROW_PAD, &c)
    }

    // A page and the newest thing it says. `plain` is what a search looks for, which the title marks.
    fn page_row(&self, p: &Row, at: At, plain: &str, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let lib = self.library(cx);
        let review = rules::needs_review(p, &lib.proposed);
        let line = lib.lines.get(&key(p));
        let about = line.and_then(|l| l.newest.clone());
        let about = about.unwrap_or_else(|| rules::one_line(text(p, "summary")));
        let about = if at == At::Recent {
            let changed = day(line.map_or(0, |l| l.changed), now_ms());
            [changed, about]
                .into_iter()
                .filter(|t| !t.is_empty())
                .collect::<Vec<_>>()
                .join(" · ")
        } else {
            about
        };
        let title: kit::Title = if plain.is_empty() {
            page_title(p).into()
        } else {
            lit(&page_title(p), plain, &c).into()
        };
        let name = match at {
            At::Recent => "recent",
            At::Section => "page",
            At::Hit => "hit",
        };
        let (id, row) = (text(p, "id").to_string(), p.clone());
        kit::row(SharedString::from(format!("{name}-{}", key(p))), &c)
            .child(kit::lines(title, Some(about), &c))
            .when(at == At::Section, |d| {
                d.child(
                    kit::hover_button(
                        SharedString::from(format!("archive-{}", key(p))),
                        "Archive",
                        "archive",
                        &c,
                    )
                    .tip("Archive")
                    .on_click(cx.listener(move |w, _, window, cx| {
                        cx.stop_propagation();
                        w.archive(&row, window, cx);
                    })),
                )
            })
            // Last in every list, so the marks stand under each other.
            .when(review, |d| d.child(kit::pill("Needs review", c.accent)))
            .on_click(cx.listener(move |w, _, window, cx| w.open(&id, window, cx)))
    }

    // Needs a look: stale claims to confirm and claims a later decision may have changed.
    fn look_head(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        kit::section("Needs a look", &c).child(
            small("wiki-look", if self.look_open { "Hide" } else { "Show" }).on_click(cx.listener(|w, _, _, cx| {
                w.look_open = !w.look_open;
                cx.notify();
            })),
        )
    }

    fn claim_page(&self, f: &Row, cx: &App) -> String {
        self.rows("pages", cx)
            .iter()
            .find(|p| Some(text(p, "id")) == page_of(f) && text(p, "profile") == text(f, "profile"))
            .map_or_else(|| "Page not found".into(), page_title)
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
        let (claim, row) = (f.clone(), f.clone());
        kit::row(SharedString::from(format!("stale-{}", key(f))), &c)
            .child(kit::icon("history", px(15.), c.warn))
            .child(kit::lines(text(f, "text").to_string(), Some(meta), &c))
            .child(
                kit::chip(format!("confirm-{}", key(f)), "Confirm", false, &c).on_click(cx.listener(
                    move |w, _, _, cx| {
                        cx.stop_propagation();
                        w.act(cx, |d, cx| d.confirm(&row, cx));
                    },
                )),
            )
            .on_click(cx.listener(move |w, _, window, cx| w.open_claim(&claim, window, cx)))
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
        let claim = f.clone();
        kit::row(SharedString::from(format!("drift-{}", key(f))), &c)
            .child(kit::icon("warning", px(15.), c.warn))
            .child(kit::lines(text(f, "text").to_string(), Some(meta), &c))
            .on_click(cx.listener(move |w, _, window, cx| w.open_claim(&claim, window, cx)))
    }

    // The rows of a section's card, with its Show all.
    fn section_rows(&self, name: &str, n: usize) -> usize {
        if self.open_sections.contains(name) {
            n
        } else {
            n.min(kit::FOLD + 1)
        }
    }

    pub fn index_el(&self, cx: &mut Context<Self>) -> AnyElement {
        let q = self.query(cx);
        let lib = self.library(cx);
        let mut items: Vec<(Item, String, Option<FocusHandle>)> = vec![];
        // Restoring the last archived page takes the Archived button away, so its sheet goes too.
        if let Some(s) = self.sheet.filter(|s| *s != Sheet::Archived || lib.archived) {
            let focus = (s == Sheet::Ask).then(|| self.ask.input.focus_handle(cx));
            items.push((Item::Sheet(s), format!("{s:?}"), focus));
        }
        if self.adding {
            items.push((Item::NewPage, "new".into(), Some(self.new_page.input.focus_handle(cx))));
        }
        let all = self.all_hits;
        let hits = self.hits.get((self.hub.read(cx).rev, q.clone(), all), || {
            let (pages, claims) = rules::search_wiki(self.rows("pages", cx), self.rows("facts", cx), &q);
            Hits {
                pages: pages.into_iter().cloned().collect(),
                claims_n: claims.len(),
                claims: claims
                    .into_iter()
                    .take(if all { usize::MAX } else { kit::FOLD })
                    .cloned()
                    .collect(),
            }
        });
        let shown = |all: bool, n: usize| if all { n } else { n.min(kit::FOLD) };
        let stale_shown = shown(self.all_stale, lib.stale.len());
        let drift_shown = shown(self.all_drift, lib.drift.len());
        if q.is_empty() {
            if lib.waiting > 0 {
                items.push((Item::ToReview, "review".into(), None));
            }
            if !lib.recent.is_empty() {
                items.push((Item::RecentHead, "recent".into(), None));
                let rows = lib.recent.iter().enumerate();
                items.extend(rows.map(|(i, p)| (Item::Recent(i), format!("recent:{}", key(p)), None)));
            }
            if lib.overview.is_some() {
                items.push((Item::Overview, "overview".into(), None));
            }
            if !self.hub.read(cx).tables.contains_key("pages") {
                items.push((Item::Loading, "loading".into(), None));
            } else if lib.sections.is_empty() && !self.adding {
                items.push((Item::NoPages, "none".into(), None));
            }
            for (i, (name, pages)) in lib.sections.iter().enumerate() {
                items.push((Item::Section(i), format!("section:{name}"), None));
                let n = shown(self.open_sections.contains(name), pages.len());
                let rows = pages.iter().take(n).enumerate();
                items.extend(rows.map(|(j, p)| (Item::Page(i, j), key(p), None)));
                if n < pages.len() {
                    items.push((Item::AllPages(i), format!("all:{name}"), None));
                }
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
            if !hits.claims.is_empty() {
                items.push((Item::HitClaims, "hit-claims".into(), None));
                let rows = hits.claims.iter().enumerate();
                items.extend(rows.map(|(i, f)| (Item::HitClaim(i), format!("claim-hit:{}", key(f)), None)));
                if hits.claims.len() < hits.claims_n {
                    items.push((Item::AllClaims, "all-claims".into(), None));
                }
            }
            if !hits.pages.is_empty() {
                items.push((Item::HitPages, "hit-pages".into(), None));
                let rows = hits.pages.iter().enumerate();
                items.extend(rows.map(|(i, p)| (Item::HitPage(i), format!("hit:{}", key(p)), None)));
            }
        }
        let (items, rows): (Vec<Item>, Vec<_>) = items.into_iter().map(|(i, k, f)| (i, (k, f))).unzip();
        self.list.set(rows, None);
        let plain = q.to_lowercase().split_whitespace().collect::<Vec<_>>().join(" ");
        // The rows of each card, with its Show all.
        let stale_rows = stale_shown + usize::from(stale_shown < lib.stale.len());
        let drift_rows = drift_shown + usize::from(drift_shown < lib.drift.len());
        let claim_rows = hits.claims.len() + usize::from(hits.claims.len() < hits.claims_n);
        let row = move |w: &mut Self, i: usize, _: &mut Window, cx: &mut Context<Self>| {
            let c = Theme::of(cx).c;
            // The first part stands right under the header.
            let gap = if i == 0 { tokens::SPACE_4 } else { px(24.) };
            let card = |row: Stateful<Div>, i: usize, n: usize, inset: Pixels, cx: &App| {
                let above = if i == 0 { tokens::SPACE_8 } else { px(0.) };
                let row = kit::stop(row, &c, cx);
                in_column(
                    card_row(row.into_any_element(), i == 0, i + 1 == n, Some(inset), &c),
                    above,
                )
            };
            let el = match items[i] {
                Item::Sheet(s) => in_column(w.sheet_el(s, cx), gap),
                Item::NewPage => {
                    let icon = kit::icon("add", px(14.), c.fg_muted);
                    in_column(w.field_el(icon, &w.new_page.input, &c), gap)
                }
                Item::ToReview => in_column(w.to_review(lib.waiting, cx), gap),
                Item::Overview => in_column(div().children(lib.overview.as_ref().map(|o| w.overview_el(o, cx))), gap),
                Item::Loading => in_column(kit::loading("wiki-loading", 5), gap),
                Item::NoPages => {
                    let text = "A page holds what is true about a team, a project or a person. Start with New page.";
                    in_column(w.hub.read(cx).empty_state("book", "No pages yet", text, &c), gap)
                }
                Item::RecentHead => in_column(kit::section("Recently changed", &c), gap),
                Item::Recent(i) => {
                    let row = w.page_row(&lib.recent[i], At::Recent, "", cx);
                    card(row, i, lib.recent.len(), kit::ROW_PAD, cx)
                }
                Item::Section(i) => in_column(kit::section(lib.sections[i].0.clone(), &c), gap),
                Item::Page(i, j) => {
                    let (name, pages) = &lib.sections[i];
                    let row = w.page_row(&pages[j], At::Section, "", cx);
                    card(row, j, w.section_rows(name, pages.len()), kit::ROW_PAD, cx)
                }
                Item::AllPages(i) => {
                    let (name, pages) = &lib.sections[i];
                    let id = SharedString::from(format!("wiki-all-{name}"));
                    let open = name.clone();
                    let more = kit::show_all(id, pages.len(), &c).pl(kit::ROW_PAD);
                    let more = more.on_click(cx.listener(move |w, _, _, cx| {
                        w.open_sections.insert(open.clone());
                        cx.notify();
                    }));
                    card(more, kit::FOLD, kit::FOLD + 1, kit::ROW_PAD, cx)
                }
                Item::Look => in_column(w.look_head(cx), gap),
                Item::Stale(i) => card(w.stale_row(&lib.stale[i], cx), i, stale_rows, px(41.), cx),
                Item::AllStale => {
                    let more = kit::more_row("wiki-all-stale", format!("Show all {} stale", lib.stale.len()), &c);
                    let more = more.on_click(cx.listener(|w, _, _, cx| {
                        w.all_stale = true;
                        cx.notify();
                    }));
                    card(more, stale_shown, stale_rows, px(41.), cx)
                }
                Item::Drift(i) => {
                    let (f, d) = &lib.drift[i];
                    card(w.drift_row(f, d, cx), i, drift_rows, px(41.), cx)
                }
                Item::AllDrift => {
                    let label = format!("Show all {} maybe changed", lib.drift.len());
                    let more = kit::more_row("wiki-all-drift", label, &c).on_click(cx.listener(|w, _, _, cx| {
                        w.all_drift = true;
                        cx.notify();
                    }));
                    card(more, drift_shown, drift_rows, px(41.), cx)
                }
                Item::NoHits => in_column(kit::empty(format!("Nothing in the Library matches “{q}”"), &c), gap),
                Item::HitClaims => in_column(kit::section("Claims", &c), gap),
                Item::HitClaim(i) => {
                    let row = w.hit_claim(&hits.claims[i], &plain, cx);
                    card(row, i, claim_rows, kit::ROW_PAD, cx)
                }
                Item::AllClaims => {
                    let more = kit::show_all("wiki-all-claims", hits.claims_n, &c).pl(kit::ROW_PAD);
                    let more = more.on_click(cx.listener(|w, _, _, cx| {
                        w.all_hits = true;
                        cx.notify();
                    }));
                    card(more, hits.claims.len(), claim_rows, kit::ROW_PAD, cx)
                }
                Item::HitPages => in_column(kit::section("Pages", &c), gap),
                Item::HitPage(i) => {
                    let row = w.page_row(&hits.pages[i], At::Hit, &plain, cx);
                    card(row, i, hits.pages.len(), kit::ROW_PAD, cx)
                }
            };
            el.when(i + 1 == items.len(), |d| d.pb(px(48.))).into_any_element()
        };
        let list = self.list.view(cx.processor(row));
        kit::held(self.head_el(cx), list).into_any_element()
    }
}
