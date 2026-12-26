// The chat's header (back arrow, title, Find, more button and the "Started from" line) and what the composer reads from
// the session: the provider's name, the running turn's meter, and the settings line.
use gpui_kit::component::Icon;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::menu::DropdownMenu as _;
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::Value;

use super::Transcript;
use super::transcript::timeline::{icon, icon_button};
use crate::net::SavedSession;
use crate::protocol::SessionInfo;
use crate::store::{Store, ToAllChats};
use crate::theme::kit::Tip as _;
use crate::theme::menu::fill;
use crate::theme::{Colors, icons, kit, tokens};

pub fn provider_label(provider: Option<&str>) -> &'static str {
    match provider {
        Some("codex") => "Codex",
        Some("openrouter") => "OpenRouter",
        _ => "Claude",
    }
}

// When the running turn began.
pub fn turn(s: &SessionInfo) -> Option<i64> {
    s.rest.get("turn")?.get("startedAt")?.as_i64()
}

// The model button's "Opus 5.5" and, where the provider has efforts, "Medium".
pub fn model_label(s: &SessionInfo) -> (String, Option<&'static str>) {
    let model = s.model.as_deref().unwrap_or("default");
    let shown = s.rest.get("models").and_then(Value::as_array).and_then(|ms| {
        ms.iter()
            .find(|m| m.get("value").and_then(Value::as_str) == Some(model))
            .and_then(|m| m.get("displayName")?.as_str())
    });
    let model = match shown {
        Some(m) => short_model(m),
        None if model == "default" => "Default".into(),
        None => short_model(model),
    };
    let effort = effort_label(s.effort.as_deref().unwrap_or_default());
    (model, can(s, "effort").then_some(effort))
}

// Web's `shortModel`: "claude-opus-5-5" and "Opus 5.5 (1M)" both read "Opus 5.5".
pub fn short_model(name: &str) -> String {
    let name = match name.find(" (") {
        Some(i) if name.ends_with(')') => &name[..i],
        _ => name,
    };
    let num = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit());
    match name.split('-').collect::<Vec<_>>().as_slice() {
        ["claude", n, a, b, ..] if !n.is_empty() && n.chars().all(|c| c.is_ascii_lowercase()) && num(a) && num(b) => {
            format!("{}{} {a}.{b}", n[..1].to_ascii_uppercase(), &n[1..])
        }
        _ => name.to_owned(),
    }
}

// Auto with a review of each turn, which is a permission of its own to you.
pub const CHECK: &str = "check";

// The permission you chose, as the menu lists it.
pub fn permission(mode: Option<&str>, review: bool) -> &str {
    match mode.unwrap_or("default") {
        "auto" if review => CHECK,
        mode => mode,
    }
}

pub fn mode_label(mode: Option<&str>) -> &str {
    match mode.unwrap_or("default") {
        "default" => "Ask me",
        CHECK => "I check after each answer",
        "acceptEdits" => "Accept edits",
        "plan" => "Plan",
        "auto" => "Auto",
        "dontAsk" => "Don't ask",
        "readOnly" => "Read only",
        "bypassPermissions" => "Bypass",
        m => m,
    }
}

// In a narrow chat, where the whole name does not fit beside the model.
pub fn mode_short(mode: &str) -> &str {
    match mode {
        CHECK => "Check",
        "acceptEdits" => "Edits",
        mode => mode_label(Some(mode)),
    }
}

pub fn mode_icon(mode: Option<&str>) -> &'static str {
    match mode.unwrap_or("default") {
        "acceptEdits" => "edit",
        "plan" | "readOnly" => "eye",
        "auto" | CHECK => "zap",
        "dontAsk" => "circle-slash",
        _ => "shield",
    }
}

// The permissions the provider offers, as Android's `menuModes`. The cases are in `shared/fixtures/menu-modes.json`.
pub fn mode_choices(provider: Option<&str>) -> &'static [&'static str] {
    match provider {
        Some("codex") => &["default", "auto", CHECK, "readOnly"],
        _ => &["default", "acceptEdits", "plan", "auto", CHECK, "dontAsk"],
    }
}

// The mode after this one in the menu, for Shift+Tab.
pub fn next_mode(provider: Option<&str>, mode: Option<&str>) -> &'static str {
    let modes = mode_choices(provider);
    let at = modes.iter().position(|m| *m == mode.unwrap_or("default"));
    modes[at.map_or(0, |i| (i + 1) % modes.len())]
}

