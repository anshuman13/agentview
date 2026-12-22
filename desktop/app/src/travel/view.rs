// The Travel page in the hub's style: a large title with its actions, trips as cards, Archived folded, and the open
// trip with its timeline in cards, then the checklist, receipts and notes.
use crate::theme::kit::Tip as _;
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Input, Textarea};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::data::{Receipt, Trip};
use super::rules;
use super::{CONTEXT, FOLD, Sheet, Travel, notes_key, today};
use crate::finance::page;
use crate::held::Unsaved;
use crate::hub::wiki::index::plural;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, keys, kit, tokens};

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
            return bar.child(find).child(
                kit::primary("tv-new", "New trip", "add", &c)
                    .on_click(cx.listener(|t, _, window, cx| t.open_sheet(Sheet::Trip(None), window, cx))),
            );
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
        let close = |t: &mut Travel| t.menu = false;
        let item = |id: &'static str, icon: &str, label: &str| page::menu_item(id, icon, label.to_string(), &c);
        let id = t.id.clone();
        let items = vec![
            item("tv-ask", "sparkle", "Ask the agent").on_click(cx.listener(move |t, _, _, cx| {
                close(t);
                t.ask(cx);
            })),
            item("tv-home", "home", "Home address").on_click(cx.listener(move |t, _, window, cx| {
                close(t);
                t.open_sheet(Sheet::Home, window, cx);
            })),
            item("tv-edit", "edit", "Edit trip").on_click(cx.listener(move |t, _, window, cx| {
                close(t);
                t.open_sheet(Sheet::Trip(Some(id.clone())), window, cx);
            })),
            item("tv-copy", "copy", "Copy summary").on_click(cx.listener(move |t, _, _, cx| {
                close(t);
                t.copy_summary(cx);
            })),
            item("tv-delete", "trash", "Delete trip").on_click(cx.listener(move |t, _, _, cx| {
                close(t);
                t.confirm = true;
                cx.notify();
            })),
        ];
        let more = div()
            .relative()
            .child(
                kit::icon_button("tv-more", "ellipsis", &c)
                    .tip("More")
                    .on_click(cx.listener(|t, _, _, cx| {
                        t.menu = !t.menu;
                        cx.notify();
                    })),
            )
            .when(self.menu, |d| {
                let close = cx.listener(|t, _: &MouseDownEvent, _, cx| {
                    t.menu = false;
                    cx.notify();
                });
                d.child(page::menu(items, close, &c))
            });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .child(
                div().flex().child(
                    kit::action("tv-back", back_label, "arrow-left", &c)
                        .ml(px(-8.))
                        .on_click(cx.listener(|t, _, window, cx| t.back(window, cx))),
                ),
            )
            .child(kit::title_bar(title, sub, &c).child(more))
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
                let settle = cx.listener(move |t, mine, window, cx| t.settle_sheet(i, *mine, window, cx));
                div()
                    .child(Input::new(&field.input))
                    .children(field.line(LINES[i], &row, settle, &c, cx))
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

    fn trip_card(&self, t: &Trip, receipts: &[Receipt], cx: &mut Context<Self>) -> Stateful<Div> {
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
            .child(kit::tile(trip_icon(t), tone).size(px(36.)).rounded(px(9.)))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .gap(px(2.))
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
            .child(kit::icon("chevron-right", px(14.), c.fg_muted))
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
            .gap(px(28.))
            .child(kit::group(kit::section("Upcoming", &c), upcoming))
            .when(!archived.is_empty(), |d| {
                let head = div()
                    .id("tv-archived")
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_6)
                    .min_h(px(24.))
                    .px(tokens::SPACE_4)
                    .cursor_pointer()
                    .text_size(tokens::TEXT_SMALL)
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_muted)
                    .hover(|d| d.text_color(c.fg_strong))
                    .child(kit::icon(
                        if open { "chevron-down" } else { "chevron-right" },
                        px(12.),
                        c.fg_muted,
                    ))
                    .child("Archived")
                    .on_click(cx.listener(|t, _, _, cx| {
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
        let now = crate::hub::time::local(crate::hub::now_ms())
            .strftime("%Y-%m-%d %H:%M")
            .to_string();
        let next = (rules::trip_state(&trip.from, &trip.to, &day) == "now")
            .then(|| rules::next_item(&trip.plan, &now))
            .flatten()
            .map(|i| i.id);
        let days = rules::group_plan(&trip.plan).into_iter().map(|(d, items)| {
            let last = items.len().saturating_sub(1);
            let lines = items.into_iter().enumerate().map(|(n, i)| {
                let picked = next.as_deref() == Some(i.id.as_str());
                let meta = rules::item_meta(&i);
                let tone = if picked { c.accent } else { c.fg_muted };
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
                            .pt(px(6.))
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
                            .w(px(28.))
                            .child(kit::tile(kind_icon(&i.kind), tone))
                            .when(n < last, |d| {
                                d.child(
                                    div()
                                        .absolute()
                                        .top(px(32.))
                                        .bottom(px(-4.))
                                        .left(px(13.5))
                                        .w(px(1.))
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
                            .min_h(px(36.))
                            .pb(tokens::SPACE_8)
                            .child(div().pt(px(4.)).text_color(c.fg_strong).child(i.title.clone()))
                            .when(!meta.is_empty(), |d| {
                                d.child(div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(meta))
                            }),
                    )
            });
            kit::group(
                kit::section(rules::day_label(&d, &day), &c),
                kit::card(&c).py(tokens::SPACE_4).children(lines),
            )
        });
        div().flex().flex_col().gap(tokens::SPACE_16).children(days)
    }

    fn overview_el(&self, trip: &Trip, receipts: &[Receipt], cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let open_checks = trip.checklist.iter().filter(|x| !x.done).count();
        let totals = rules::totals_text(receipts);
        let rows = [
            (
                "Checklist",
                "checklist",
                c.accent,
                if open_checks > 0 {
                    format!("{open_checks} open")
                } else {
                    String::new()
                },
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
                c.agent,
                if Unsaved::has(&notes_key(&trip.id), cx) {
                    "Not saved yet".into()
                } else {
                    trip.notes.lines().next().unwrap_or("").to_string()
                },
            ),
        ]
        .into_iter()
        .map(|(sub, icon, tone, value)| {
            kit::stop(kit::row(SharedString::from(format!("tv-sub-{sub}")), &c), &c, cx)
                .child(kit::tile(icon, tone))
                .child(div().flex_1().text_color(c.fg_strong).child(sub))
                .child(kit::meta(value, c.fg_muted))
                .child(kit::icon("chevron-right", px(14.), c.fg_muted))
                .on_click(cx.listener(move |t, _, window, cx| t.open_sub(sub, window, cx)))
                .into_any_element()
        })
        .collect();
        div()
            .flex()
            .flex_col()
            .gap(px(28.))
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
        let confirm = self.confirm.then(|| {
            kit::card(&c)
                .flex_row()
                .items_center()
                .gap(tokens::SPACE_8)
                .px(kit::ROW_PAD)
                .py(tokens::SPACE_12)
                .child(div().flex_1().text_color(c.err).child(format!(
                    "Delete {}? Its receipts and their files are deleted too.",
                    trip.name
                )))
                .child(
                    kit::button("tv-delete-no", "Cancel", &c).on_click(cx.listener(|t, _, _, cx| {
                        t.confirm = false;
                        cx.notify();
                    })),
                )
                .child(
                    Button::new("tv-delete-yes")
                        .label("Delete")
                        .danger()
                        .small()
                        .on_click(cx.listener(|t, _, _, cx| t.delete(cx))),
                )
        });
        let body = match self.sub {
            Some("Checklist") => self.checklist_el(trip, cx),
            Some("Receipts") => self.receipts_el(&receipts, cx),
            Some(_) => kit::card(&c)
                .p(tokens::SPACE_12)
                .child(Textarea::new(&self.notes.input))
                .children(self.notes.line(
                    "tv-notes-line",
                    &trip.notes,
                    cx.listener(|t, mine, window, cx| t.settle_notes(*mine, window, cx)),
                    &c,
                    cx,
                )),
            None => self.overview_el(trip, &receipts, cx),
        };
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .children(confirm)
            .child(body)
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
            let close = kit::icon_button("tv-note-close", "close", &c).on_click(cx.listener(|t, _, _, cx| {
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
    }
}
