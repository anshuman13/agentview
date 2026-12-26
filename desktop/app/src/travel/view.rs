// The Travel page in the hub's style: a large title with its actions, trips as cards, Archived folded, and the open
// trip with its timeline in cards, from today on while it is under way, then the checklist, receipts and notes.
use crate::format::plural;
use crate::theme::kit::Tip as _;
use gpui_kit::component::input::{Input, Textarea};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::data::{PlanItem, Receipt, Trip};
use super::rules;
use super::{CONTEXT, FOLD, Sheet, Travel, notes_key, today};
use crate::held::{ELSEWHERE, Unsaved};
use crate::theme::Colors;
use crate::theme::dialog::Dialog;
use crate::theme::menu::{self, Entry};
use crate::theme::{Theme, dialog, keys, kit, tokens};

fn kind_icon(kind: &str) -> &'static str {
    match kind {
        "flight" => "send",
        "train" => "arrow-right",
        "taxi" => "location",
        "hotel" => "home",
        "event" => "calendar",
        "meal" => "coffee",
        _ => "circle-filled",
    }
}

fn state_color(state: &str, c: &Colors) -> Hsla {
    match state {
        "now" => c.accent,
        "upcoming" => c.ok,
        _ => c.fg_muted,
    }
}

// The trip's tile: its first flight or train, else a briefcase.
fn trip_icon(t: &Trip) -> &'static str {
    t.plan
        .iter()
        .find(|i| matches!(i.kind.as_str(), "flight" | "train"))
        .map_or("briefcase", |i| kind_icon(&i.kind))
}

fn footnote(text: impl Into<SharedString>, color: Hsla) -> Div {
    div()
        .px(tokens::SPACE_4)
        .text_size(tokens::TEXT_SMALL)
        .text_color(color)
        .child(text.into())
}

fn first_line(text: &str) -> String {
    text.lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("")
        .to_string()
}

// A label that opens what is folded under it.
fn fold_head(id: &'static str, label: &'static str, open: bool, c: &Colors) -> Stateful<Div> {
    let strong = c.fg_strong;
    div()
        .id(id)
        .flex()
        .items_center()
        .gap(tokens::SPACE_6)
        .min_h(tokens::H_TREE)
        .px(tokens::SPACE_4)
        .cursor_pointer()
        .text_size(tokens::TEXT_SMALL)
        .font_weight(FontWeight::MEDIUM)
        .text_color(c.fg_muted)
        .hover(move |d| d.text_color(strong))
        .child(kit::icon(
            if open { "chevron-down" } else { "chevron-right" },
            tokens::ICON_SMALL,
            c.fg_muted,
        ))
        .child(label)
}

impl Travel {
    fn header_el(&self, trip: Option<&Trip>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let Some(t) = trip else {
            let d = self.data.as_ref();
            let sub = d.map(|d| match rules::split_trips(&d.trips, &today()).0.len() {
                0 => "No upcoming trips".to_string(),
                n => format!("{} coming up", plural(n, "trip")),
            });
            let bar = kit::title_bar("Travel", sub, &c);
            if d.is_none() {
                return bar;
            }
            let find = kit::action(
                "tv-find",
                if self.finding {
                    "Reading calendar…"
                } else {
                    "Find in calendar"
                },
                "calendar",
                &c,
            )
            .on_click(cx.listener(|t, _, _, cx| t.find(cx)));
            // The open form has its own filled button.
            return bar.child(find).children(self.sheet.is_none().then(|| {
                kit::primary("tv-new", "New trip", "add", &c)
                    .on_click(cx.listener(|t, _, window, cx| t.open_sheet(Sheet::Trip(None), window, cx)))
            }));
        };
        let day = today();
        let (title, sub) = match self.sub {
            Some(s) => (s.to_string(), None),
            None => {
                let dates = rules::trip_dates(t);
                let state = rules::trip_state_text(&t.from, &t.to, &day);
                let parts: Vec<&str> = [dates.as_str(), state.as_str()]
                    .into_iter()
                    .filter(|p| !p.is_empty())
                    .collect();
                (t.name.clone(), Some(parts.join(" · ")))
            }
        };
        let back_label = if self.sub.is_some() {
            t.name.clone()
        } else {
            "Travel".to_string()
        };
        let more = menu::more("tv-more", Self::trip_menu(&t.id, cx));
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .child(
                div().flex().child(
                    kit::action("tv-back", back_label, "arrow-left", &c)
                        .ml(-tokens::SPACE_8)
                        .on_click(cx.listener(|t, _, window, cx| t.back(window, cx))),
                ),
            )
            .child(kit::title_bar(title, sub, &c).child(more))
    }

