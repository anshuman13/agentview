// The Travel page: the header with its actions, a sheet, the trip list or the open trip with its itinerary,
// checklist, receipts and notes.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Input, Textarea};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::data::{Receipt, Trip};
use super::rules;
use super::{CONTEXT, FOLD, Sheet, Travel, today};
use crate::finance::page;
use crate::finance::view::{error_line, group, note};
use crate::hub::wiki::index::{plural, small};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, tokens};

// A list row: the icon, the label with muted meta beside it, and a trailing text.
fn row(
    id: impl Into<ElementId>,
    icon: Option<&str>,
    label: String,
    meta: String,
    trailing: Option<(String, Hsla)>,
    c: &Colors,
) -> Stateful<Div> {
    page::list_row(
        id,
        icon,
        label,
        (!meta.is_empty()).then(|| meta.into_any_element()),
        trailing
            .map(|(t, color)| div().text_color(color).child(t).into_any_element())
            .into_iter()
            .collect(),
        c,
    )
    .cursor_pointer()
}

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
        _ => c.fg_muted,
    }
}

impl Travel {
    fn header_el(&self, trip: Option<&Trip>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let title = match (trip, self.sub) {
            (Some(_), Some(sub)) => sub.to_string(),
            (Some(t), None) => t.name.clone(),
            _ => "Travel".into(),
        };
        let back = page::icon_button("tv-back", "arrow-left", &c)
            .on_click(cx.listener(|t, _, window, cx| t.back(window, cx)))
            .into_any_element();
        let toggle = cx.listener(
            |t: &mut Travel, _: &ClickEvent, _: &mut Window, cx: &mut Context<Travel>| {
                t.menu = !t.menu;
                cx.notify();
            },
        );
        let item = |id: &'static str, icon: &str, label: &str| page::menu_item(id, icon, label.to_string(), &c);
        let actions: Vec<AnyElement> = match trip {
            None if self.data.is_some() => {
                let items =
                    vec![
                        item("tv-find", "calendar", "Find in calendar").on_click(cx.listener(|t, _, _, cx| {
                            t.menu = false;
                            t.find(cx);
                        })),
                    ];
                vec![
                    div()
                        .relative()
                        .child(
                            page::button(
                                "tv-add-from",
                                if self.finding {
                                    "Reading calendar…"
                                } else {
                                    "Add from"
                                },
                                None,
                                false,
                                &c,
                            )
                            .child(page::icon("chevron-down", px(14.), c.fg))
                            .on_click(toggle),
                        )
                        .when(self.menu, |d| d.child(page::menu(items, &c)))
                        .into_any_element(),
                    page::button("tv-new", "New trip", Some("add"), true, &c)
                        .on_click(cx.listener(|t, _, window, cx| t.open_sheet(Sheet::Trip(None), window, cx)))
                        .into_any_element(),
                ]
            }
            None => vec![],
            Some(t) => {
                let id = t.id.clone();
                let close = |t: &mut Travel| t.menu = false;
                let items = vec![
                    item("tv-ask", "sparkle", "Ask Claude").on_click(cx.listener(move |t, _, _, cx| {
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
                vec![
                    div()
                        .relative()
                        .child(page::icon_button("tv-more", "kebab-horizontal", &c).on_click(toggle))
                        .when(self.menu, |d| d.child(page::menu(items, &c)))
                        .into_any_element(),
                ]
            }
        };
        match trip {
            // An open trip keeps the Travel header; its own head, with Back and the menu, leads the body.
            Some(_) => div()
                .flex()
                .flex_col()
                .child(page::header(None, "Travel", vec![], &c))
                .child(page::header(Some(back), title, actions, &c).mt(tokens::SPACE_4)),
            None => page::header(None, title, actions, &c),
        }
    }

    fn sheet_el(&self, sheet: &Sheet, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let (title, fields) = match sheet {
            Sheet::Home => ("Home address", vec![Input::new(&self.home)]),
            Sheet::Trip(id) => (
                if id.is_some() { "Edit trip" } else { "New trip" },
                vec![Input::new(&self.name), Input::new(&self.from), Input::new(&self.to)],
            ),
        };
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .mx(tokens::SPACE_8)
            .mb(tokens::SPACE_12)
            .p(tokens::SPACE_12)
            .rounded(tokens::R_DIALOG)
            .border_1()
            .border_color(c.border)
            .bg(c.surf_panel)
            .child(div().text_color(c.fg_strong).child(title))
            .children(fields)
            .child(
                div()
                    .flex()
                    .justify_end()
                    .gap(tokens::SPACE_4)
                    .child(small("tv-sheet-cancel", "Cancel").on_click(cx.listener(|t, _, _, cx| {
                        t.sheet = None;
                        cx.notify();
                    })))
                    .child(
                        Button::new("tv-sheet-save")
                            .label("Save")
                            .primary()
                            .xsmall()
                            .on_click(cx.listener(|t, _, _, cx| t.save_sheet(cx))),
                    ),
            )
    }

    fn list_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let Some(d) = &self.data else {
            return match &self.error {
                Some(e) => div()
                    .child(error_line(format!("Could not load trips: {e}"), &c))
                    .child(small("tv-retry", "Retry").on_click(cx.listener(|t, _, _, cx| t.load(cx)))),
                None => note("Loading…", &c),
            };
        };
        let day = today();
        let (active, archived) = rules::split_trips(&d.trips, &day);
        let trip_row = |t: &Trip, cx: &mut Context<Self>| {
            let receipts: Vec<Receipt> = d.receipts.iter().filter(|r| r.trip_id == t.id).cloned().collect();
            let f = rules::trip_facts(&t.from, &t.to, &receipts, &day);
            let id = t.id.clone();
            row(
                SharedString::from(format!("tv-trip-{}", t.id)),
                Some("briefcase"),
                t.name.clone(),
                rules::trip_meta(t, &f),
                (!f.state_text.is_empty()).then(|| (f.state_text.clone(), state_color(f.state, &c))),
                &c,
            )
            .on_click(cx.listener(move |t, _, window, cx| t.open_trip(id.clone(), window, cx)))
        };
        let shown = if self.all { active.len() } else { active.len().min(FOLD) };
        let rows: Vec<_> = active[..shown].iter().map(|t| trip_row(t, cx)).collect();
        let more = (shown < active.len()).then(|| {
            small("tv-all", format!("Show all {}", active.len())).on_click(cx.listener(|t, _, _, cx| {
                t.all = true;
                cx.notify();
            }))
        });
        let open = self.archived_open;
        let archived_rows: Vec<_> = if open {
            archived.iter().map(|t| trip_row(t, cx)).collect()
        } else {
            vec![]
        };
        let count = (!active.is_empty()).then(|| active.len().to_string());
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .child(
                page::section(page::section_head("tv-trips-head", "Trips", count, None, None, &c))
                    .when(active.is_empty(), |g| {
                        g.child(page::empty_line("No upcoming trips", &c))
                    })
                    .children(rows)
                    .children(more),
            )
            .when(!archived.is_empty(), |d| {
                d.child(
                    page::section(
                        page::section_head(
                            "tv-archived",
                            "Archived",
                            Some(archived.len().to_string()),
                            None,
                            Some(open),
                            &c,
                        )
                        .on_click(cx.listener(|t, _, _, cx| {
                            t.archived_open = !t.archived_open;
                            cx.notify();
                        })),
                    )
                    .children(archived_rows),
                )
            })
    }

    fn itinerary_el(&self, trip: &Trip, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let day = today();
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
                div()
                    .flex()
                    .gap(tokens::SPACE_8)
                    .min_h(tokens::H_NAV)
                    .mx(-page::INSET)
                    .px(page::INSET)
                    .py(tokens::SPACE_4)
                    .when(picked, |d| d.bg(c.list_selected))
                    .child(
                        div()
                            .w(px(48.))
                            .flex_none()
                            .pt(px(1.))
                            .text_right()
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.fg_muted)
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
                            .w(tokens::SPACE_16)
                            .child(page::icon(kind_icon(&i.kind), px(16.), c.fg_muted))
                            .when(n < last, |d| {
                                d.child(
                                    div()
                                        .absolute()
                                        .top(px(18.))
                                        .bottom(px(-6.))
                                        .left(px(7.5))
                                        .w(px(1.))
                                        .bg(c.border),
                                )
                            }),
                    )
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .flex_1()
                            .min_w_0()
                            .child(div().text_color(c.fg).child(i.title.clone()))
                            .when(!meta.is_empty(), |d| {
                                d.child(div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(meta))
                            }),
                    )
            });
            div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_4)
                .child(page::section_head(
                    SharedString::from(format!("tv-day-{d}")),
                    &rules::day_label(&d, &day),
                    None,
                    None,
                    None,
                    &c,
                ))
                .child(div().flex().flex_col().children(lines))
        });
        let count = (!trip.plan.is_empty()).then(|| trip.plan.len().to_string());
        page::section(page::section_head("tv-plan-head", "Itinerary", count, None, None, &c))
            .gap(tokens::SPACE_12)
            .when(trip.plan.is_empty(), |g| g.child(page::empty_line("No plan yet", &c)))
            .children(days)
    }

    fn overview_el(&self, trip: &Trip, receipts: &[Receipt], cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let day = today();
        let dates = rules::trip_dates(trip);
        let open_checks = trip.checklist.iter().filter(|x| !x.done).count();
        let totals = rules::totals_text(receipts);
        let pages = [
            (
                "Checklist",
                if open_checks > 0 {
                    open_checks.to_string()
                } else {
                    String::new()
                },
            ),
            (
                "Receipts",
                if totals.is_empty() && !receipts.is_empty() {
                    receipts.len().to_string()
                } else {
                    totals
                },
            ),
            ("Notes", trip.notes.lines().next().unwrap_or("").to_string()),
        ]
        .into_iter()
        .map(|(sub, value)| {
            page::nav_row(SharedString::from(format!("tv-sub-{sub}")), sub, false, &c)
                .mx(-page::INSET)
                .rounded_none()
                .child(page::meta(value, &c))
                .child(page::chevron(&c))
                .on_click(cx.listener(move |t, _, window, cx| t.open_sub(sub, window, cx)))
        })
        .collect::<Vec<_>>();
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .when(!dates.is_empty(), |d| {
                let state = rules::trip_state(&trip.from, &trip.to, &day);
                d.child(
                    div()
                        .flex()
                        .gap(tokens::SPACE_4)
                        .px(tokens::SPACE_8)
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child(format!("{dates} ·"))
                        .child(
                            div()
                                .text_color(state_color(state, &c))
                                .child(rules::trip_state_text(&trip.from, &trip.to, &day)),
                        ),
                )
            })
            .child(self.itinerary_el(trip, cx))
            .child(div().flex().flex_col().children(pages))
    }

    fn checklist_el(&self, trip: &Trip, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        if trip.checklist.is_empty() {
            return page::empty_line("No checklist for this trip", &c);
        }
        let rows = trip.checklist.iter().map(|x| {
            let (trip_id, id) = (trip.id.clone(), x.id.clone());
            row(
                SharedString::from(format!("tv-check-{}", x.id)),
                Some(if x.done { "pass-filled" } else { "circle-large" }),
                x.text.clone(),
                String::new(),
                None,
                &c,
            )
            .when(x.done, |d| d.text_color(c.fg_muted))
            .on_click(cx.listener(move |t, _, _, cx| t.flip(trip_id.clone(), id.clone(), cx)))
        });
        group(rows)
    }

    fn receipts_el(&self, receipts: &[Receipt], cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        if receipts.is_empty() {
            return note(
                "No receipts yet. Add them on the phone or the web app; Claude fills in the amount.",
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
        let rows = sorted[..shown].iter().map(|r| {
            div().child(row(
                SharedString::from(format!("tv-receipt-{}", r.id)),
                Some(if r.mime == "application/pdf" {
                    "file-pdf"
                } else {
                    "file-media"
                }),
                if r.merchant.is_empty() {
                    r.name.clone()
                } else {
                    r.merchant.clone()
                },
                rules::receipt_meta(r),
                Some((rules::receipt_amount(r), c.fg)),
                &c,
            ))
        });
        let more = (shown < sorted.len()).then(|| {
            small("tv-receipts-all", format!("Show all {}", sorted.len())).on_click(cx.listener(|t, _, _, cx| {
                t.receipts_all = true;
                cx.notify();
            }))
        });
        let total = rules::totals_text(receipts);
        group(rows).children(more).child(note(
            format!("Total {}", if total.is_empty() { "none yet" } else { &total }),
            &c,
        ))
    }

    fn trip_el(&self, trip: &Trip, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let receipts = self.receipts_of(&trip.id);
        let confirm = self.confirm.then(|| {
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .px(tokens::SPACE_8)
                .pb(tokens::SPACE_8)
                .child(div().flex_1().text_color(c.err).child(format!(
                    "Delete {}? Its receipts and their files are deleted too.",
                    trip.name
                )))
                .child(small("tv-delete-no", "Cancel").on_click(cx.listener(|t, _, _, cx| {
                    t.confirm = false;
                    cx.notify();
                })))
                .child(
                    Button::new("tv-delete-yes")
                        .label("Delete")
                        .danger()
                        .xsmall()
                        .on_click(cx.listener(|t, _, _, cx| t.delete(cx))),
                )
        });
        let body = match self.sub {
            Some("Checklist") => self.checklist_el(trip, cx),
            Some("Receipts") => self.receipts_el(&receipts, cx),
            Some(_) => div().px(tokens::SPACE_8).child(Textarea::new(&self.notes)),
            None => self.overview_el(trip, &receipts, cx),
        };
        div().children(confirm).child(body)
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
        let note_el = self.note.clone().map(|n| {
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .child(note(n, &c))
                .child(small("tv-note-close", "×").on_click(cx.listener(|t, _, _, cx| {
                    t.note = None;
                    cx.notify();
                })))
        });
        let reading = self
            .data
            .as_ref()
            .map_or(0, |d| d.receipts.iter().filter(|r| r.read == "pending").count());
        div()
            .id("travel")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::back_key))
            .flex()
            .flex_col()
            .size_full()
            .child(header)
            .child(page::body(
                "travel-scroll",
                [
                    note_el.map(IntoElement::into_any_element),
                    (reading > 0)
                        .then(|| note(format!("Reading {}…", plural(reading, "receipt")), &c).into_any_element()),
                    sheet.map(IntoElement::into_any_element),
                    Some(body.into_any_element()),
                ]
                .into_iter()
                .flatten(),
            ))
    }
}
