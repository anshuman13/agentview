// The Settings page's view, in the manner of macOS System Settings: the groups as a card of rows with icon tiles on
// the left, which stays, and the picked group's rows as grouped inset cards on the right. In a narrow window the groups
// are a menu beside the search.
use std::rc::Rc;

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::Input;
use gpui_kit::component::{Disableable, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::prefs::{CODE_FONT_SIZES, Prefs, TAB_SIZES, THEMES};
use super::rules;
use super::{CONTEXT, GROUPS, Settings};
use crate::hub::home::Go;
use crate::page_picture;
use crate::sidebar::Page;
use crate::theme::menu::{self, Entry};
use crate::theme::tokens::{Colors, LOOKS};
use crate::theme::{MEKK, Theme, keys, kit, tokens};

// Room for the list of groups and the settings beside it.
const BOTH_MIN: Pixels = px(900.);

type Pick = Box<dyn Fn(&mut Settings, &str, &mut Window, &mut Context<Settings>)>;

// A segmented choice as web's SegmentedControl.
fn seg(id: &str, options: Vec<(String, String)>, current: &str, pick: Pick, cx: &mut Context<Settings>) -> AnyElement {
    let c = Theme::of(cx).c;
    let pick = Rc::new(pick);
    let items: Vec<_> = options
        .into_iter()
        .map(|(value, label)| {
            let pick = pick.clone();
            kit::seg_item(SharedString::from(format!("{id}-{value}")), label, value == current, &c)
                .on_click(cx.listener(move |s, _, window, cx| pick(s, &value, window, cx)))
        })
        .collect();
    kit::segmented(items, &c).into_any_element()
}

fn on_off(
    id: &str,
    label: &'static str,
    on: bool,
    set: fn(&mut Prefs, bool),
    cx: &mut Context<Settings>,
) -> AnyElement {
    let c = Theme::of(cx).c;
    kit::toggle(SharedString::from(id.to_string()), label, on, &c)
        .on_click(cx.listener(move |s, _, window, cx| s.set_prefs(|p| set(p, !on), window, cx)))
        .into_any_element()
}

// A row of a settings card: the label over its muted hint, the control at the end.
fn setting(id: &str, label: &str, hint: &str, trailing: AnyElement, c: &Colors) -> AnyElement {
    div()
        .id(SharedString::from(format!("st-{id}")))
        .flex()
        .flex_wrap()
        .items_center()
        .gap(tokens::SPACE_12)
        .min_h(kit::ROW_MIN)
        .px(kit::ROW_PAD)
        .py(tokens::SPACE_6)
        .child(
            div()
                .flex()
                .flex_1()
                .min_w(px(140.))
                .child(kit::lines(label.to_string(), Some(hint.to_string()), c)),
        )
        .child(trailing)
        .into_any_element()
}

// A muted line under a card.
fn footnote(text: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .px(kit::ROW_PAD)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(text.into())
}

fn group_icon(group: &str) -> &'static str {
    match group {
        "Appearance" => "color-mode",
        "Editor" => "code",
        "Models" => "sparkle",
        "Macs" => "vm",
        "Tools" => "plug",
        _ => "info",
    }
}

impl Settings {
    fn appearance(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let p = Prefs::of(cx).clone();
        let themes = THEMES.iter().map(|(v, l)| (v.to_string(), l.to_string())).collect();
        let theme = seg(
            "st-theme",
            themes,
            &p.theme,
            Box::new(|s, v, window, cx| {
                let v = v.to_string();
                s.set_prefs(|p| p.theme = v, window, cx);
            }),
            cx,
        );
        let looks = std::iter::once((MEKK, "Mekk")).chain(LOOKS.iter().map(|l| (l.id, l.label)));
        let look = seg(
            "st-look",
            looks.map(|(v, l)| (v.to_string(), l.to_string())).collect(),
            &p.look,
            Box::new(|s, v, window, cx| {
                let v = v.to_string();
                s.set_prefs(|p| p.look = v, window, cx);
            }),
            cx,
        );
        vec![
            setting("theme", "Theme", "System follows macOS", theme, &c),
            setting("look", "Colours", "", look, &c),
        ]
    }

