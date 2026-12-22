use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use super::data::{PlanItem, Receipt, Trip};
use super::rules;

fn fixture() -> Value {
    let path = format!("{}/../../shared/fixtures/travel.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn each(list: &str, mut f: impl FnMut(&str, &Value)) {
    let fx = fixture();
    let cases = fx[list].as_array().unwrap();
    assert!(!cases.is_empty(), "{list}");
    for c in cases {
        f(c["name"].as_str().unwrap_or(""), c);
    }
}

fn de<T: DeserializeOwned>(v: &Value) -> T {
    serde_json::from_value(v.clone()).unwrap()
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}

fn ids(trips: &[Trip]) -> Vec<&str> {
    trips.iter().map(|t| t.id.as_str()).collect()
}

#[test]
fn totals_text() {
    each("totals", |n, c| {
        let r: Vec<Receipt> = de(&c["receipts"]);
        assert_eq!(rules::totals_text(&r), s(&c["expected"]), "{n}");
    });
}

#[test]
fn sort_and_split_trips() {
    each("sortTrips", |n, c| {
        let trips: Vec<Trip> = de(&c["trips"]);
        let got = rules::sort_trips(&trips, s(&c["today"]));
        assert_eq!(json!(ids(&got)), c["expected"], "{n}");
    });
    each("splitTrips", |n, c| {
        let trips: Vec<Trip> = de(&c["trips"]);
        let (active, archived) = rules::split_trips(&trips, s(&c["today"]));
        assert_eq!(
            json!([ids(&active), ids(&archived)]),
            json!([c["active"], c["archived"]]),
            "{n}"
        );
    });
}

#[test]
fn trip_state_and_facts() {
    each("tripState", |n, c| {
        let (from, to, today) = (s(&c["trip"]["from"]), s(&c["trip"]["to"]), s(&c["today"]));
        assert_eq!(rules::trip_state(from, to, today), s(&c["state"]), "{n}");
        assert_eq!(rules::trip_state_text(from, to, today), s(&c["text"]), "{n}");
    });
    each("tripFacts", |n, c| {
        let r: Vec<Receipt> = de(&c["receipts"]);
        let got = rules::trip_facts(s(&c["trip"]["from"]), s(&c["trip"]["to"]), &r, s(&c["today"]));
        assert_eq!(serde_json::to_value(got).unwrap(), c["expected"], "{n}");
    });
}

#[test]
fn plan() {
    each("groupPlan", |n, c| {
        let plan: Vec<PlanItem> = de(&c["plan"]);
        let got: Vec<Value> = rules::group_plan(&plan)
            .into_iter()
            .map(|(day, items)| json!({ "day": day, "ids": items.iter().map(|i| &i.id).collect::<Vec<_>>() }))
            .collect();
        assert_eq!(json!(got), c["expected"], "{n}");
    });
    each("nextItem", |n, c| {
        let plan: Vec<PlanItem> = de(&c["plan"]);
        let got = rules::next_item(&plan, s(&c["now"])).map(|i| i.id);
        assert_eq!(json!(got), c["expected"], "{n}");
    });
}

#[test]
fn a_trip_under_way_starts_at_today() {
    let item = |day: &str, start: &str, end: &str| PlanItem {
        day: day.into(),
        start: start.into(),
        end: end.into(),
        ..Default::default()
    };
    let plan = [
        item("2026-05-04", "10:00", "11:00"),
        item("2026-05-05", "22:00", "06:30"),
        item("2026-05-08", "09:00", ""),
    ];
    let at = |now: &str| {
        let (ahead, over) = rules::days_ahead(&plan, now);
        let days = |l: Vec<(String, Vec<PlanItem>)>| l.into_iter().map(|(d, _)| d).collect::<Vec<_>>();
        (days(ahead), days(over))
    };
    let (four, five, eight) = ("2026-05-04", "2026-05-05", "2026-05-08");
    let of = |l: &[&str]| l.iter().map(|d| (*d).to_string()).collect::<Vec<_>>();
    assert_eq!(at("2026-05-04 23:00"), (of(&[four, five, eight]), of(&[])));
    // The night train still runs, and later it is over.
    assert_eq!(at("2026-05-06 05:00"), (of(&[five, eight]), of(&[four])));
    assert_eq!(at("2026-05-06 08:00"), (of(&[eight]), of(&[four, five])));
}

#[test]
fn trip_kind_and_ask() {
    each("tripKind", |n, c| {
        assert_eq!(rules::trip_kind(&de(&c["trip"])), s(&c["expected"]), "{n}");
    });
    each("tripAsk", |n, c| {
        let trip: Trip = de(&c["trip"]);
        let r: Vec<Receipt> = de(&c["receipts"]);
        assert_eq!(rules::trip_ask(&trip, &r, s(&c["home"])), s(&c["expected"]), "{n}");
        let profile = if rules::trip_kind(&trip) == "work" {
            "work"
        } else {
            "personal"
        };
        assert_eq!(profile, s(&c["profile"]), "{n}");
    });
}

#[test]
fn a_trip_form_saves_only_what_was_typed_and_never_over_a_change() {
    let m = |base, typed, now| rules::merged(base, typed, now);
    assert_eq!(m("Lyon", "Paris", "Lyon").as_deref(), Some("Paris"));
    assert_eq!(m("Lyon", "Lyon", "Nice").as_deref(), Some("Nice"));
    assert_eq!(m("Lyon", "Paris", "Nice"), None);
    assert_eq!(m("Lyon", "Paris", "Paris").as_deref(), Some("Paris"));
    assert_eq!(m("2026-01-02", "", "2026-01-02").as_deref(), Some(""));
}