    fn trip_menu(id: &str, cx: &mut Context<Self>) -> Vec<Entry> {
        type Act = Box<dyn Fn(&mut Travel, &mut Window, &mut Context<Travel>)>;
        let entry = |label: &'static str, icon: &'static str, act: Act| {
            let me = cx.entity().downgrade();
            Entry::new(label, icon, move |window, cx| {
                let _ = me.update(cx, |t, cx| act(t, window, cx));
            })
        };
        let id = id.to_owned();
        vec![
            entry("Ask the agent", "sparkle", Box::new(|t, _, cx| t.ask(cx))),
            entry(
                "Home address",
                "home",
                Box::new(|t, window, cx| t.open_sheet(Sheet::Home, window, cx)),
            ),
            entry(
                "Edit trip",
                "edit",
                Box::new(move |t, window, cx| t.open_sheet(Sheet::Trip(Some(id.clone())), window, cx)),
            ),
            entry("Copy summary", "copy", Box::new(|t, _, cx| t.copy_summary(cx))),
            entry(
                "Delete trip",
                "trash",
                Box::new(|t, _, cx| {
                    t.confirm = true;
                    cx.notify();
                }),
            )
            .danger(),
        ]
    }

    fn sheet_el(&self, sheet: &Sheet, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let (title, fields) = match sheet {
            Sheet::Home => ("Home address", vec![&self.home]),
            Sheet::Trip(id) => (
                if id.is_some() { "Edit trip" } else { "New trip" },
                vec![&self.name, &self.from, &self.to],
            ),
        };
        const LINES: [&str; 3] = ["tv-line-0", "tv-line-1", "tv-line-2"];
        let rows = self.sheet_rows();
        let fields: Vec<_> = fields
            .into_iter()
            .zip(rows)
            .enumerate()
            .map(|(i, (field, row))| {
                let settle = cx.listener(move |t, pick, window, cx| t.settle_sheet(i, *pick, window, cx));
                div()
                    .child(Input::new(&field.input))
                    .children(field.line(LINES[i], &row, ELSEWHERE, settle, &c, cx))
            })
            .collect();
        kit::card(&c)
            .gap(tokens::SPACE_8)
            .p(tokens::SPACE_16)
            .child(
                div()
                    .text_size(tokens::TEXT_HEADLINE)
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(title),
            )
            .children(fields)
            .child(
                div()
                    .flex()
                    .justify_end()
                    .gap(tokens::SPACE_8)
                    .pt(tokens::SPACE_4)
                    .child(
                        kit::button("tv-sheet-cancel", "Cancel", &c)
                            .on_click(cx.listener(|t, _, window, cx| t.cancel_sheet(window, cx))),
                    )
                    .child(
                        kit::primary("tv-sheet-save", "Save", "check", &c)
                            .on_click(cx.listener(|t, _, _, cx| t.save_sheet(cx))),
                    ),
            )
    }

