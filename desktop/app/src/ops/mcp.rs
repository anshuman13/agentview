// The MCP servers page: the chat's live servers over the probed config, other accounts' claude.ai connectors and
// the provider's apps, with search, the Show and Source filters, and a server's detail with its actions and tools.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::component::menu::{DropdownMenu, PopupMenuItem};
use gpui_kit::component::{Icon, Selectable};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use super::data::{ConnectorGroup, McpRow};
use super::mcp_rules::{self as rules, Filter, Help, Labels, SHOWS};
use super::{CARD_ROW_H, card_row, chat_id, session_field, tag};
use crate::hub::wiki::index::small;
use crate::net::Api;
use crate::page_picture;
use crate::page_text::PageText;
use crate::protocol::ClientMessage;
use crate::shell::history::{Spot, Top};
use crate::store::{Changed, Store};
use crate::theme::in_view::{card_rows, list_in_view};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, icons, keys, kit, tokens};

const SERVER_ROW_H: Pixels = px(54.);
// Where a server's name starts in its row.
const ROW_INSET: Pixels = px(50.);

actions!(mcp, [Back]);

const CONTEXT: &str = "Mcp";
pub const CONNECTORS_URL: &str = "https://claude.ai/customize/connectors";

pub fn init(cx: &mut App) {
    cx.bind_keys([KeyBinding::new("escape", Back, Some(CONTEXT))]);
}

pub struct McpPage {
    api: Api,
    store: Entity<Store>,
    pub focus: FocusHandle,
    probed: Option<Vec<McpRow>>,
    connectors: Vec<ConnectorGroup>,
    groups: Value,
    labels: Labels,
    pub busy: bool,
    pub error: Option<String>,
    pub filter: Filter,
    pub open: Option<String>,
    pub note: Option<String>,
    // The groups that show all their rows.
    unfolded: Vec<&'static str>,
    pub query: Entity<InputState>,
    // The list keeps its place while a server is open over it.
    scroll: ScrollHandle,
    detail_scroll: ScrollHandle,
    _subs: Vec<Subscription>,
}

impl McpPage {
    pub fn new(api: Api, store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let query = cx.new(|cx| InputState::new(window, cx).placeholder("Search"));
        let subs = vec![
            cx.subscribe(&store, |_, _, changed: &Changed, cx| {
                if changed.chat() {
                    cx.notify();
                }
            }),
            cx.subscribe(&query, |_, _, ev: &InputEvent, cx| {
                if matches!(ev, InputEvent::Change) {
                    cx.notify();
                }
            }),
        ];
        Self {
            api,
            store,
            focus: cx.focus_handle(),
            probed: None,
            connectors: vec![],
            groups: Value::Null,
            labels: rules::default_labels(),
            busy: false,
            error: None,
            filter: Filter::default(),
            open: None,
            note: None,
            unfolded: vec![],
            query,
            scroll: ScrollHandle::new(),
            detail_scroll: ScrollHandle::new(),
            _subs: subs,
        }
    }

    fn can(&self, what: &str, cx: &App) -> bool {
        session_field(&self.store, "capabilities", cx)[what] == true
    }

