// The Settings page's view: the groups on the left, the picked group's rows on the right.
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::Input;
use gpui_kit::component::{Disableable, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::prefs::{CODE_FONT_SIZES, Prefs, TAB_SIZES, THEMES};
use super::rules;
use super::{GROUPS, Settings};
use crate::finance::view::{group, note, section};
use crate::hub::home::Go;
use crate::hub::wiki::index::small;
use crate::ops::{frame, header, row, tag};
use crate::sidebar::Page;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, tokens};

type Pick = Box<dyn Fn(&mut Settings, &str, &mut Window, &mut Context<Settings>)>;

// A segmented choice: the current option filled, the others plain.
fn seg(id: &str, options: Vec<(String, String)>, current: &str, pick: Pick, cx: &mut Context<Settings>) -> AnyElement {
    let pick = std::rc::Rc::new(pick);
    div()
        .flex()
        .flex_none()
        .gap(tokens::SPACE_4)
        .children(options.into_iter().map(|(value, label)| {
            let b = Button::new(SharedString::from(format!("{id}-{value}")))
                .label(label)
                .xsmall();
            let pick = pick.clone();
            if value == current { b.primary() } else { b.ghost() }
                .on_click(cx.listener(move |s, _, window, cx| pick(s, &value, window, cx)))
        }))
        .into_any_element()
}

fn on_off(id: &str, on: bool, set: fn(&mut Prefs, bool), cx: &mut Context<Settings>) -> AnyElement {
    let options = vec![
        ("on".to_string(), "On".to_string()),
        ("off".to_string(), "Off".to_string()),
    ];
    seg(
        id,
        options,
        if on { "on" } else { "off" },
        Box::new(move |s, v, window, cx| {
            let on = v == "on";
            s.set_prefs(|p| set(p, on), window, cx);
        }),
        cx,
    )
}