    fn editor(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let p = Prefs::of(cx).clone();
        let sizes = CODE_FONT_SIZES.iter().map(|n| (n.to_string(), n.to_string())).collect();
        let size = seg(
            "st-size",
            sizes,
            &p.code_font_size.to_string(),
            Box::new(|s, v, window, cx| {
                let n = v.parse().unwrap_or(13);
                s.set_prefs(|p| p.code_font_size = n, window, cx);
            }),
            cx,
        );
        let tabs = TAB_SIZES.iter().map(|n| (n.to_string(), n.to_string())).collect();
        let tab = seg(
            "st-tab",
            tabs,
            &p.tab_size.to_string(),
            Box::new(|s, v, window, cx| {
                let n = v.parse().unwrap_or(2);
                s.set_prefs(|p| p.tab_size = n, window, cx);
            }),
            cx,
        );
        vec![
            setting("size", "Code font size", "13 is the default", size, &c),
            setting("tab", "Tab size", "For files opened from now on", tab, &c),
            setting(
                "spaces",
                "Insert spaces",
                "Tab inserts spaces",
                on_off(
                    "st-spaces",
                    "Insert spaces",
                    p.insert_spaces,
                    |p, on| p.insert_spaces = on,
                    cx,
                ),
                &c,
            ),
            setting(
                "wrap",
                "Word wrap",
                "Wrap lines at 80 characters in files and diffs",
                on_off("st-wrap", "Word wrap", p.word_wrap, |p, on| p.word_wrap = on, cx),
                &c,
            ),
        ]
    }

    fn models(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let Some(public) = self.public.clone() else {
            return vec![];
        };
        let mut out = vec![];
        let router_btn = kit::button("st-router", if self.router_open { "Close" } else { "Configure" }, &c)
            .on_click(cx.listener(|s, _, window, cx| s.toggle_router(window, cx)))
            .into_any_element();
        out.push(setting(
            "router",
            "OpenRouter",
            "Models through OpenRouter",
            router_btn,
            &c,
        ));
        if self.router_open {
            out.push(self.router_form(cx));
        }
        if let Some(codex) = public.providers.iter().find(|p| p.id == "codex") {
            let steps = self.setup.update(cx, |s, cx| s.steps("codex", &c, cx));
            let (hint, end) = if codex.enabled {
                ("Signed in", div().into_any_element())
            } else if steps.is_some() {
                ("Not signed in", div().into_any_element())
            } else {
                let sign_in = kit::button("st-codex", "Sign in", &c).on_click(cx.listener(|s, _, window, cx| {
                    s.setup.update(cx, |s, cx| s.sign_in("codex", window, cx));
                }));
                ("Not signed in", sign_in.into_any_element())
            };
            let steps = steps.filter(|_| !codex.enabled);
            out.push(setting("codex", "Codex", hint, end, &c));
            out.extend(steps.map(|s| div().px(kit::ROW_PAD).py(tokens::SPACE_12).child(s).into_any_element()));
        }
        let enabled: Vec<_> = public.providers.iter().filter(|p| p.enabled).collect();
        if let Some(current) = rules::current_provider(&public.providers, public.default_provider.as_deref()) {
            let trailing = if enabled.len() > 1 {
                let options = enabled.iter().map(|p| (p.id.clone(), p.label.clone())).collect();
                seg(
                    "st-provider",
                    options,
                    &current.id,
                    Box::new(|s, v, window, cx| s.pick_provider(v.to_string(), window, cx)),
                    cx,
                )
            } else {
                kit::meta(current.label.clone(), c.fg_muted).into_any_element()
            };
            out.push(setting(
                "provider",
                "New chats",
                "The provider a new chat starts with",
                trailing,
                &c,
            ));
        }
        out
    }