#[derive(Clone, Debug, PartialEq)]
pub struct Model {
    pub value: String,
    pub name: String,
    pub about: String,
}

// The session's models.
pub fn model_choices(s: &SessionInfo) -> Vec<Model> {
    let models = s.rest.get("models").and_then(Value::as_array);
    models
        .into_iter()
        .flatten()
        .filter_map(|m| {
            let value = m.get("value")?.as_str()?;
            let text = |key: &str| m.get(key).and_then(Value::as_str);
            Some(Model {
                value: value.to_owned(),
                name: text("displayName").unwrap_or(value).to_owned(),
                about: text("description").unwrap_or_default().to_owned(),
            })
        })
        .collect()
}

// "Opus 5.5 (1M)" as its family and version numbers, without trailing zeros.
fn version(name: &str) -> Option<(&str, Vec<u32>)> {
    let at = name.find(|c: char| c.is_ascii_digit())?;
    let family = name[..at].strip_suffix(char::is_whitespace)?.trim_end();
    let rest = &name[at..];
    let end = rest
        .find(|c: char| !c.is_ascii_digit() && c != '.')
        .unwrap_or(rest.len());
    let mut nums: Vec<u32> = rest[..end].split('.').filter_map(|n| n.parse().ok()).collect();
    while nums.last() == Some(&0) {
        nums.pop();
    }
    (!family.is_empty()).then_some((family, nums))
}

// Shared `newestModels`: the newest version of each family, names without a version and the current model, then the rest.
pub fn newest_models(models: Vec<Model>, current: Option<&str>) -> (Vec<Model>, Vec<Model>) {
    let newest = |m: &Model| {
        let Some((family, nums)) = version(&m.name) else {
            return true;
        };
        Some(m.value.as_str()) == current
            || !models
                .iter()
                .filter_map(|o| version(&o.name))
                .any(|(f, n)| f == family && n > nums)
    };
    let keep: Vec<bool> = models.iter().map(newest).collect();
    let (new, old): (Vec<_>, Vec<_>) = models.into_iter().zip(keep).partition(|(_, k)| *k);
    let only = |l: Vec<(Model, bool)>| l.into_iter().map(|(m, _)| m).collect();
    (only(new), only(old))
}

// Shared `modelRow`: the listed model the chat runs, by value or by its short name.
pub fn model_row(s: &SessionInfo) -> Option<String> {
    let model = s.model.as_deref()?;
    let rows = model_choices(s);
    let name = short_model(model);
    rows.iter()
        .find(|m| m.value == model)
        .or_else(|| rows.iter().find(|m| short_model(&m.name) == name))
        .map(|m| m.value.clone())
}

// Web's `effortsFor`: the efforts the chat's model lists, or all of them.
pub fn effort_choices(s: &SessionInfo) -> Vec<&'static str> {
    const ALL: [&str; 5] = ["low", "medium", "high", "xhigh", "max"];
    let row = model_row(s);
    let listed = s.rest.get("models").and_then(Value::as_array).and_then(|ms| {
        ms.iter()
            .find(|m| row.is_some() && m.get("value").and_then(Value::as_str) == row.as_deref())?
            .get("efforts")?
            .as_array()
            .cloned()
    });
    match listed {
        Some(l) => ALL.into_iter().filter(|e| l.iter().any(|v| v == e)).collect(),
        None => ALL.to_vec(),
    }
}