    // Asks the chat for its servers and probes the config; `refresh` probes again instead of the cached reply.
    pub fn load(&mut self, refresh: bool, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        self.busy = true;
        self.error = None;
        // The probe below says when the server is gone.
        self.store.read(cx).call(ClientMessage::McpStatus, cx).detach();
        let (api, chat, connectors) = (self.api.clone(), chat_id(&self.store, cx), self.can("connectors", cx));
        cx.spawn(async move |this, cx| {
            let got = cx
                .background_spawn(async move {
                    let probe = api.mcp_probe(&chat, refresh);
                    let groups = if connectors {
                        api.mcp_connectors(&chat, refresh)
                    } else {
                        Ok(vec![])
                    };
                    (probe, groups, api.mcp_groups().ok(), api.account_labels().ok())
                })
                .await;
            let _ = this.update(cx, |p, cx| {
                let (probe, groups, hidden, labels) = got;
                p.busy = false;
                match probe {
                    Ok(rows) => p.probed = Some(rows),
                    Err(e) => p.error = Some(format!("Could not check the servers: {e}")),
                }
                match groups {
                    Ok(g) => p.connectors = g,
                    Err(e) => p.error = p.error.take().or(Some(format!("Could not load the connectors: {e}"))),
                }
                if let Some(h) = hidden.filter(Value::is_object) {
                    p.groups = h;
                }
                if let Some(l) = labels.and_then(|l| serde_json::from_value::<Labels>(l).ok()) {
                    p.labels.extend(l);
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn rows(&self, cx: &App) -> Vec<McpRow> {
        let live: Vec<McpRow> = serde_json::from_value(session_field(&self.store, "mcp", cx)).unwrap_or_default();
        let account = session_field(&self.store, "account", cx);
        let probed = self.probed.as_deref().unwrap_or_default();
        rules::mcp_rows(probed, &live, account.as_str().unwrap_or("main"), &self.connectors)
    }

    fn is_hidden(&self, r: &McpRow) -> bool {
        self.groups[rules::hide_key(r)] == "hidden"
    }

    fn back(&mut self, _: &Back, _: &mut Window, cx: &mut Context<Self>) {
        self.open = None;
        self.note = None;
        cx.notify();
    }

    // The page takes the focus, so Escape works after a click in the search field or on a row's button.
    fn show(&mut self, key: String, window: &mut Window, cx: &mut Context<Self>) {
        self.focus.focus(window, cx);
        self.open = Some(key);
        self.note = None;
        self.detail_scroll.set_offset(Point::default());
        cx.notify();
    }

    fn say(&mut self, text: impl Into<String>, cx: &mut Context<Self>) {
        self.note = Some(text.into());
        cx.notify();
    }

    fn send(&mut self, msg: ClientMessage, cx: &mut Context<Self>) {
        let sent = self.store.read(cx).call(msg, cx);
        cx.spawn(async move |this, cx| {
            if let Err(e) = sent.await {
                let _ = this.update(cx, |p, cx| p.say(e, cx));
            }
        })
        .detach();
    }

    fn login(&mut self, r: &McpRow, how: &str, cx: &mut Context<Self>) {
        if how == "claudeai" {
            cx.open_url(CONNECTORS_URL);
            return;
        }
        let (api, chat, name) = (self.api.clone(), chat_id(&self.store, cx), r.name.clone());
        cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move { api.mcp_login(&chat, &name) }).await;
            let _ = this.update(cx, |p, cx| match got {
                Ok(true) => p.say("Sign in on the page that opened in Chrome", cx),
                Ok(false) => p.say("Sign-in started; the server connects once it is done", cx),
                Err(e) => p.say(format!("Could not start the sign-in: {e}"), cx),
            });
        })
        .detach();
    }

    fn retry(&mut self, name: &str, cx: &mut Context<Self>) {
        self.send(ClientMessage::McpReconnect { name: name.to_owned() }, cx);
        self.say("Connecting again", cx);
    }

    fn hide(&mut self, r: &McpRow, cx: &mut Context<Self>) {
        let group = if self.is_hidden(r) { "shown" } else { "hidden" };
        self.save_group(rules::hide_key(r), group, cx);
    }

    fn save_group(&mut self, key: String, group: &'static str, cx: &mut Context<Self>) {
        let (api, chat) = (self.api.clone(), chat_id(&self.store, cx));
        cx.spawn(async move |this, cx| {
            let got = cx
                .background_spawn(async move { api.mcp_group_save(&chat, &key, group) })
                .await;
            let _ = this.update(cx, |p, cx| match got {
                Ok(g) => {
                    p.groups = g;
                    cx.notify();
                }
                Err(e) => p.say(format!("Could not save the group: {e}"), cx),
            });
        })
        .detach();
    }

    // What shows, for Back and Forward.
    pub fn place(&self) -> Spot {
        match &self.open {
            Some(k) => Spot::new(&["server", k], Top::of(&self.detail_scroll)),
            None => Spot::new(&[], Top::of(&self.scroll)),
        }
    }

    // Shows that again; false when it is gone.
    pub fn go_to(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) -> bool {
        match spot.parts().as_slice() {
            [] => {
                self.open = None;
                spot.top.put(&self.scroll);
            }
            ["server", k] if self.rows(cx).iter().any(|r| rules::row_key(r) == *k) => {
                if self.open.as_deref() != Some(*k) {
                    self.show((*k).to_owned(), window, cx);
                }
                spot.top.put(&self.detail_scroll);
            }
            _ => return false,
        }
        cx.notify();
        true
    }

    // What a chat reads of it. A server's command can have a key in it, so it stays out.
    pub fn page_text(&self, cx: &App) -> PageText {
        let page = PageText::new("MCP servers");
        let rows = self.rows(cx);
        let line = |r: &McpRow| format!("{}: {}", r.name, r.status);
        let open = self.open.as_deref();
        match rows.iter().find(|r| open == Some(r.name.as_str())) {
            Some(r) => {
                let tools = r.tools.iter().flatten().map(|t| t.name.clone());
                page.on(&r.name).line(line(r)).list("Tools", tools)
            }
            None => page.list("Servers", rows.iter().map(line)),
        }
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let rows = self.rows(cx);
        let hidden = |r: &McpRow| self.is_hidden(r);
        let query = self.query.read(cx).value().to_string();
        let searched: Vec<McpRow> = rows
            .into_iter()
            .filter(|r| rules::mcp_matches(r, &query, &self.labels))
            .collect();
        let f = rules::valid_filter(&self.filter, &rules::filter_counts(&searched, &self.filter, &hidden));
        json!({
            "rows": rules::mcp_list(&searched, &f, &hidden).iter().map(|r| &r.name).collect::<Vec<_>>(),
            "filter": f,
            "query": query,
            "open": self.open,
            "busy": self.busy,
            "error": self.error,
            "note": self.note,
        })
    }

    fn bar(&self, counts: &rules::FilterCounts, c: &Colors, cx: &mut Context<Self>) -> Div {
        let me = cx.entity().downgrade();
        let (filter, labels) = (self.filter.clone(), self.labels.clone());
        let (shows, places) = (counts.show.clone(), counts.place.clone());
        let narrowed = filter.show != "all" || filter.place != "all";
        let filter_btn =
            Button::new("mcp-filter")
                .icon(codicon("list-filter"))
                .ghost()
                .small()
                .tooltip("Filter")
                .selected(narrowed)
                .dropdown_menu_with_anchor(Anchor::TopRight, move |mut m, _, _| {
                    m = m.min_w(px(200.)).label("Show");
                    for (k, _) in &shows {
                        let label = SHOWS.iter().find(|s| s.0 == k).map_or(k.as_str(), |s| s.1);
                        let (k, me) = (k.clone(), me.clone());
                        m = m.item(
                            PopupMenuItem::new(label.to_string())
                                .checked(filter.show == k)
                                .on_click(move |_, _, cx| {
                                    let _ = me.update(cx, |p, cx| {
                                        p.filter.show = k.clone();
                                        cx.notify();
                                    });
                                }),
                        );
                    }
                    if places.len() > 2 {
                        m = m.separator().label("Source");
                        for (k, _) in &places {
                            let (label, k, me) = (rules::where_label(k, &labels), k.clone(), me.clone());
                            m = m.item(PopupMenuItem::new(label).checked(filter.place == k).on_click(
                                move |_, _, cx| {
                                    let _ = me.update(cx, |p, cx| {
                                        p.filter.place = k.clone();
                                        cx.notify();
                                    });
                                },
                            ));
                        }
                    }
                    m
                });
        let refresh = Button::new("mcp-refresh")
            .icon(codicon("refresh"))
            .ghost()
            .small()
            .loading(self.busy)
            .tooltip(if self.busy { "Checking" } else { "Check again" })
            .on_click(cx.listener(|p, _, _, cx| p.load(true, cx)));
        let claude = session_field(&self.store, "provider", cx) != "codex";
        let command = if claude { "claude mcp add" } else { "codex mcp add" };
        let provider = if claude { "Claude" } else { "Codex" };
        let me = cx.entity().downgrade();
        let add = Button::new("mcp-add")
            .icon(codicon("add"))
            .label("Add")
            .primary()
            .bg(c.primary)
            .border_color(c.primary)
            .text_color(c.on_primary)
            .small()
            .h(px(28.))
            .rounded(px(14.))
            .child(icon("chevron-down", px(14.), c.on_primary))
            .dropdown_menu_with_anchor(Anchor::TopRight, move |m, _, _| {
                let me = me.clone();
                let m = m.item(
                    PopupMenuItem::new(format!("Add MCP server with {provider}"))
                        .icon(codicon("terminal"))
                        .on_click(move |_, _, cx| {
                            cx.write_to_clipboard(ClipboardItem::new_string(command.to_string()));
                            let _ = me.update(cx, |p, cx| {
                                p.say(
                                    format!("Copied \"{command}\"; run it in a terminal with the server's name"),
                                    cx,
                                );
                            });
                        }),
                );
                if claude {
                    m.item(
                        PopupMenuItem::new("Add claude.ai connector")
                            .icon(codicon("globe"))
                            .on_click(|_, _, cx| cx.open_url(CONNECTORS_URL)),
                    )
                } else {
                    m
                }
            });
        let search = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .child(kit::search(&self.query, c))
            .child(filter_btn);
        let head = kit::title_bar("MCP servers", None, c).child(refresh).child(add);
        div().flex().flex_col().gap(tokens::SPACE_12).child(head).child(search)
    }

    fn list_el(&self, rows: &[McpRow], cx: &mut Context<Self>) -> (Div, Div) {
        let c = Theme::of(cx).c;
        let hidden = |r: &McpRow| self.is_hidden(r);
        let query = self.query.read(cx).value().to_string();
        let searched: Vec<McpRow> = rows
            .iter()
            .filter(|r| rules::mcp_matches(r, &query, &self.labels))
            .cloned()
            .collect();
        let counts = rules::filter_counts(&searched, &self.filter, &hidden);
        let f = rules::valid_filter(&self.filter, &counts);
        let list = rules::mcp_list(&searched, &f, &hidden);
        let head = self.bar(&counts, &c, cx);
        let loading = rows.is_empty() && self.probed.is_none() && self.error.is_none();
        let mut body = kit::body().children(self.error.clone().map(|e| {
            let retry = kit::button("mcp-retry", "Retry", &c).on_click(cx.listener(|p, _, _, cx| p.load(true, cx)));
            kit::failed(e, Some(retry), &c)
        }));
        if self.probed.is_some() && rows.is_empty() && self.error.is_none() {
            return (head, body.child(kit::empty("No MCP servers yet", &c)));
        }
        if rows.is_empty() && self.error.is_some() {
            return (head, body);
        }
        if loading {
            return (head, body.child(kit::loading("mcp-loading", 6)));
        }
        let narrowed = f.show != "all" || f.place != "all";
        if list.is_empty() {
            body = body.child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .child(muted(rules::no_match_text(&query), &c))
                    .when(narrowed, |d| {
                        d.child(
                            small("mcp-clear", "Clear filters").on_click(cx.listener(|p, _, window, cx| {
                                p.filter = Filter::default();
                                p.query.update(cx, |q, cx| q.set_value("", window, cx));
                                cx.notify();
                            })),
                        )
                    }),
            );
            return (head, body);
        }
        // What was searched for shows in full.
        let found = narrowed || !query.trim().is_empty();
        for (title, items) in rules::mcp_sections(&list) {
            let n = items.len();
            let shown = match title {
                _ if found || self.unfolded.contains(&title) => n,
                "Needs attention" => n,
                "Working" => n.min(kit::FOLD),
                _ => 0,
            };
            let show = cx.listener(move |p: &mut Self, _: &ClickEvent, _, cx| {
                p.unfolded.push(title);
                cx.notify();
            });
            if shown == 0 {
                let label = format!("{n} turned off");
                body = body.child(kit::more_link("mcp-all-off", label, &c).on_click(show));
                continue;
            }
            let more = (shown < n).then(|| {
                let id = SharedString::from(format!("mcp-all-{title}"));
                let more = kit::show_all(id, n, &c).pl(ROW_INSET).on_click(show);
                div().border_t_1().border_color(c.border).child(more)
            });
            let items: Vec<McpRow> = items.into_iter().cloned().collect();
            let draw = cx.processor(move |p, j: usize, _, cx| {
                let row = p.server_row(&items[j], &c, cx);
                kit::stop(row, &c, cx).into_any_element()
            });
            let rows = card_rows(shown, SERVER_ROW_H, ROW_INSET, true, &c, draw);
            let card = kit::card(&c).child(rows).children(more);
            body = body.child(kit::group(kit::section(title, &c), card));
        }
        (head, body)
    }

    fn server_row(&self, r: &McpRow, c: &Colors, cx: &mut Context<Self>) -> Stateful<Div> {
        let key = rules::row_key(r);
        let group = rules::group_of(r, &self.groups);
        let web = rules::type_of(r) == "Web";
        let off = rules::status_group(r) == "Off";
        let personal = r.account.is_none() && group == "personal";
        let line = rules::row_line(r, personal, &self.labels);
        let pick = {
            let key = key.clone();
            cx.listener(
                move |p: &mut Self, _: &ClickEvent, window: &mut Window, cx: &mut Context<Self>| {
                    p.show(key.clone(), window, cx)
                },
            )
        };
        let help = rules::help_of(r, self.can("mcpEdit", cx)).map(|help| {
            let (row, key) = (r.clone(), key.clone());
            let label = match help {
                Help::SignIn(_) => "Sign in",
                Help::Retry => "Retry",
                Help::Details => "Details",
            };
            kit::button(SharedString::from(format!("mcp-help-{key}")), label, c).on_click(cx.listener(
                move |p, _, window, cx| {
                    // The row under it opens the server.
                    cx.stop_propagation();
                    match help {
                        Help::SignIn(how) => p.login(&row, how, cx),
                        Help::Retry => p.retry(&row.name, cx),
                        Help::Details => p.show(key.clone(), window, cx),
                    }
                },
            ))
        });
        // Claude signs in to it by itself, so it has no button.
        let own = (rules::state_of(r).0 == "skipped" && r.status == "needs-auth")
            .then(|| kit::meta("OAuth via Claude", c.fg_muted));
        let me = cx.entity().downgrade();
        let (row, is_hidden) = (r.clone(), self.is_hidden(r));
        let other = if group == "work" { "personal" } else { "work" };
        let more = Button::new(SharedString::from(format!("mcp-more-{key}")))
            .icon(codicon("ellipsis"))
            .ghost()
            .small()
            .tooltip("More")
            .dropdown_menu_with_anchor(Anchor::TopRight, move |m, _, _| {
                let (me2, row2) = (me.clone(), row.clone());
                let m = m.item(
                    PopupMenuItem::new(if is_hidden { "Show" } else { "Hide" })
                        .icon(codicon(if is_hidden { "eye" } else { "eye-closed" }))
                        .on_click(move |_, _, cx| {
                            let _ = me2.update(cx, |p, cx| p.hide(&row2, cx));
                        }),
                );
                if row.account.is_some() {
                    return m;
                }
                let (me3, gk) = (me.clone(), rules::group_key(&row).to_string());
                m.item(
                    PopupMenuItem::new(if other == "work" {
                        "Move to Work"
                    } else {
                        "Move to Personal"
                    })
                    .icon(codicon("arrow-swap"))
                    .on_click(move |_, _, cx| {
                        let _ = me3.update(cx, |p, cx| p.save_group(gk.clone(), other, cx));
                    }),
                )
            });
        div()
            .id(SharedString::from(format!("mcp-row-{key}")))
            .flex()
            .items_center()
            .gap(tokens::SPACE_12)
            .h(SERVER_ROW_H)
            .py(tokens::SPACE_6)
            .px(kit::ROW_PAD)
            .cursor_pointer()
            .hover(|d| d.bg(c.card_hover))
            .on_click(pick)
            .child(
                div()
                    .flex()
                    .flex_none()
                    .items_center()
                    .justify_center()
                    .size(tokens::SPACE_24)
                    .child(icon(if web { "globe" } else { "terminal" }, px(20.), c.fg_muted)),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .child(kit::cut(rules::short_name(&r.name).to_string()).text_color(if off {
                        c.fg_muted
                    } else {
                        c.fg_strong
                    }))
                    .child(kit::cut(line).text_size(tokens::TEXT_SMALL).text_color(c.fg_muted)),
            )
            .children(own)
            .children(help)
            .child(div().flex().flex_none().justify_center().w(tokens::H_NAV).child(more))
    }

    fn detail_el(&self, r: &McpRow, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let s = rules::detail_state(r, self.can("mcpEdit", cx), self.can("connectors", cx));
        let mut actions: Vec<Button> = vec![];
        if let Some(how) = s.login {
            let row = r.clone();
            actions.push(
                Button::new("mcp-login")
                    .label(if how == "claudeai" {
                        "Sign in on claude.ai"
                    } else {
                        "Sign in"
                    })
                    .primary()
                    .xsmall()
                    .on_click(cx.listener(move |p, _, _, cx| p.login(&row, how, cx))),
            );
        }
        if s.reconnect {
            let name = r.name.clone();
            actions.push(small("mcp-reconnect", "Retry").on_click(cx.listener(move |p, _, _, cx| p.retry(&name, cx))));
        }
        if let Some(t) = s.toggle {
            let name = r.name.clone();
            actions.push(
                small("mcp-toggle", if t == "enable" { "Enable" } else { "Disable" }).on_click(cx.listener(
                    move |p, _, _, cx| {
                        p.send(
                            ClientMessage::McpToggle {
                                name: name.clone(),
                                enabled: t == "enable",
                            },
                            cx,
                        );
                    },
                )),
            );
        }
        if s.add {
            let text = rules::use_text(&r.name, None);
            actions.push(
                small("mcp-use", "Copy use line").on_click(cx.listener(move |p, _, _, cx| {
                    cx.write_to_clipboard(ClipboardItem::new_string(text.clone()));
                    p.say("Copied; paste it in the composer", cx);
                })),
            );
        }
        if s.manage {
            actions.push(small("mcp-manage", "Manage on claude.ai").on_click(|_, _, cx| cx.open_url(CONNECTORS_URL)));
        }
        let row_c = r.clone();
        actions.push(
            small("mcp-hide", if self.is_hidden(r) { "Show" } else { "Hide" })
                .on_click(cx.listener(move |p, _, _, cx| p.hide(&row_c, cx))),
        );
        let (_, reason) = rules::state_of(r);
        let facts: Vec<AnyElement> = [
            ("Status", reason),
            ("Source", rules::source_of(r, &self.labels)),
            ("Type", rules::type_of(r).to_string()),
            ("In this chat", s.in_chat.to_string()),
        ]
        .into_iter()
        // It can have a key in it.
        .chain(r.command.clone().map(|cmd| {
            let covered = page_picture::taking();
            ("Command", if covered { page_picture::COVERED.into() } else { cmd })
        }))
        .map(|(k, v)| {
            card_row(
                SharedString::from(format!("mcp-fact-{k}")),
                k.to_string(),
                String::new(),
                vec![tag(v, c.fg)],
                &c,
            )
            .into_any_element()
        })
        .collect();
        let tools = r.tools.clone().unwrap_or_default();
        let tool_groups: Vec<Div> = rules::tool_groups(&tools)
            .into_iter()
            .map(|(title, list)| {
                let head = kit::section(title, &c);
                let list: Vec<(String, String)> = list
                    .into_iter()
                    .map(|t| {
                        let about = t.description.as_deref().unwrap_or("").lines().next().unwrap_or("");
                        (t.name.clone(), about.to_string())
                    })
                    .collect();
                let rows = list_in_view(list.len(), CARD_ROW_H, kit::ROW_PAD, None, &c, move |i, _, _| {
                    let (name, about) = list[i].clone();
                    let id = SharedString::from(format!("mcp-tool-{name}"));
                    card_row(id, name, about, vec![], &c).into_any_element()
                });
                kit::group(head, rows)
            })
            .collect();
        div()
            .flex()
            .flex_col()
            .gap(px(28.))
            .child(div().flex().flex_wrap().gap(tokens::SPACE_4).children(actions))
            .when(s.show_error, |d| {
                d.child(kit::error_line(r.error.clone().unwrap_or_default(), &c))
            })
            .child(kit::list(facts, kit::ROW_PAD, &c))
            .when(tools.is_empty(), |d| {
                d.child(kit::note_line(
                    match s.no_tools.hint {
                        Some(h) => format!("{}. {h}", s.no_tools.title),
                        None => s.no_tools.title.to_string(),
                    },
                    &c,
                ))
            })
            .when(!tools.is_empty(), |d| d.children(tool_groups))
    }
}

impl Render for McpPage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let rows = self.rows(cx);
        let open = self
            .open
            .as_ref()
            .and_then(|k| rows.iter().find(|r| rules::row_key(r) == *k))
            .cloned();
        let (head, body) = match &open {
            Some(r) => {
                let back = kit::action("mcp-back", "MCP servers", "arrow-left", &c)
                    .ml(-tokens::SPACE_8)
                    .on_click(cx.listener(|p, _, window, cx| p.back(&Back, window, cx)));
                let head = div()
                    .flex()
                    .flex_col()
                    .gap(tokens::SPACE_8)
                    .child(div().flex().child(back))
                    .child(kit::title_bar(rules::short_name(&r.name).to_string(), None, &c));
                (head, kit::body().child(self.detail_el(r, cx)))
            }
            None => self.list_el(&rows, cx),
        };
        let note = self.note.clone().map(|n| {
            let close =
                kit::icon_button("mcp-note-close", "Close", "close", &c).on_click(cx.listener(|p, _, _, cx| {
                    p.note = None;
                    cx.notify();
                }));
            kit::note(n, c.fg_strong, vec![close], &c)
        });
        let scroll = if open.is_some() {
            &self.detail_scroll
        } else {
            &self.scroll
        };
        let page = kit::held(head, kit::page("mcp-scroll", body).track_scroll(scroll));
        keys::over(div().id("mcp-page"), CONTEXT, Some(scroll))
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::back))
            .size_full()
            .bg(c.surf_bg)
            .text_size(tokens::TEXT_BODY)
            .text_color(c.fg)
            .child(kit::noted(page, note))
    }
}

fn codicon(name: &str) -> Icon {
    Icon::empty().path(icons::path(name))
}

fn icon(name: &str, size: Pixels, color: Hsla) -> Svg {
    svg().path(icons::path(name)).size(size).flex_none().text_color(color)
}

fn muted(text: impl Into<SharedString>, c: &Colors) -> Div {
    div().text_color(c.fg_muted).child(text.into())
}