    fn trip_card(&self, t: &Trip, receipts: &[Receipt], cx: &mut Context<Self>) -> kit::Stop {
        let c = Theme::of(cx).c;
        let f = rules::trip_facts(&t.from, &t.to, receipts, &today());
        let tone = state_color(f.state, &c);
        let id = t.id.clone();
        let card = kit::card(&c)
            .id(SharedString::from(format!("tv-trip-{}", t.id)))
            .flex_row()
            .items_center()
            .gap(tokens::SPACE_12)
            .min_h(px(64.))
            .px(tokens::SPACE_16)
            .py(tokens::SPACE_12)
            .cursor_pointer()
            .hover(|d| d.bg(c.card_hover))
            .child(
                kit::tile(trip_icon(t), tone)
                    .size(tokens::ROW_H)
                    .rounded(tokens::RADIUS_PILL),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .gap(tokens::SPACE_2)
                    .child(
                        div()
                            .text_size(tokens::TEXT_HEADLINE)
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(c.fg_strong)
                            .overflow_hidden()
                            .text_ellipsis()
                            .whitespace_nowrap()
                            .child(t.name.clone()),
                    )
                    .child(
                        div()
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.fg_muted)
                            .overflow_hidden()
                            .text_ellipsis()
                            .whitespace_nowrap()
                            .child(rules::trip_meta(t, &f)),
                    ),
            )
            .when(!f.state_text.is_empty(), |d| {
                d.child(kit::pill(f.state_text.clone(), tone))
            })
            .child(kit::icon("chevron-right", tokens::ICON, c.fg_muted))
            .on_click(cx.listener(move |t, _, window, cx| t.open_trip(id.clone(), window, cx)));
        kit::stop(card, &c, cx)
    }

    fn failed(&self, text: String, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let retry = kit::button("tv-retry", "Retry", &c).on_click(cx.listener(|t, _, _, cx| t.load(cx)));
        kit::failed(text, Some(retry), &c)
    }

    fn list_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let Some(d) = &self.data else {
            return match &self.error {
                Some(e) => self.failed(format!("Could not load trips: {e}"), cx),
                None => kit::loading("tv-loading", 5),
            };
        };
        let (active, archived) = rules::split_trips(&d.trips, &today());
        let receipts_of =
            |t: &Trip| -> Vec<Receipt> { d.receipts.iter().filter(|r| r.trip_id == t.id).cloned().collect() };
        let shown = if self.all { active.len() } else { active.len().min(FOLD) };
        let cards: Vec<_> = active[..shown]
            .iter()
            .map(|t| self.trip_card(t, &receipts_of(t), cx))
            .collect();
        let more = (shown < active.len()).then(|| {
            div().flex().child(
                kit::action("tv-all", format!("Show all {}", active.len()), "chevron-down", &c).on_click(cx.listener(
                    |t, _, _, cx| {
                        t.all = true;
                        cx.notify();
                    },
                )),
            )
        });
        let open = self.archived_open;
        let archived_cards: Vec<_> = if open {
            archived
                .iter()
                .map(|t| self.trip_card(t, &receipts_of(t), cx))
                .collect()
        } else {
            vec![]
        };
        let upcoming = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .when(active.is_empty(), |g| g.child(kit::empty("No upcoming trips", &c)))
            .children(cards)
            .children(more);
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .child(kit::group(kit::section("Upcoming", &c), upcoming))
            .when(!archived.is_empty(), |d| {
                let head = fold_head("tv-archived", "Archived", open, &c).on_click(cx.listener(|t, _, _, cx| {
                    t.archived_open = !t.archived_open;
                    cx.notify();
                }));
                d.child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(tokens::SPACE_8)
                        .child(head)
                        .children(archived_cards),
                )
            })
    }

    fn itinerary_el(&self, trip: &Trip, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let day = today();
        if trip.plan.is_empty() {
            return kit::group(kit::section("Itinerary", &c), kit::empty("No plan yet", &c));
        }
        let under_way = rules::trip_state(&trip.from, &trip.to, &day) == "now";
        let now = crate::time::local(crate::time::now_ms())
            .strftime("%Y-%m-%d %H:%M")
            .to_string();
        let next = under_way.then(|| rules::next_item(&trip.plan, &now)).flatten();
        let next = next.map(|i| i.id).unwrap_or_default();
        let (ahead, over) = if under_way {
            rules::days_ahead(&trip.plan, &now)
        } else {
            (rules::group_plan(&trip.plan), vec![])
        };
        let nothing = ahead.is_empty().then(|| kit::empty("Nothing more planned", &c));
        let ahead: Vec<Div> = ahead
            .iter()
            .map(|(d, items)| self.day_el(d, items, &next, &day, cx))
            .collect();
        let earlier = (!over.is_empty()).then(|| {
            let open = self.over_open;
            let head = fold_head("tv-over", "Earlier days", open, &c).on_click(cx.listener(|t, _, _, cx| {
                t.over_open = !t.over_open;
                cx.notify();
            }));
            let shown = if open { over.as_slice() } else { &[] };
            let days: Vec<Div> = shown
                .iter()
                .map(|(d, items)| self.day_el(d, items, &next, &day, cx))
                .collect();
            div().flex().flex_col().gap(tokens::SPACE_16).child(head).children(days)
        });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .children(nothing)
            .children(ahead)
            .children(earlier)
    }

    // A day of the itinerary; `next` is the id of the item that is next or runs now.
    fn day_el(&self, day: &str, items: &[PlanItem], next: &str, today: &str, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let last = items.len().saturating_sub(1);
        let lines: Vec<Div> = items
            .iter()
            .enumerate()
            .map(|(n, i)| {
                let tone = if !next.is_empty() && next == i.id {
                    c.accent
                } else {
                    c.fg_muted
                };
                div()
                    .flex()
                    .gap(tokens::SPACE_12)
                    .px(kit::ROW_PAD)
                    .pt(tokens::SPACE_8)
                    .when(n == last, |d| d.pb(tokens::SPACE_4))
                    .child(
                        div()
                            .w(px(52.))
                            .flex_none()
                            .pt(tokens::SPACE_6)
                            .text_right()
                            .text_size(tokens::TEXT_SMALL)
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(tone)
                            .child(if i.start.is_empty() {
                                "All day".to_string()
                            } else {
                                i.start.clone()
                            }),
                    )
                    .child(
                        div()
                            .relative()
                            .flex()
                            .flex_none()
                            .justify_center()
                            .w(tokens::H_CONTROL)
                            .child(kit::tile(kind_icon(&i.kind), tone))
                            .when(n < last, |d| {
                                d.child(
                                    div()
                                        .absolute()
                                        .top(tokens::SPACE_32)
                                        .bottom(-tokens::SPACE_4)
                                        .left(px(13.5))
                                        .w(tokens::LINE)
                                        .bg(c.border_strong),
                                )
                            }),
                    )
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .flex_1()
                            .min_w_0()
                            .min_h(tokens::H_HEADER)
                            .pb(tokens::SPACE_8)
                            .child(div().pt(tokens::SPACE_4).text_color(c.fg_strong).child(i.title.clone()))
                            .children(Self::item_line(i, &c, cx)),
                    )
            })
            .collect();
        kit::group(
            kit::section(rules::day_label(day, today), &c),
            kit::card(&c).py(tokens::SPACE_4).children(lines),
        )
    }

    // The muted line of an item: its booking code, which a click copies, and its place.
    fn item_line(i: &PlanItem, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let strong = c.fg_strong;
        let code = (!i.reference.is_empty()).then(|| {
            let code = i.reference.clone();
            div()
                .id(SharedString::from(format!("tv-code-{}", i.id)))
                .flex()
                .items_center()
                .gap(tokens::SPACE_4)
                .cursor_pointer()
                .hover(move |d| d.text_color(strong))
                .child(code.clone())
                .child(kit::icon("copy", tokens::ICON_SMALL, c.fg_muted))
                .tip("Copy the booking code")
                .on_click(cx.listener(move |t, _, _, cx| t.copy_code(&code, cx)))
        });
        let place = (!i.place.is_empty()).then(|| i.place.clone());
        (code.is_some() || place.is_some()).then(|| {
            div()
                .flex()
                .flex_wrap()
                .gap_x(tokens::SPACE_12)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .children(code)
                .children(place)
        })
    }

    fn overview_el(&self, trip: &Trip, receipts: &[Receipt], cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let totals = rules::totals_text(receipts);
        let rows = [
            (
                "Checklist",
                "checklist",
                c.accent,
                rules::checklist_text(&trip.checklist),
            ),
            (
                "Receipts",
                "credit-card",
                c.ok,
                if totals.is_empty() && !receipts.is_empty() {
                    receipts.len().to_string()
                } else {
                    totals
                },
            ),
            (
                "Notes",
                "note",
                c.fg_muted,
                if Unsaved::has(&notes_key(&trip.id), cx) {
                    "Not saved yet".into()
                } else {
                    first_line(&trip.notes)
                },
            ),
        ]
        .into_iter()
        .map(|(sub, icon, tone, value)| {
            kit::stop(kit::row(SharedString::from(format!("tv-sub-{sub}")), &c), &c, cx)
                .child(kit::tile(icon, tone))
                .child(div().flex_1().text_color(c.fg_strong).child(sub))
                .child(kit::meta(value, c.fg_muted))
                .child(kit::icon("chevron-right", tokens::ICON, c.fg_muted))
                .on_click(cx.listener(move |t, _, window, cx| t.open_sub(sub, window, cx)))
                .into_any_element()
        })
        .collect();
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .child(self.itinerary_el(trip, cx))
            .child(kit::list(rows, kit::LEAD_INSET, &c))
    }

    fn checklist_el(&self, trip: &Trip, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        if trip.checklist.is_empty() {
            return kit::empty("No checklist for this trip", &c);
        }
        let rows = trip
            .checklist
            .iter()
            .map(|x| {
                let (trip_id, id) = (trip.id.clone(), x.id.clone());
                kit::stop(kit::row(SharedString::from(format!("tv-check-{}", x.id)), &c), &c, cx)
                    .child(kit::check(x.done, &c))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .text_color(if x.done { c.fg_muted } else { c.fg_strong })
                            .child(x.text.clone()),
                    )
                    .on_click(cx.listener(move |t, _, _, cx| t.flip(trip_id.clone(), id.clone(), cx)))
                    .into_any_element()
            })
            .collect();
        kit::list(rows, kit::LEAD_INSET, &c)
    }

    fn receipts_el(&self, receipts: &[Receipt], cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        if receipts.is_empty() {
            return kit::empty(
                "No receipts yet. Add them in the phone app; the amount is filled in for you.",
                &c,
            );
        }
        let mut sorted = receipts.to_vec();
        sorted.sort_by(|a, b| b.added_at.total_cmp(&a.added_at));
        let shown = if self.receipts_all {
            sorted.len()
        } else {
            sorted.len().min(FOLD)
        };
        let mut rows: Vec<AnyElement> = sorted[..shown]
            .iter()
            .map(|r| {
                let pdf = r.mime == "application/pdf";
                kit::still_row(SharedString::from(format!("tv-receipt-{}", r.id)))
                    .child(kit::tile(if pdf { "file-pdf" } else { "file-media" }, c.fg_muted))
                    .child(kit::lines(
                        if r.merchant.is_empty() {
                            r.name.clone()
                        } else {
                            r.merchant.clone()
                        },
                        Some(rules::receipt_meta(r)),
                        &c,
                    ))
                    .child(
                        div()
                            .flex_none()
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(c.fg_strong)
                            .child(rules::receipt_amount(r)),
                    )
                    .into_any_element()
            })
            .collect();
        if shown < sorted.len() {
            rows.push(
                kit::more_row("tv-receipts-all", format!("Show all {}", sorted.len()), &c)
                    .on_click(cx.listener(|t, _, _, cx| {
                        t.receipts_all = true;
                        cx.notify();
                    }))
                    .into_any_element(),
            );
        }
        let total = rules::totals_text(receipts);
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .child(kit::list(rows, kit::LEAD_INSET, &c))
            .child(footnote(
                format!("Total {}", if total.is_empty() { "none yet" } else { &total }),
                c.fg_muted,
            ))
    }

    fn trip_el(&self, trip: &Trip, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let receipts = self.receipts_of(&trip.id);
        match self.sub {
            Some("Checklist") => self.checklist_el(trip, cx),
            Some("Receipts") => self.receipts_el(&receipts, cx),
            Some(_) => kit::card(&c)
                .p(tokens::SPACE_12)
                .child(Textarea::new(&self.notes.input))
                .children(self.notes.line(
                    "tv-notes-line",
                    &trip.notes,
                    ELSEWHERE,
                    cx.listener(|t, pick, window, cx| t.settle_notes(*pick, window, cx)),
                    &c,
                    cx,
                )),
            None => self.overview_el(trip, &receipts, cx),
        }
    }

    // Asks before the open trip goes.
    fn question(&self, cx: &mut Context<Self>) -> Option<Dialog> {
        if !self.confirm {
            return None;
        }
        let ask = dialog::dialog(
            "tv-delete",
            "Delete this trip?",
            "Its receipts and their files are deleted too.",
            "Delete trip",
            cx.listener(|t, _, _, cx| t.delete(cx)),
            cx.listener(|t, _, _, cx| {
                t.confirm = false;
                cx.notify();
            }),
        );
        Some(ask.deletes())
    }
}

