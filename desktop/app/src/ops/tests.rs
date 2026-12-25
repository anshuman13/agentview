use jiff::tz::TimeZone;
use serde_json::{Value, json};

use super::data::{CheckState, McpRow, PrCheck, PullRequest, UsageReport};
use super::mcp_rules::{self as mcp, Filter, Help, default_labels};
use super::{github, usage};

fn fixture(name: &str) -> Value {
    let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn cases(name: &str) -> Vec<Value> {
    let v = fixture(name).as_array().unwrap().clone();
    assert!(!v.is_empty(), "{name}");
    v
}

fn close(a: f64, b: &Value, n: &str) {
    assert!((a - b.as_f64().unwrap()).abs() < 1e-9, "{n}: {a} vs {b}");
}

#[test]
fn deploy_back_fixture() {
    use super::data::{DeployEnv, DeployRecord};
    use super::deploy::{left_out, put_back};
    let record = |at: &Value| {
        Some(DeployRecord {
            at: at.as_str().unwrap().into(),
            ..Default::default()
        })
    };
    for c in cases("deploy-back") {
        let now = crate::time::parse(c["now"].as_str().unwrap()).unwrap();
        let env = DeployEnv {
            deployed: record(&c["runs"]),
            rollback_to: record(&c["to"]),
            skipped: serde_json::from_value(c["skipped"].clone()).unwrap(),
            ..Default::default()
        };
        assert_eq!(put_back(&env, now).as_deref(), c["button"].as_str(), "{}", c["name"]);
        assert_eq!(left_out(&env, now).unwrap_or_default(), c["note"], "{}", c["name"]);
        let none = DeployEnv {
            rollback_to: None,
            ..env
        };
        assert_eq!(put_back(&none, now), None);
    }
}

#[test]
fn usage_fixture() {
    let fx = fixture("usage");
    let now = fx["now"].as_i64().unwrap();
    let report: UsageReport = serde_json::from_value(fx["report"].clone()).unwrap();
    let expected = fx["expected"].as_array().unwrap();
    assert_eq!(report.accounts.len(), expected.len());
    for (a, e) in report.accounts.iter().zip(expected) {
        let n = a.account.as_str();
        assert_eq!(n, e["account"]);
        let limits: Vec<Value> = usage::limit_rows(a.latest.as_ref(), now)
            .into_iter()
            .map(|r| json!({ "label": r.label, "pct": r.pct as i64, "text": r.text }))
            .collect();
        assert_eq!(Value::from(limits), e["limits"], "{n}");
        let (five, week) = usage::day_peaks(&a.series, now, &TimeZone::UTC);
        for (got, want) in [(five, &e["peaks"]["fiveHour"]), (week, &e["peaks"]["week"])] {
            let want = want.as_array().unwrap();
            assert_eq!(got.len(), want.len(), "{n}");
            for ((day, v), w) in got.iter().zip(want) {
                assert_eq!(day, w["day"].as_str().unwrap(), "{n}");
                close(*v, &w["value"], n);
            }
        }
        let bars = usage::day_bars(&a.days);
        let want = e["bars"].as_array().unwrap();
        assert_eq!(bars.len(), want.len());
        for (b, w) in bars.iter().zip(want) {
            assert_eq!(b.day, w["day"].as_str().unwrap());
            assert_eq!(b.label, w["label"].as_str().unwrap());
            close(b.total, &w["total"], n);
            for (p, wp) in b.parts.iter().zip(w["parts"].as_array().unwrap()) {
                close(*p, wp, n);
            }
        }
        for (k, v) in usage::token_totals(&a.days) {
            assert_eq!(usage::tokens(v), e["totals"][k].as_str().unwrap(), "{n} {k}");
        }
    }
}

#[test]
fn a_limit_says_when_its_pace_fills_it() {
    let hour = 3_600_000;
    // The window began at 0, so it resets after five hours.
    let at = |pct: f64, hours: f64| {
        let now = (hours * hour as f64) as i64;
        usage::full_at(pct, Some(usage::FIVE_HOURS), usage::FIVE_HOURS, now)
    };
    assert_eq!(at(50.0, 2.0), Some(4 * hour));
    // It lasts until the reset, or exactly that long.
    assert_eq!(at(30.0, 2.0), None);
    assert_eq!(at(40.0, 2.0), None);
    // A few minutes say nothing yet, and a full one is full.
    assert_eq!(at(20.0, 0.2), None);
    assert_eq!(at(100.0, 2.0), None);
    assert_eq!(at(0.0, 2.0), None);
    // The reset is past or not known.
    assert_eq!(at(90.0, 6.0), None);
    assert_eq!(usage::full_at(50.0, None, usage::FIVE_HOURS, hour), None);
}

#[test]
fn mcp_groups() {
    let labels = default_labels();
    for c in cases("mcp-groups") {
        let n = c["name"].as_str().unwrap();
        let rows: Vec<McpRow> = serde_json::from_value(c["rows"].clone()).unwrap();
        let query = c["query"].as_str().unwrap_or("");
        let rows: Vec<McpRow> = rows
            .into_iter()
            .filter(|r| mcp::mcp_matches(r, query, &labels))
            .collect();
        let hidden: Vec<String> = serde_json::from_value(c["hidden"].clone()).unwrap_or_default();
        let is_hidden = |r: &McpRow| hidden.contains(&r.name);
        let f = match c.get("filter") {
            Some(f) => Filter {
                show: f["show"].as_str().unwrap().into(),
                place: f["where"].as_str().unwrap().into(),
            },
            None => Filter::default(),
        };
        let menu = mcp::filter_counts(&rows, &f, &is_hidden);
        let f = mcp::valid_filter(&f, &menu);
        let names: Vec<&str> = mcp::mcp_list(&rows, &f, &is_hidden)
            .iter()
            .map(|r| r.name.as_str())
            .collect();
        assert_eq!(Value::from(names), c["expected"], "{n}");
        if let Some(counts) = c.get("counts") {
            assert_eq!(serde_json::to_value(mcp::status_counts(&rows)).unwrap(), *counts, "{n}");
        }
        if let Some(m) = c.get("menu") {
            assert_eq!(serde_json::to_value(&menu).unwrap(), *m, "{n}");
        }
    }
}

#[test]
fn mcp_detail() {
    for c in cases("mcp-detail") {
        let n = c["name"].as_str().unwrap();
        let mut row = c["row"].clone();
        if row["connector"].as_bool() == Some(true) {
            row["connector"] =
                json!({ "id": row["name"], "name": row["name"], "status": "needs-auth", "enabled": false });
        } else if let Some(o) = row.as_object_mut() {
            o.remove("connector");
        }
        let row: McpRow = serde_json::from_value(row).unwrap();
        let got = mcp::detail_state(&row, c["canEdit"] == true, c["connectors"] == true);
        assert_eq!(serde_json::to_value(got).unwrap(), c["expected"], "{n}");
    }
}

#[test]
fn toggle_connector() {
    for c in cases("toggle-connector") {
        let got = mcp::toggle_connector(c["tools"].as_str().unwrap(), c["id"].as_str().unwrap());
        assert_eq!(got, c["expected"].as_str().unwrap(), "{}", c["name"]);
    }
}

// Two repos can have a PR with the same number: the chat must be in the PR list's repository.
#[test]
fn pr_chat_matches_the_repository() {
    let pr = |number: u64, repo: &str| -> PullRequest {
        serde_json::from_value(json!({
            "number": number, "title": "", "author": "", "branch": "", "draft": false, "review": "",
            "checks": "none", "updatedAt": "", "url": "", "repo": repo,
        }))
        .unwrap()
    };
    let live = [("other", 12, "/src/site"), ("mine", 12, "/src/app")];
    let of = |c: &(&str, u64, &str)| (Some(c.1), Some(c.2.to_string()));
    assert_eq!(github::pr_chat(&live, &pr(12, "/src/app"), of).unwrap().0, "mine");
    assert_eq!(github::pr_chat(&live, &pr(12, "/src/site"), of).unwrap().0, "other");
    assert!(github::pr_chat(&live, &pr(7, "/src/app"), of).is_none());
}

// Only the first seven show, so a failed check must not be the eighth.
#[test]
fn failed_checks_come_first() {
    let check = |(name, state): (&str, CheckState)| PrCheck {
        name: name.into(),
        state,
        url: String::new(),
    };
    let checks = [
        ("lint", CheckState::Success),
        ("e2e", CheckState::Pending),
        ("unit", CheckState::Failure),
        ("types", CheckState::Success),
        ("build", CheckState::Failure),
    ];
    let first = github::checks_first(&checks.map(check));
    let names: Vec<&str> = first.iter().map(|k| k.name.as_str()).collect();
    assert_eq!(names, ["unit", "build", "e2e", "lint", "types"]);
}

#[test]
fn mcp_rows_say_what_is_wrong_and_what_helps() {
    let row = |v: Value| serde_json::from_value::<McpRow>(v).unwrap();
    let labels = default_labels();
    let web =
        row(json!({"name": "docs", "status": "connected", "type": "http", "command": "https://mcp.example.com/sse"}));
    let local =
        row(json!({"name": "db_local", "status": "failed", "scope": "project", "error": "\nno such file\nat 1"}));
    let live = row(json!({"name": "beta", "status": "failed", "live": true}));
    let mail = row(json!({"name": "claude.ai Gmail", "status": "needs-auth", "type": "claudeai", "account": "main"}));
    // Claude signs in to this one itself, so nothing here helps.
    let own = row(json!({"name": "wiki", "status": "needs-auth", "scope": "user"}));
    let off = row(json!({"name": "old", "status": "disabled", "scope": "user"}));
    let line = |r: &McpRow| mcp::row_line(r, false, &labels);
    assert_eq!(line(&web), "mcp.example.com");
    assert_eq!(mcp::row_line(&web, true, &labels), "mcp.example.com · Personal");
    assert_eq!(
        (line(&local), mcp::help_of(&local, true)),
        ("no such file".into(), Some(Help::Details))
    );
    assert_eq!(
        (line(&live), mcp::help_of(&live, true)),
        ("Did not connect".into(), Some(Help::Retry))
    );
    assert_eq!(
        (line(&mail), mcp::help_of(&mail, false)),
        ("Not signed in".into(), Some(Help::SignIn("claudeai")))
    );
    assert_eq!((line(&own), mcp::help_of(&own, true)), ("Your servers".into(), None));
    assert_eq!(line(&off), "Disabled · Your servers");
    let rows = [&web, &local, &live, &mail, &own, &off];
    let sections: Vec<(&str, usize)> = mcp::mcp_sections(&rows).iter().map(|(s, l)| (*s, l.len())).collect();
    assert_eq!(sections, [("Needs attention", 3), ("Working", 2), ("Off", 1)]);

    assert_eq!(mcp::group_of(&mail, &Value::Null), "personal");
    assert_eq!(mcp::group_of(&local, &json!({"db": "personal"})), "personal");
    assert_eq!(mcp::group_of(&web, &Value::Null), "work");
}

fn pull(number: u64, mine: bool, asked: bool, checks: &str) -> PullRequest {
    serde_json::from_value(json!({
        "number": number, "title": "", "author": "", "branch": "", "draft": false, "review": "", "checks": checks,
        "updatedAt": "", "url": "", "mine": mine, "reviewRequested": asked,
    }))
    .unwrap()
}

#[test]
fn pull_requests_stand_in_the_groups_that_have_any() {
    let shown = |prs: &[PullRequest]| -> Vec<(&str, Vec<u64>)> {
        let groups = github::groups(prs).into_iter();
        groups
            .map(|(title, list)| (title, list.iter().map(|p| p.number).collect()))
            .collect()
    };
    assert!(shown(&[]).is_empty());
    let mut prs = vec![pull(1, true, false, "none"), pull(3, false, false, "none")];
    let below = [("My pull requests", vec![1]), ("Other open", vec![3])];
    assert_eq!(shown(&prs), below);
    prs.push(pull(2, false, true, "none"));
    let all = [&[("Waiting for my review", vec![2])], &below[..]].concat();
    assert_eq!(shown(&prs), all);
}

#[test]
fn the_pull_request_that_needs_me_most_shows_first() {
    let first = |prs: &[PullRequest]| github::first(prs).map(|p| p.number);
    let mut prs = vec![pull(1, false, false, "failure"), pull(2, false, false, "none")];
    assert_eq!(first(&[]), None);
    assert_eq!(first(&prs), Some(1));
    prs.extend([pull(3, true, false, "success"), pull(4, true, false, "none")]);
    assert_eq!(first(&prs), Some(3));
    prs.extend([pull(5, true, false, "failure"), pull(6, true, false, "failure")]);
    assert_eq!(first(&prs), Some(5));
    prs.extend([pull(7, false, true, "none"), pull(8, false, true, "failure")]);
    assert_eq!(first(&prs), Some(7));
}

// The address of a check comes from whoever reported it.
#[test]
fn a_check_opens_only_a_web_address() {
    let page = "https://github.com/o/r/pull/6/checks";
    let open = |url| github::web_url(url, page.into());
    assert_eq!(open("https://ci.example.com/1"), "https://ci.example.com/1");
    assert_eq!(open("file:///etc/hosts"), page);
    assert_eq!(open(""), page);
}
