// The MCP servers page: the chat's live servers over the probed config, other accounts' claude.ai connectors and
// the provider's apps, with search, the Show and Source filters, and a server's detail with its actions and tools.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use super::data::{ConnectorGroup, McpRow};
use super::mcp_rules::{self as rules, Filter, Labels, SHOWS};
use super::{chat_id, frame, header, row, session_field, tag};
use crate::finance::view::{error_line, group, note, section};
use crate::hub::wiki::index::small;
use crate::net::Api;
use crate::protocol::ClientMessage;
use crate::store::Store;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, tokens};

actions!(mcp, [Back]);

const CONTEXT: &str = "Mcp";
const CONNECTORS_URL: &str = "https://claude.ai/customize/connectors";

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
    query: Entity<InputState>,
    _subs: Vec<Subscription>,
}

impl McpPage {
    pub fn new(api: Api, store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let query = cx.new(|cx| InputState::new(window, cx).placeholder("Search servers"));
        let subs = vec![
            cx.observe(&store, |_, _, cx| cx.notify()),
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
            query,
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
        self.store.update(cx, |s, cx| s.send(ClientMessage::McpStatus, cx));
        let (api, chat, connectors) = (self.api.clone(), chat_id(&self.store, cx), self.can("connectors", cx));
        cx.spawn(async move |this, cx| {
            let got = cx
                .background_spawn(async move {
                    let probe = api.mcp_probe(&chat, refresh);
                    let groups = if connectors {
                        api.mcp_connectors(&chat, refresh).unwrap_or_default()
                    } else {
                        vec![]
                    };
                    (probe, groups, api.mcp_groups().ok(), api.account_labels().ok())
                })
                .await;
            let _ = this.update(cx, |p, cx| {
                let (probe, groups, hidden, labels) = got;
                p.busy = false;
                match probe {
                    Ok(rows) => p.probed = Some(rows),
                    Err(e) => p.error = Some(e),
                }
                p.connectors = groups;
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
        cx.notify();
    }

    fn say(&mut self, text: impl Into<String>, cx: &mut Context<Self>) {
        self.note = Some(text.into());
        cx.notify();
    }

    fn send(&mut self, msg: ClientMessage, cx: &mut Context<Self>) {
        self.store.update(cx, |s, cx| s.send(msg, cx));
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
                Ok(Some(url)) => cx.open_url(&url),
                Ok(None) => p.say("Login started; the server reconnects once it is done", cx),
                Err(e) => p.say(format!("Could not start the login: {e}"), cx),
            });
        })
        .detach();
    }

    fn hide(&mut self, r: &McpRow, cx: &mut Context<Self>) {
        let key = rules::hide_key(r);
        let group = if self.is_hidden(r) { "shown" } else { "hidden" };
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

    fn filter_el(&self, counts: &rules::FilterCounts, cx: &mut Context<Self>) -> Div {
        let chip = |id: String, label: String, on: bool, pick: Box<dyn Fn(&mut Self)>, cx: &mut Context<Self>| {
            let b = Button::new(SharedString::from(id)).label(label).xsmall();
            if on { b.primary() } else { b.ghost() }.on_click(cx.listener(move |p, _, _, cx| {
                pick(p);
                cx.notify();
            }))
        };
        let shows: Vec<_> = counts
            .show
            .iter()
            .map(|(k, n)| {
                let label = SHOWS.iter().find(|s| s.0 == k).map_or(k.as_str(), |s| s.1);
                let k2 = k.clone();
                chip(
                    format!("mcp-show-{k}"),
                    format!("{label} {n}"),
                    self.filter.show == *k,
                    Box::new(move |p| p.filter.show = k2.clone()),
                    cx,
                )
            })
            .collect();
        let places: Vec<_> = counts
            .place
            .iter()
            .map(|(k, n)| {
                let k2 = k.clone();
                let label = rules::where_label(k, &self.labels);
                chip(
                    format!("mcp-where-{k}"),
                    format!("{label} {n}"),
                    self.filter.place == *k,
                    Box::new(move |p| p.filter.place = k2.clone()),
                    cx,
                )
            })
            .collect();
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .px(tokens::SPACE_8)
            .pb(tokens::SPACE_8)
            .child(div().flex().flex_wrap().gap(tokens::SPACE_4).children(shows))
            .when(places.len() > 2, |d| {
                d.child(div().flex().flex_wrap().gap(tokens::SPACE_4).children(places))
            })
    }

    fn list_el(&self, rows: &[McpRow], cx: &mut Context<Self>) -> Div {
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
        let sum = rules::status_counts(rows);
        let mut body = div()
            .child(
                div()
                    .px(tokens::SPACE_8)
                    .pb(tokens::SPACE_8)
                    .child(Input::new(&self.query)),
            )
            .child(self.filter_el(&counts, cx))
            .child(note(
                format!(
                    "{} of {} connected{}",
                    sum.connected,
                    sum.total,
                    if sum.needs_you > 0 {
                        format!(" · {} need you", sum.needs_you)
                    } else {
                        String::new()
                    }
                ),
                &c,
            ));
        if list.is_empty() {
            return body.child(note(
                if rows.is_empty() && self.probed.is_none() {
                    "Loading servers…".into()
                } else {
                    rules::no_match_text(&query)
                },
                &c,
            ));
        }
        for (title, items) in rules::mcp_sections(&list) {
            let lines: Vec<_> = items
                .into_iter()
                .map(|r| self.server_row(r, &c, cx).into_any_element())
                .collect();
            body = body.child(group([section(format!("{title} {}", lines.len()), None, &c)]).children(lines));
        }
        body
    }

    fn server_row(&self, r: &McpRow, c: &Colors, cx: &mut Context<Self>) -> Stateful<Div> {
        let (status, reason) = rules::state_of(r);
        let color = match status {
            "done" => c.ok,
            "failed" => c.err,
            "waiting" => c.warn,
            _ => c.fg_muted,
        };
        let meta = [
            Some(rules::source_of(r, &self.labels)),
            Some(rules::type_of(r).to_string()),
            rules::tag_of(r).map(str::to_string),
        ]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" · ");
        let key = rules::row_key(r);
        row(
            SharedString::from(format!("mcp-row-{key}")),
            rules::short_name(&r.name).to_string(),
            meta,
            vec![tag(reason, color)],
            c,
        )
        .cursor_pointer()
        .hover(|d| d.bg(c.list_hover))
        .on_click(cx.listener(move |p, _, _, cx| {
            p.open = Some(key.clone());
            p.note = None;
            cx.notify();
        }))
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
                        "Connect on claude.ai"
                    } else {
                        "Log in"
                    })
                    .primary()
                    .xsmall()
                    .on_click(cx.listener(move |p, _, _, cx| p.login(&row, how, cx))),
            );
        }
        if s.reconnect {
            let name = r.name.clone();
            actions.push(
                small("mcp-reconnect", "Reconnect").on_click(cx.listener(move |p, _, _, cx| {
                    p.send(ClientMessage::McpReconnect { name: name.clone() }, cx);
                    p.say("Reconnecting…", cx);
                })),
            );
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
        let facts = [
            ("Status", reason),
            ("Source", rules::source_of(r, &self.labels)),
            ("Type", rules::type_of(r).to_string()),
            ("In this chat", s.in_chat.to_string()),
        ]
        .into_iter()
        .chain(r.command.clone().map(|cmd| ("Command", cmd)))
        .map(|(k, v)| {
            row(
                SharedString::from(format!("mcp-fact-{k}")),
                k.to_string(),
                String::new(),
                vec![tag(v, c.fg)],
                &c,
            )
        });
        let tools = r.tools.clone().unwrap_or_default();
        let tool_groups: Vec<Div> = rules::tool_groups(&tools)
            .into_iter()
            .map(|(title, list)| {
                group([section(format!("{title} {}", list.len()), None, &c)]).children(list.into_iter().map(|t| {
                    row(
                        SharedString::from(format!("mcp-tool-{}", t.name)),
                        t.name.clone(),
                        t.description
                            .clone()
                            .unwrap_or_default()
                            .lines()
                            .next()
                            .unwrap_or("")
                            .to_string(),
                        vec![],
                        &c,
                    )
                }))
            })
            .collect();
        div()
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .gap(tokens::SPACE_4)
                    .px(tokens::SPACE_8)
                    .pb(tokens::SPACE_12)
                    .children(actions),
            )
            .when(s.show_error, |d| {
                d.child(error_line(r.error.clone().unwrap_or_default(), &c))
            })
            .child(group(facts))
            .when(tools.is_empty(), |d| {
                d.child(note(
                    match s.no_tools.hint {
                        Some(h) => format!("{}. {h}", s.no_tools.title),
                        None => s.no_tools.title.to_string(),
                    },
                    &c,
                ))
            })
            .children(tool_groups)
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
        let back = open.is_some().then(|| {
            small("mcp-back", "←")
                .on_click(cx.listener(|p, _, window, cx| p.back(&Back, window, cx)))
                .into_any_element()
        });
        let refresh = small("mcp-refresh", if self.busy { "Checking…" } else { "Refresh" })
            .on_click(cx.listener(|p, _, _, cx| p.load(true, cx)))
            .into_any_element();
        let title = open
            .as_ref()
            .map_or("MCP servers".to_string(), |r| rules::short_name(&r.name).to_string());
        let head = header(back, title, vec![refresh], &c);
        let body = match &open {
            Some(r) => self.detail_el(r, cx),
            None => div()
                .children(self.error.clone().map(|e| error_line(format!("Probe failed: {e}"), &c)))
                .child(self.list_el(&rows, cx)),
        };
        div()
            .id("mcp-page")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::back))
            .size_full()
            .child(frame("mcp-scroll", head, self.note.clone(), body, &c))
    }
}