impl Render for Travel {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let trip = self.trip().cloned();
        let header = self.header_el(trip.as_ref(), cx);
        let sheet = self.sheet.clone().map(|s| self.sheet_el(&s, cx));
        let body = match &trip {
            Some(t) => self.trip_el(t, cx),
            None => self.list_el(cx),
        };
        let note = self.note.clone().map(|n| {
            let close = kit::icon_button("tv-note-close", "Close", "close", &c).on_click(cx.listener(|t, _, _, cx| {
                t.note = None;
                cx.notify();
            }));
            kit::note(n, c.fg_strong, vec![close], &c)
        });
        let stale = self
            .error
            .as_ref()
            .filter(|_| self.data.is_some())
            .map(|e| self.failed(format!("Could not refresh trips: {e}"), cx));
        let reading = self
            .data
            .as_ref()
            .map_or(0, |d| d.receipts.iter().filter(|r| r.read == "pending").count());
        let part = self.part();
        let scroll = self.scroll.show(&part, self.data.is_some());
        let id = SharedString::from(format!("travel-{part}"));
        keys::over(div().id("travel"), CONTEXT, Some(scroll))
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::back_key))
            .size_full()
            .child(kit::noted(
                kit::held(
                    header,
                    kit::page(
                        id,
                        kit::body()
                            .children(stale)
                            .children(
                                (reading > 0)
                                    .then(|| footnote(format!("Reading {}…", plural(reading, "receipt")), c.fg_muted)),
                            )
                            .children(sheet)
                            .child(body),
                    )
                    .track_scroll(scroll),
                ),
                note,
            ))
            .children(self.question(cx))
    }
}