    fn router_form(&self, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let view = self.router.as_ref();
        let id = self.model_id(cx);
        let ch = rules::choice(view, &id, self.busy);
        let has_key = view.is_some_and(|v| v.has_key);
        let mut key_row = vec![
            div()
                .relative()
                .flex_1()
                .child(Input::new(&self.key).xsmall())
                .children(page_picture::cover(&c))
                .into_any_element(),
        ];
        if !self.key.read(cx).value().trim().is_empty() {
            key_row.push(
                kit::button("st-key-save", "Save key", &c)
                    .on_click(cx.listener(|s, _, window, cx| s.save_key(false, window, cx)))
                    .into_any_element(),
            );
        }
        if has_key {
            key_row.push(
                kit::button("st-key-remove", "Remove key", &c)
                    .on_click(cx.listener(|s, _, window, cx| s.save_key(true, window, cx)))
                    .into_any_element(),
            );
        }
        let fav_label = if ch.favorite { "Remove favorite" } else { "Add favorite" };
        let fav = (ch.valid && view.is_some() && !self.busy).then(|| {
            kit::button("st-fav", fav_label, &c).on_click(cx.listener(move |s, _, window, cx| {
                let id = s.model_id(cx);
                let Some(v) = s.router.as_ref() else { return };
                let mut favs = v.favorites.clone();
                if favs.contains(&id) {
                    favs.retain(|f| f != &id);
                } else {
                    favs.push(id);
                }
                s.router_load(Some(serde_json::json!({ "favorites": favs })), false, window, cx);
            }))
        });
        let refresh = kit::button("st-refresh", if self.busy { "Loading…" } else { "Refresh catalog" }, &c)
            .on_click(cx.listener(|s, _, window, cx| s.router_load(None, true, window, cx)));
        let hits = view.map(|v| rules::suggestions(v, &id)).unwrap_or_default();
        let hit_rows = hits.into_iter().map(|x| {
            let fav = view.is_some_and(|v| v.favorites.contains(&x));
            let pick = x.clone();
            div()
                .id(SharedString::from(format!("st-hit-{x}")))
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .h(px(28.))
                .px(tokens::SPACE_8)
                .rounded(tokens::R_ROW)
                .cursor_pointer()
                .hover(|d| d.bg(c.card_hover))
                .child(div().flex_1().min_w_0().text_color(c.fg).child(x))
                .when(fav, |d| d.child(kit::pill("Favorite", c.accent)))
                .on_click(cx.listener(move |s, _, window, cx| {
                    let v = pick.clone();
                    s.model.update(cx, |i, cx| i.set_value(v, window, cx));
                }))
        });
        let detail = ch.valid.then(|| {
            let m = ch.model;
            let text = format!(
                "{id} · {}",
                rules::router_detail(
                    m.map_or("unknown", |m| m.billing.as_str()),
                    m.is_some_and(|m| m.tools),
                    m.and_then(|m| m.context)
                )
            );
            let billing = ch.billing;
            let set = Button::new("st-set-default")
                .label(rules::accept_label(billing))
                .xsmall()
                .primary()
                .disabled(ch.blocked)
                .on_click(cx.listener(move |s, _, window, cx| {
                    let id = s.model_id(cx);
                    let sel = serde_json::json!({ "selection": { "id": id, "billing": billing } });
                    s.router_load(Some(sel), false, window, cx);
                }));
            div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_4)
                .child(kit::note_line(text, &c))
                .child(div().flex().px(tokens::SPACE_8).child(set))
        });
        let stale = view
            .is_some_and(|v| v.catalog.stale)
            .then(|| kit::note_line("Catalog unavailable. Refresh before selecting a model.", &c));
        let current = view
            .and_then(|v| v.selection.as_ref())
            .map(|s| kit::note_line(format!("Default · {} · {}", s.id, s.billing), &c));
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_6)
            .px(kit::ROW_PAD)
            .pt(tokens::SPACE_4)
            .pb(tokens::SPACE_12)
            .child(div().flex().items_center().gap(tokens::SPACE_4).children(key_row))
            .child(Input::new(&self.model).xsmall())
            .child(div().flex().gap(tokens::SPACE_4).child(refresh).children(fav))
            .children(stale)
            .children(hit_rows)
            .children(detail)
            .children(current)
            .into_any_element()
    }

    fn macs(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let Some(connect) = self.connect.clone() else {
            return vec![];
        };
        let base = self.api.base().to_string();
        let mut out = vec![setting(
            "mac-in-use",
            &connect.hostname,
            &format!("In use · {base}"),
            if connect.running > 0 {
                kit::pill(format!("{} working", connect.running), c.ok).into_any_element()
            } else {
                kit::pill("In use", c.fg_muted).into_any_element()
            },
            &c,
        )];
        for mac in rules::mac_rows(&base, &connect.macs) {
            let meta = if mac.running > 0 {
                format!("{} working · {}", mac.running, mac.url)
            } else {
                mac.url.clone()
            };
            let pick = mac.clone();
            let use_it = kit::button(SharedString::from(format!("st-mac-{}", mac.url)), "Use", &c)
                .on_click(cx.listener(move |s, _, window, cx| s.use_mac(&pick, window, cx)))
                .into_any_element();
            out.push(setting(&format!("mac-row-{}", mac.url), &mac.name, &meta, use_it, &c));
        }
        out
    }

    fn macs_notes(&self, c: &Colors) -> Vec<Div> {
        let problem = self.connect.as_ref().and_then(|x| x.netbird.clone());
        problem.into_iter().map(|t| footnote(t, c)).collect()
    }

    fn about(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let version = option_env!("AGENTVIEW_VERSION").unwrap_or("Development build");
        let saved = self.saved_label().unwrap_or_default();
        let pick = cx.listener(|s, pick, window, cx| s.settle_label(*pick, window, cx));
        let line = self
            .mac_label
            .line("mac-name-line", &saved, crate::held::ELSEWHERE, pick, &c, cx);
        let mut rows = vec![
            setting("version", "App version", version, div().into_any_element(), &c),
            setting(
                "mac-name",
                "Mac name",
                "Shown instead of the hostname",
                div()
                    .w(px(200.))
                    .child(Input::new(&self.mac_label.input).xsmall())
                    .into_any_element(),
                &c,
            ),
        ];
        rows.extend(line.map(IntoElement::into_any_element));
        rows
    }

    fn tools(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        [
            ("mcp", "MCP servers", "Tools the agents can call", Page::Mcp),
            (
                "design",
                "Design system",
                "Guidelines, colours and components",
                Page::Design,
            ),
        ]
        .map(|(id, label, meta, page)| {
            let open = kit::button(SharedString::from(format!("st-{id}")), "Open", &c)
                .on_click(cx.listener(move |_, _, _, cx| cx.emit(Go(page))))
                .into_any_element();
            setting(id, label, meta, open, &c)
        })
        .into()
    }

    // The groups as a card, beside the open one's settings.
    fn groups_el(&self, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let searches = !self.query(cx).is_empty();
        let rows: Vec<_> = GROUPS
            .iter()
            .map(|&g| {
                let on = g == self.group;
                let row = div()
                    .id(SharedString::from(format!("st-group-{g}")))
                    .flex()
                    .flex_none()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .h(px(36.))
                    .px(tokens::SPACE_6)
                    .rounded(tokens::R_ROW)
                    .cursor_pointer()
                    .when(on, |d| d.bg(c.list_focus_selected))
                    .when(!on, |d| d.hover(|d| d.bg(c.card_hover)))
                    .child(kit::tile(group_icon(g), c.fg_muted).size(px(24.)).rounded(px(6.)))
                    .child(
                        div()
                            .flex_1()
                            .text_color(c.fg_strong)
                            .when(on, |d| d.font_weight(FontWeight::MEDIUM))
                            .child(g),
                    )
                    .on_click(cx.listener(move |s, _, window, cx| s.open(g, window, cx)));
                // While a search shows, the arrows go over what it found.
                if searches { row.into() } else { kit::stop(row, &c, cx) }
            })
            .collect();
        kit::card(&c)
            .id("settings-groups")
            .flex_none()
            .w(px(200.))
            .max_h_full()
            .overflow_y_scroll()
            .track_scroll(&self.list_scroll)
            .p(tokens::SPACE_4)
            .gap(px(2.))
            .children(rows)
    }

    // The same groups as a menu, where the list has no room.
    fn groups_menu(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let entries = GROUPS.map(|g| {
            let me = cx.entity().downgrade();
            Entry::toggle(g, g == self.group, move |window, cx| {
                let _ = me.update(cx, |s, cx| s.open(g, window, cx));
            })
        });
        div()
            .flex_none()
            .child(menu::select("st-groups", self.group, Rc::new(entries.into()), &c))
    }

    // What the search found; a click opens the setting's group.
    fn found_el(&self, query: &str, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let rows: Vec<_> = rules::found(query)
            .into_iter()
            .map(|(group, name)| {
                kit::stop(kit::row(format!("st-found-{name}"), &c), &c, cx)
                    .child(kit::lines(name, Some(group.to_string()), &c))
                    .child(kit::icon("chevron-right", px(14.), c.fg_muted))
                    .on_click(cx.listener(move |s, _, window, cx| s.open(group, window, cx)))
                    .into_any_element()
            })
            .collect();
        if rows.is_empty() {
            return kit::empty("No settings match", &c);
        }
        kit::list(rows, kit::ROW_PAD, &c)
    }

    // The open group's settings.
    fn group_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let rows = match self.group {
            "Appearance" => self.appearance(cx),
            "Editor" => self.editor(cx),
            "Models" => self.models(cx),
            "Macs" => self.macs(cx),
            "Tools" => self.tools(cx),
            _ => self.about(cx),
        };
        let waits = match self.group {
            "Models" => self.public.is_none(),
            "Macs" => self.connect.is_none(),
            _ => false,
        } && self.unread().is_none();
        let notes = if self.group == "Macs" {
            self.macs_notes(&c)
        } else {
            vec![]
        };
        let unread = self.unread().cloned().map(|e| {
            let retry =
                kit::button("st-retry", "Retry", &c).on_click(cx.listener(|s, _, window, cx| s.load(window, cx)));
            kit::failed(format!("Could not load these settings: {e}"), Some(retry), &c)
        });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .children(unread)
            .when(self.group == "Models", |d| d.child(self.accounts_card(cx)))
            .when(waits, |d| d.child(kit::loading("st-loading", 3)))
            .when(!rows.is_empty(), |d| d.child(kit::list(rows, kit::ROW_PAD, &c)))
            .children(notes)
    }
}

