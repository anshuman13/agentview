use super::GROUPS;
use super::accounts::looks;
use super::data::{ClaudeAccount, Connect, Mac, ProviderOption, RouterCatalog, RouterModel, RouterView};
use super::prefs::Prefs;
use super::rules::{choice, current_provider, found, mac_lines, mac_rows, router_detail, saved_mac, suggestions};

fn model(id: &str, billing: &str) -> RouterModel {
    RouterModel {
        id: id.into(),
        billing: billing.into(),
        context: Some(128000),
        tools: true,
    }
}

fn view() -> RouterView {
    RouterView {
        has_key: true,
        favorites: vec!["b/fav".into()],
        selection: None,
        catalog: RouterCatalog {
            stale: false,
            models: vec![
                model("a/free:free", "free"),
                model("a/paid", "paid"),
                model("b/fav", "paid"),
            ],
        },
    }
}

#[test]
fn prefs_fall_back_per_value() {
    let p = Prefs::parse(r#"{"theme":"pink","codeFontSize":40,"tabSize":4,"wordWrap":true,"mac":"ftp://x"}"#);
    assert_eq!(p.theme, "system");
    assert_eq!(p.code_font_size, 13);
    assert_eq!(p.tab_size, 4);
    assert!(p.word_wrap);
    assert_eq!(p.mac, "");
    assert_eq!(Prefs::parse("not json"), Prefs::default());
    assert_eq!(Prefs::parse(r#"{"theme":"dark"}"#).dark(), Some(true));
}

#[test]
fn a_setting_is_found_by_its_name_before_its_group() {
    let names = |query: &str| found(query).into_iter().map(|(_, name)| name).collect::<Vec<_>>();
    assert_eq!(names("WRAP"), ["Word wrap"]);
    assert_eq!(names("size tab"), ["Tab size"]);
    // "mac" names two settings, and the group of one of them.
    assert_eq!(names("mac"), ["Mac in use", "Mac name"]);
    assert_eq!(names("models codex"), ["Codex"]);
    assert_eq!(names("tools"), ["MCP servers", "Design system"]);
    assert!(names("nothing like it").is_empty());
    assert!(found("").iter().all(|(group, _)| GROUPS.contains(group)));
}

#[test]
fn router_choice_bills_and_blocks() {
    let v = view();
    let free = choice(Some(&v), "a/free:free", false);
    assert_eq!((free.billing, free.valid, free.blocked), ("free", true, false));
    let unknown = choice(Some(&v), "x/other:free", false);
    assert_eq!((unknown.billing, unknown.blocked), ("manual", true));
    assert!(!choice(Some(&v), "x/other", false).blocked);
    assert!(choice(Some(&v), "x/other", true).blocked);
    assert!(!choice(Some(&v), "no slash", false).valid);
    assert!(choice(None, "a/paid", false).blocked);
    assert!(choice(Some(&v), "b/fav", false).favorite);
    let mut stale = view();
    stale.catalog.stale = true;
    assert!(choice(Some(&stale), "a/paid", false).blocked);
}

#[test]
fn router_suggestions_and_detail() {
    assert_eq!(suggestions(&view(), "a/"), vec!["a/free:free", "a/paid"]);
    assert_eq!(suggestions(&view(), ""), vec!["b/fav", "a/free:free", "a/paid"]);
    assert_eq!(suggestions(&view(), "a/paid"), Vec::<String>::new());
    assert_eq!(
        router_detail("unknown", true, None),
        "Unverified, charges possible · Chat only · Context unknown"
    );
    assert_eq!(router_detail("paid", true, Some(8)), "Paid · Tools · Context 8");
}

#[test]
fn an_account_row_says_who_and_what_its_button_does() {
    let a = |state: &str, email: Option<&str>| ClaudeAccount {
        state: state.into(),
        email: email.map(Into::into),
        org: email.map(|_| "Example Ltd".into()),
        ..ClaudeAccount::default()
    };
    let sam = Some("sam@example.com");
    let look = |state, email| looks(&a(state, email));
    assert_eq!(
        look("in", sam),
        ("sam@example.com · Example Ltd".into(), "Switch account")
    );
    assert_eq!(look("in", None), ("Signed in".into(), "Switch account"));
    assert_eq!(
        look("lost", sam),
        ("Signed out · sam@example.com · Example Ltd".into(), "Sign in")
    );
    assert_eq!(look("none", None), ("Not signed in".into(), "Sign in"));
}

#[test]
fn new_chats_provider() {
    let p = |id: &str, enabled| ProviderOption {
        id: id.into(),
        label: id.into(),
        enabled,
        note: None,
    };
    let list = [p("claude", true), p("openrouter", false), p("codex", true)];
    assert_eq!(current_provider(&list, Some("codex")).unwrap().id, "codex");
    assert_eq!(current_provider(&list, Some("openrouter")).unwrap().id, "claude");
    assert!(current_provider(&[], None).is_none());
}

#[test]
fn this_computer_row() {
    let other = Mac {
        name: "studio".into(),
        url: "http://100.1.2.3:7777".into(),
        running: 1,
        here: false,
    };
    assert_eq!(mac_rows("http://127.0.0.1:7777", std::slice::from_ref(&other)).len(), 1);
    let rows = mac_rows("http://studio.netbird.cloud:7777", std::slice::from_ref(&other));
    assert_eq!(rows[1].name, "This computer");
    assert_eq!(rows[1].url, "http://localhost:7777");
    assert_eq!(saved_mac(&rows[1]), "");
    assert_eq!(saved_mac(&other), "http://100.1.2.3:7777");
}

#[test]
fn the_menu_of_macs_has_the_one_in_use_first() {
    let mac = |name: &str, running, here| Mac {
        name: name.into(),
        url: format!("http://{name}.example:7777"),
        running,
        here,
    };
    let lines = |base: &str, connect: Option<&Connect>| -> Vec<(String, String, bool)> {
        let all = mac_lines(base, connect).into_iter();
        all.map(|l| (l.mac.name, l.note, l.on)).collect()
    };
    let line = |name: &str, note: &str, on| (name.to_owned(), note.to_owned(), on);
    let studio = Connect {
        hostname: "Studio".into(),
        running: 2,
        macs: vec![mac("Laptop", 0, true), mac("Mini", 0, false)],
        netbird: None,
    };
    assert_eq!(
        lines("http://studio.example:7777", Some(&studio)),
        [
            line("Studio", "2 running", true),
            line("Laptop", "This computer", false),
            line("Mini", "", false),
        ]
    );
    assert_eq!(
        lines("http://127.0.0.1:7777", Some(&Connect { macs: vec![], ..studio })),
        [line("Studio", "This computer", true)]
    );
    // A Mac that never answered leaves the way back.
    assert_eq!(
        lines("http://studio.example:7777", None),
        [line("studio.example", "", true), line("This computer", "", false)]
    );
    assert_eq!(lines("http://localhost:7777", None), [line("This computer", "", true)]);
}

#[test]
fn a_saved_look_that_no_theme_has_gives_ink() {
    let id = |look: &str| Prefs::parse(&format!(r#"{{"look":"{look}"}}"#)).theme().id();
    assert_eq!([id("teal"), id(""), id("mekk")], ["teal", "ink", "ink"]);
}