pub fn effort_label(effort: &str) -> &'static str {
    match effort {
        "low" => "Low",
        "medium" => "Medium",
        "high" => "High",
        "xhigh" => "Extra high",
        "max" => "Max",
        _ => "Default",
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct AccountChoice {
    pub id: String,
    pub name: String,
    pub on: bool,
}

// The Claude accounts the chat can move to, none when there is only the one it runs on.
pub fn account_choices(s: &SessionInfo) -> Vec<AccountChoice> {
    let current = s.rest.get("account").and_then(Value::as_str);
    let ids: Vec<&str> = s
        .rest
        .get("accounts")
        .and_then(Value::as_array)
        .map(|l| l.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    if ids.len() < 2 || current.is_none() {
        return Vec::new();
    }
    ids.into_iter()
        .map(|id| AccountChoice {
            id: id.into(),
            name: match id {
                "main" => "Personal".into(),
                "alt" => "Work".into(),
                "alt2" => "Enterprise".into(),
                other => other.to_owned(),
            },
            on: current == Some(id),
        })
        .collect()
}

// Web's `useCan`: a capability is on unless the session turns it off.
pub fn can(s: &SessionInfo, what: &str) -> bool {
    s.rest.get("capabilities").and_then(|c| c.get(what)) != Some(&Value::Bool(false))
}

// The chat this one was started from, as web's `startedFrom`: its session id and the line's text.
pub fn started_from(
    saved: &[SavedSession],
    session: Option<&str>,
    spawned_by: Option<&str>,
) -> Option<(String, String)> {
    let early = spawned_by.map(|p| (p.to_owned(), "Started from another chat".to_owned()));
    let Some(session) = session else { return early };
    let by_id = |id: &str| saved.iter().find(|c| c.session_id == id);
    let me = by_id(session);
    let root = by_id(me.and_then(|m| m.parent_id.as_deref()).unwrap_or(session));
    let Some(parent) = root.and_then(|r| r.spawned_by.as_deref()) else {
        return early;
    };
    let at = by_id(parent);
    let shown = at.and_then(|a| a.parent_id.as_deref()).and_then(by_id).or(at);
    let title = shown
        .map(|c| c.title.as_str())
        .filter(|t| !t.is_empty())
        .unwrap_or("another chat");
    let id = shown.map_or(parent, |c| c.session_id.as_str());
    Some((id.to_owned(), format!("Started from {title}")))
}

// The branch of the folder the chat's edits go to, and what follows its name: what is left to do in the chat's own
// worktree, or that the folder is shared.
pub fn branch(s: &SessionInfo) -> Option<(&str, String)> {
    let tree = s.rest.get("tree")?;
    let name = match tree.get("branch")?.as_str()? {
        "HEAD" => "no branch",
        b => b,
    };
    let count = |key: &str| tree.get(key).and_then(Value::as_u64).filter(|n| *n > 0);
    let after = if tree.get("shared") == Some(&Value::Bool(true)) {
        ", shared folder".into()
    } else if let Some(n) = count("dirty") {
        format!(" · {n} uncommitted")
    } else if let Some(n) = count("ahead") {
        format!(" · {n} not merged")
    } else {
        String::new()
    };
    Some((name, after))
}

pub fn branch_text(s: &SessionInfo) -> Option<String> {
    branch(s).map(|(name, after)| format!("{name}{after}"))
}

// The open chat's name.
pub fn title(store: &Store) -> String {
    let chats = &store.chats;
    let me = chats.live.iter().find(|l| l.id == chats.session.id);
    me.map(|l| l.title.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| "New chat".into())
}

// The height of the chat's name with the line under it, so nothing moves when a new chat opens.
pub const HEAD_H: Pixels = px(49.);

// Find, and the menu of the last reply.
pub(super) fn tools(c: &Colors, cx: &Context<Transcript>, store: &Store) -> Vec<AnyElement> {
    let find = kit::icon_button("chat-find", "search", "Find in chat (⌘F)", c)
        .debug_selector(|| "chat-find".into())
        .tip("Find in chat (⌘F)")
        .on_click(cx.listener(|t, _, window, cx| t.open_find(window, cx)));
    let entries = Transcript::last_reply_menu(&cx.entity(), store);
    let more = (!entries.is_empty()).then(|| {
        Button::new("chat-more")
            .icon(Icon::empty().path(icons::path("ellipsis")))
            .ghost()
            .size(px(28.))
            .text_color(c.fg_muted)
            .tooltip("More")
            .debug_selector(|| "chat-more".into())
            .dropdown_menu_with_anchor(Anchor::TopRight, move |m, _, _| fill(m, &entries))
            .into_any_element()
    });
    std::iter::once(find.into_any_element()).chain(more).collect()
}

pub fn header(
    store: &Entity<Store>,
    saved: &[SavedSession],
    tools: Vec<AnyElement>,
    c: &Colors,
    cx: &App,
) -> AnyElement {
    let chats = &store.read(cx).chats;
    let me = chats.live.iter().find(|l| l.id == chats.session.id);
    let title = title(store.read(cx));
    let from = started_from(
        saved,
        chats.session.session_id.as_deref(),
        me.and_then(|m| m.spawned_by.as_deref()),
    );
    // A live parent opens as itself, any other the server opens.
    let open = |session: String| {
        let store = store.clone();
        let live = chats
            .live
            .iter()
            .find(|c| c.session_id.as_deref() == Some(&session) || c.first_session.as_deref() == Some(&session))
            .map(|c| c.id.clone());
        move |_: &ClickEvent, _: &mut Window, cx: &mut App| match &live {
            Some(id) => store.update(cx, |s, cx| s.open(id, cx)),
            None => store.update(cx, |s, cx| s.open_saved(&session, cx)),
        }
    };
    let bar = div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_6)
        .px(tokens::SPACE_16)
        .map(|d| match from {
            // The line under it stands close.
            Some(_) => d.pt(tokens::SPACE_8).pb(tokens::SPACE_4).h(px(36.)),
            None => d.h(HEAD_H - px(1.)),
        })
        .when(store.read(cx).from_all, |d| {
            let store = store.clone();
            d.child(
                icon_button("chat-to-all", "arrow-left", c.fg, c)
                    .debug_selector(|| "chat-to-all".into())
                    .tip("Back to All chats")
                    .on_click(move |_, _, cx| store.update(cx, |_, cx| cx.emit(ToAllChats))),
            )
        })
        .when_some(from.clone().filter(|_| !store.read(cx).from_all), |d, (session, _)| {
            d.child(
                icon_button("chat-back", "arrow-left", c.fg, c)
                    .debug_selector(|| "chat-back".into())
                    .tip("Back to the chat it was started from")
                    .on_click(open(session)),
            )
        })
        .child(
            div().id("chat-title").flex_1().min_w_0().tip(title.clone()).child(
                div()
                    .truncate()
                    .text_size(tokens::TEXT_BODY)
                    .font_weight(FontWeight::MEDIUM)
                    .line_height(px(20.))
                    .text_color(c.fg_strong)
                    .child(title),
            ),
        )
        .children(branch_text(&chats.session).map(|text| {
            let folder = chats.session.rest.get("workDir").and_then(Value::as_str);
            let folder = folder.or(chats.session.cwd.as_deref()).unwrap_or_default().to_owned();
            div()
                .id("chat-branch")
                .debug_selector(|| "chat-branch".into())
                .flex()
                .items_center()
                .gap(tokens::SPACE_4)
                .max_w(relative(0.5))
                .min_w_0()
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(icon("git-branch", px(14.), c.fg_muted))
                .child(div().truncate().child(text))
                .tip(folder)
        }))
        .children(tools);
    div()
        .flex()
        .flex_col()
        .flex_none()
        .border_b_1()
        .border_color(c.border)
        .child(bar)
        .when_some(from, |d, (session, text)| {
            let line = div()
                .id("chat-from")
                .h(px(18.))
                .rounded(tokens::R_CONTROL)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(text)
                // The arrow goes there, unless it goes to All chats.
                .when(store.read(cx).from_all, |d| {
                    d.cursor_pointer().hover(|d| d.text_color(c.fg)).on_click(open(session))
                });
            d.child(div().flex().px(tokens::SPACE_16).mb(tokens::SPACE_4).child(line))
        })
        .into_any_element()
}

#[cfg(test)]
mod tests {
    use super::{SessionInfo, branch_text, mode_choices, mode_label, permission};
    use serde_json::Value;

    #[test]
    fn the_branch_line_follows_the_shared_cases() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/chat-tree.json");
        let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for case in cases {
            let mut s = SessionInfo::default();
            s.rest.insert("tree".into(), case["tree"].clone());
            assert_eq!(branch_text(&s).as_deref(), case["text"].as_str(), "{}", case["name"]);
        }
        assert_eq!(branch_text(&SessionInfo::default()), None);
    }

    #[test]
    fn the_permission_menu_follows_the_shared_cases() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/menu-modes.json");
        let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for case in cases {
            let name = &case["name"];
            let now = permission(case["mode"].as_str(), case["review"] == true);
            assert_eq!(
                serde_json::json!(mode_choices(case["provider"].as_str())),
                case["list"],
                "{name}"
            );
            assert_eq!(now, case["checked"], "{name}");
            assert_eq!(mode_label(Some(now)), case["label"], "{name}");
        }
    }
}