impl Render for Settings {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let narrow = self.room < BOTH_MIN;
        let query = self.query(cx);
        let searches = !query.is_empty();
        let head = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .child(kit::title_bar("Settings", None, &c))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .children(narrow.then(|| self.groups_menu(cx)))
                    .child(kit::search(&self.find, &c)),
            );
        let content = if searches {
            self.found_el(&query, cx)
        } else {
            self.group_el(cx)
        };
        let list = (!narrow).then(|| self.groups_el(cx));
        // The menu and the search say what shows by themselves.
        let title = (!narrow && !searches).then(|| {
            div()
                .flex_none()
                .pb(tokens::SPACE_12)
                .text_size(tokens::TEXT_TITLE)
                .font_weight(FontWeight::MEDIUM)
                .text_color(c.fg_strong)
                .child(self.group)
        });
        let part = if searches { "search" } else { self.group };
        let scroll = self.scroll.show(part, true);
        let pane = div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w_0()
            .h_full()
            .children(title)
            .child(
                div()
                    .id(part)
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .restrict_scroll_to_axis()
                    .track_scroll(scroll)
                    .child(div().pb(px(48.)).child(content)),
            );
        let body = div()
            .flex()
            .items_start()
            .gap(tokens::SPACE_24)
            .size_full()
            .max_w(kit::COLUMN_W)
            .mx_auto()
            .px(px(32.))
            .children(list)
            .child(pane);
        let tone = if self.note_ok { c.fg_strong } else { c.err };
        let note = self.note.clone().map(|n| {
            let close = kit::icon_button("st-note-close", "Close", "close", &c).on_click(cx.listener(|s, _, _, cx| {
                s.note = None;
                cx.notify();
            }));
            kit::note(n, tone, vec![close], &c)
        });
        // The arrow keys go over what was found, else over the groups.
        let keyed = if searches { scroll } else { &self.list_scroll };
        keys::over(div().id("settings-page"), CONTEXT, Some(keyed))
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::back))
            .size_full()
            .child(kit::noted(kit::held(head, body), note))
    }
}
