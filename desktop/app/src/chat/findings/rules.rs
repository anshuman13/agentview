// What a review found as a list you step through, the most serious first as the server orders it. The phone has the same
// rules in chat/findings/FindingSteps.kt (`shared/fixtures/findings.json`).
use crate::protocol::{Finding, ReviewFindings};

// `findingKey` of the server, which counts in UTF-16 units.
pub fn key(f: &Finding) -> String {
    let short: Vec<u16> = f.summary.encode_utf16().take(60).collect();
    format!("{}:{}:{}", f.file, f.line, String::from_utf16_lossy(&short))
}

pub fn weight(f: &Finding) -> &'static str {
    match f.weight.as_deref() {
        Some("serious") => "Serious",
        _ => "Small",
    }
}

pub fn file(f: &Finding) -> &str {
    f.file.rsplit('/').next().unwrap_or_default()
}

// The one to answer after `at`, else the first of the others.
pub fn next<'a>(open: &'a [Finding], at: &str) -> Option<&'a Finding> {
    match open.iter().position(|f| key(f) == at) {
        None => open.first(),
        Some(i) => open.get(i + 1).or_else(|| open.first().filter(|_| i > 0)),
    }
}

// Over the box, None when none wait.
pub fn line(review: &ReviewFindings) -> Option<String> {
    let n = review.findings.len();
    let s = if n == 1 { "" } else { "s" };
    match (n, review.done) {
        (0, _) => None,
        (_, 0) => Some(format!("The review found {n} thing{s}")),
        _ => Some(format!("{n} finding{s} {} left", if n == 1 { "is" } else { "are" })),
    }
}

pub fn none(done: usize) -> &'static str {
    match done {
        0 => "The review found nothing",
        _ => "No findings are left",
    }
}

pub fn found<'a>(open: &'a [Finding], query: &str) -> Vec<&'a Finding> {
    let query = query.to_lowercase();
    let has = |f: &&Finding| {
        let failure = f.failure.as_deref().unwrap_or_default();
        let text = format!("{} {} {failure}", f.summary, f.file).to_lowercase();
        query.split_whitespace().all(|w| text.contains(w))
    };
    open.iter().filter(has).collect()
}

#[cfg(test)]
mod tests {
    use core::prelude::v1::test;

    use serde_json::{Value, json};

    use super::*;

    fn cases() -> Value {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/findings.json");
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    fn named(names: &Value) -> Vec<Finding> {
        let one = |n: &Value| serde_json::from_value(json!({ "summary": n })).unwrap();
        names.as_array().unwrap().iter().map(one).collect()
    }

    #[test]
    fn the_steps_and_words_follow_the_shared_cases() {
        let cases = cases();
        let all = |k: &str| cases[k].as_array().unwrap().clone();
        for c in all("steps") {
            let at = key(&named(&json!([c["at"]]))[0]);
            let open = named(&c["open"]);
            assert_eq!(json!(next(&open, &at).map(|f| &f.summary)), c["next"], "{}", c["name"]);
        }
        let count = |v: &Value| v.as_u64().unwrap() as usize;
        for c in all("lines") {
            let findings = vec![Finding::default(); count(&c["open"])];
            let done = count(&c["done"]);
            assert_eq!(
                json!(line(&ReviewFindings {
                    findings,
                    done,
                    ..Default::default()
                })),
                c["line"]
            );
        }
        for c in all("empty") {
            assert_eq!(json!(none(count(&c["done"]))), c["line"]);
        }
        let some: Vec<Finding> = serde_json::from_value(cases["findIn"].clone()).unwrap();
        for c in all("find") {
            let got = found(&some, c["query"].as_str().unwrap());
            let got: Vec<&String> = got.iter().map(|f| &f.summary).collect();
            assert_eq!(json!(got), c["found"], "{}", c["query"]);
        }
    }

    #[test]
    fn sixty_findings_are_answered_one_by_one() {
        let order = named(&cases()["order"]);
        let (mut open, mut seen) = (order.clone(), vec![]);
        let mut at = open.first().cloned();
        while let Some(f) = at {
            at = next(&open, &key(&f)).cloned();
            open.retain(|o| o != &f);
            seen.push(f);
        }
        assert_eq!(seen, order);
    }
}
