// The Models and Macs rules: the model picker's selection and detail line, the New chats default and `thisComputer`.
use std::sync::LazyLock;

use regex::Regex;

use super::data::{Connect, Mac, ProviderOption, RouterModel, RouterView};

static MODEL_ID: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[\w~.-]+/[\w.-]+(?::[\w.-]+)*$").unwrap());

// Every setting's group and name, as its row shows it, for the search. The Macs' rows have their own names.
const NAMES: [(&str, &str); 14] = [
    ("Appearance", "Theme"),
    ("Editor", "Code font size"),
    ("Editor", "Tab size"),
    ("Editor", "Insert spaces"),
    ("Editor", "Word wrap"),
    ("Models", "Claude accounts"),
    ("Models", "OpenRouter"),
    ("Models", "Codex"),
    ("Models", "New chats"),
    ("Macs", "Mac in use"),
    ("Tools", "MCP servers"),
    ("Tools", "Design system"),
    ("About", "App version"),
    ("About", "Mac name"),
];

// The settings with every word of the query in their name, then those that need their group's name for it.
pub fn found(query: &str) -> Vec<(&'static str, &'static str)> {
    let query = query.to_lowercase();
    let has = |text: &str| {
        let text = text.to_lowercase();
        query.split_whitespace().all(|w| text.contains(w))
    };
    let (named, rest): (Vec<_>, Vec<_>) = NAMES.into_iter().partition(|(_, name)| has(name));
    let grouped = rest.into_iter().filter(|(group, name)| has(&format!("{group} {name}")));
    named.into_iter().chain(grouped).collect()
}

pub fn router_detail(billing: &str, tools: bool, context: Option<u64>) -> String {
    let manual = billing == "unknown";
    let kind = if manual {
        "Unverified, charges possible"
    } else if billing == "paid" {
        "Paid"
    } else {
        "Free"
    };
    let tools = if !manual && tools { "Tools" } else { "Chat only" };
    let context = context.map_or("unknown".to_string(), |c| c.to_string());
    format!("{kind} · {tools} · Context {context}")
}

#[derive(Debug)]
pub struct Choice<'a> {
    pub model: Option<&'a RouterModel>,
    pub billing: &'static str,
    pub favorite: bool,
    pub valid: bool,
    pub blocked: bool,
}

// What setting `id` as the default would do: a model missing from the catalog bills as manual, and a manual free id
// is refused, since a free model is always listed.
pub fn choice<'a>(view: Option<&'a RouterView>, id: &str, busy: bool) -> Choice<'a> {
    let model = view.and_then(|v| v.catalog.models.iter().find(|m| m.id == id));
    let billing = match model.map(|m| m.billing.as_str()) {
        Some("free") => "free",
        Some("paid") => "paid",
        _ => "manual",
    };
    let favorite = view.is_some_and(|v| v.favorites.iter().any(|f| f == id));
    let valid = MODEL_ID.is_match(id) && id.chars().count() <= 200;
    let blocked = view.is_none_or(|v| v.catalog.stale)
        || !valid
        || busy
        || (billing == "manual" && (id == "openrouter/free" || id.ends_with(":free")));
    Choice {
        model,
        billing,
        favorite,
        valid,
        blocked,
    }
}

// Favourites first, then the catalog, without repeats; those containing `query` and not equal to it, at most six.
pub fn suggestions(view: &RouterView, query: &str) -> Vec<String> {
    let q = query.to_lowercase();
    let mut out: Vec<String> = vec![];
    for id in view.favorites.iter().chain(view.catalog.models.iter().map(|m| &m.id)) {
        if out.contains(id) || id == query || !id.to_lowercase().contains(&q) {
            continue;
        }
        out.push(id.clone());
        if out.len() == 6 {
            break;
        }
    }
    out
}

pub fn accept_label(billing: &str) -> String {
    match billing {
        "manual" => "Accept possible charges and set default",
        "paid" => "Accept charges and set default",
        _ => "Set default",
    }
    .to_string()
}

// The provider new chats use: the saved one while it is enabled, else the first enabled one.
pub fn current_provider<'a>(providers: &'a [ProviderOption], saved: Option<&str>) -> Option<&'a ProviderOption> {
    let enabled = || providers.iter().filter(|p| p.enabled);
    enabled()
        .find(|p| Some(p.id.as_str()) == saved)
        .or_else(|| enabled().next())
}

fn is_local(base: &str) -> bool {
    let host = base.split("://").nth(1).unwrap_or(base).split('/').next().unwrap_or("");
    let host = host.rsplit_once(':').map_or(host, |(h, _)| h);
    matches!(host, "localhost" | "127.0.0.1" | "[::1]")
}

fn port(base: &str) -> &str {
    base.rsplit_once(':')
        .map(|(_, p)| p.trim_end_matches('/'))
        .filter(|p| p.chars().all(|c| c.is_ascii_digit()) && !p.is_empty())
        .unwrap_or("7777")
}

// The Macs to pick from: the connected Mac's list, plus This computer when the window talks to another Mac that does
// not list it, so a Mac that stopped answering cannot hold the window.
pub fn mac_rows(base: &str, macs: &[Mac]) -> Vec<Mac> {
    let mut rows = macs.to_vec();
    if !is_local(base) && !macs.iter().any(|m| m.here) {
        rows.push(Mac {
            name: "This computer".into(),
            url: format!("http://localhost:{}", port(base)),
            running: 0,
            here: true,
        });
    }
    rows
}

// A line of the status bar's menu of Macs.
#[derive(Debug, Clone, PartialEq)]
pub struct MacLine {
    pub mac: Mac,
    pub note: String,
    // The Mac in use.
    pub on: bool,
}

// The Mac in use, which the server leaves out of its list, and then those of `mac_rows`. `connect` is None until the
// server answered; the Mac then goes by its address.
pub fn mac_lines(base: &str, connect: Option<&Connect>) -> Vec<MacLine> {
    let here = is_local(base);
    let host = base.split("://").nth(1).unwrap_or(base);
    let mine = Mac {
        name: match connect {
            Some(c) => c.hostname.clone(),
            None if here => "This computer".into(),
            None => host.rsplit_once(':').map_or(host, |(h, _)| h).into(),
        },
        url: base.into(),
        running: connect.map_or(0, |c| c.running),
        here,
    };
    let others = mac_rows(base, connect.map_or(&[][..], |c| &c.macs[..]));
    std::iter::once((mine, true))
        .chain(others.into_iter().map(|m| (m, false)))
        .map(|(mac, on)| {
            let note = match mac.running {
                _ if mac.here && mac.name != "This computer" => "This computer".into(),
                0 => String::new(),
                n => format!("{n} running"),
            };
            MacLine { mac, note, on }
        })
        .collect()
}

// The address to save for a picked Mac: this Mac is the empty default.
pub fn saved_mac(mac: &Mac) -> String {
    if mac.here || is_local(&mac.url) {
        String::new()
    } else {
        mac.url.trim_end_matches('/').to_string()
    }
}