fn setting(id: &str, label: &str, hint: &str, trailing: AnyElement, c: &Colors) -> AnyElement {
    row(
        SharedString::from(format!("st-{id}")),
        label.into(),
        hint.into(),
        vec![trailing],
        c,
    )
    .into_any_element()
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
        vec![setting("theme", "Theme", "System follows macOS", theme, &c)]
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
                on_off("st-spaces", p.insert_spaces, |p, on| p.insert_spaces = on, cx),
                &c,
            ),
            setting(
                "wrap",
                "Word wrap",
                "Wrap long lines when a file opens",
                on_off("st-wrap", p.word_wrap, |p, on| p.word_wrap = on, cx),
                &c,
            ),
        ]
    }

    fn models(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let Some(public) = self.public.clone() else {
            return vec![note("Loading…", &c).into_any_element()];
        };
        let mut out = vec![];
        let router_btn = small("st-router", if self.router_open { "Close" } else { "Configure" })
            .on_click(cx.listener(|s, _, window, cx| s.toggle_router(window, cx)))
            .into_any_element();
        out.push(setting("router", "OpenRouter", "", router_btn, &c));
        if self.router_open {
            out.push(self.router_form(cx));
        }
        if let Some(codex) = public.providers.iter().find(|p| p.id == "codex") {
            let hint = if codex.enabled {
                "Logged in".to_string()
            } else {
                codex.note.clone().unwrap_or_default()
            };
            out.push(setting("codex", "Codex", &hint, div().into_any_element(), &c));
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
                tag(current.label.clone(), c.fg)
            };
            out.push(setting("provider", "New chats", "", trailing, &c));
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
            div().flex_1().child(Input::new(&self.key).xsmall()).into_any_element(),
            small("st-key-save", "Save key")
                .on_click(cx.listener(|s, _, window, cx| s.save_key(false, window, cx)))
                .into_any_element(),
        ];
        if has_key {
            key_row.push(
                small("st-key-remove", "Remove key")
                    .on_click(cx.listener(|s, _, window, cx| s.save_key(true, window, cx)))
                    .into_any_element(),
            );
        }
        let fav_label = if ch.favorite { "Remove favorite" } else { "Add favorite" };
        let fav = (ch.valid && view.is_some() && !self.busy).then(|| {
            small("st-fav", fav_label).on_click(cx.listener(move |s, _, window, cx| {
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
        let refresh = small("st-refresh", if self.busy { "Loading…" } else { "Refresh catalog" })
            .on_click(cx.listener(|s, _, window, cx| s.router_load(None, true, window, cx)));
        let hits = view.map(|v| rules::suggestions(v, &id)).unwrap_or_default();
        let hit_rows = hits.into_iter().map(|x| {
            let fav = view.is_some_and(|v| v.favorites.contains(&x));
            let pick = x.clone();
            row(
                SharedString::from(format!("st-hit-{x}")),
                x,
                if fav { "Favorite".into() } else { String::new() },
                vec![],
                &c,
            )
            .cursor_pointer()
            .hover(|d| d.bg(c.list_hover))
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
                .child(note(text, &c))
                .child(div().px(tokens::SPACE_8).child(set))
        });
        let stale = view
            .is_some_and(|v| v.catalog.stale)
            .then(|| note("Catalog unavailable. Refresh before selecting a model.", &c));
        let current = view
            .and_then(|v| v.selection.as_ref())
            .map(|s| note(format!("Default · {} · {}", s.id, s.billing), &c));
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_6)
            .px(tokens::SPACE_8)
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
            return vec![note("Loading…", &c).into_any_element()];
        };
        let base = self.api.base().to_string();
        let mut out = vec![setting(
            "mac-in-use",
            &connect.hostname,
            &format!("In use · {base}"),
            tag(
                if connect.running > 0 {
                    format!("{} working", connect.running)
                } else {
                    String::new()
                },
                c.fg_muted,
            ),
            &c,
        )];
        for mac in rules::mac_rows(&base, &connect.macs) {
            let meta = if mac.running > 0 {
                format!("{} working · {}", mac.running, mac.url)
            } else {
                mac.url.clone()
            };
            let pick = mac.clone();
            out.push(
                row(
                    SharedString::from(format!("st-mac-{}", mac.url)),
                    mac.name.clone(),
                    meta,
                    vec![tag("Use", c.accent)],
                    &c,
                )
                .cursor_pointer()
                .hover(|d| d.bg(c.list_hover))
                .on_click(cx.listener(move |s, _, window, cx| s.use_mac(&pick, window, cx)))
                .into_any_element(),
            );
        }
        if let Some(problem) = connect.netbird {
            out.push(note(problem, &c).into_any_element());
        }
        out.push(note("Switching opens the app again on that Mac.", &c).into_any_element());
        out
    }

    fn about(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let version = env!("CARGO_PKG_VERSION");
        vec![
            setting("version", "App version", version, div().into_any_element(), &c),
            setting(
                "mac-name",
                "Mac name",
                "Shown instead of the hostname",
                div()
                    .w(px(200.))
                    .child(Input::new(&self.mac_label).xsmall())
                    .into_any_element(),
                &c,
            ),
        ]
    }

    fn tools(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let open = small("st-mcp", "Open")
            .on_click(cx.listener(|_, _, _, cx| cx.emit(Go(Page::Mcp))))
            .into_any_element();
        vec![setting("mcp", "MCP servers", "", open, &c)]
    }
}

impl Render for Settings {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let list = div()
            .flex()
            .flex_col()
            .flex_none()
            .w(px(160.))
            .children(GROUPS.iter().map(|&g| {
                row(
                    SharedString::from(format!("st-group-{g}")),
                    g.into(),
                    String::new(),
                    vec![],
                    &c,
                )
                .cursor_pointer()
                .when(g == self.group, |d| d.bg(c.list_selected))
                .hover(|d| d.bg(c.list_hover))
                .on_click(cx.listener(move |s, _, window, cx| s.open(g, window, cx)))
            }));
        let rows = match self.group {
            "Appearance" => self.appearance(cx),
            "Editor" => self.editor(cx),
            "Models" => self.models(cx),
            "Macs" => self.macs(cx),
            "Tools" => self.tools(cx),
            _ => self.about(cx),
        };
        let pane = div()
            .flex_1()
            .min_w_0()
            .child(group([section(self.group, None, &c)]).children(rows));
        let body = div().flex().gap(tokens::SPACE_12).child(list).child(pane);
        div()
            .id("settings-page")
            .track_focus(&self.focus)
            .size_full()
            .child(frame(
                "settings-scroll",
                header(None, "Settings", vec![], &c),
                self.note.clone(),
                body,
                &c,
            ))
    }
}
