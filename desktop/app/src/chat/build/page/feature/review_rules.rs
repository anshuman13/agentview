// How far the review of a feature is, what it left and what can go back after it. The phone has the same in
// ReviewLogic.kt.
use super::rules::{Mark, feature_steps, home_of, only_feature, work_row};
use crate::protocol::{BuildPart, BuildProblem, BuildScreen, BuildState, BuildView, FeatureState};

// A line of the review. task: whose page it opens.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReviewRow {
    pub name: String,
    pub mark: Mark,
    pub word: Option<&'static str>,
    pub task: Option<u32>,
}

// How the check command stands. None in a build without one.
pub fn test_row(view: &BuildView, part: &BuildPart, asks: &[u32]) -> Option<ReviewRow> {
    let check = feature_steps(view, part).rfind(|s| s.kind == "check");
    if check.is_none() && view.check.is_none() {
        return None;
    }
    let (mark, word) = match check {
        None => (Mark::Waiting, None),
        Some(s) if asks.contains(&s.n) || s.state == "blocked" => (Mark::NeedsYou, Some("Needs you")),
        Some(s) if s.state != "done" && view.sum.state == BuildState::Paused => (Mark::Waiting, Some("Paused")),
        Some(s) if s.state != "done" => (Mark::Working, Some("Testing")),
        Some(s) => match s.result.as_deref() {
            Some("failed") => (Mark::Waiting, Some("Failed")),
            Some("none") => (Mark::Waiting, Some("Not run")),
            _ => (Mark::Done, None),
        },
    };
    Some(ReviewRow {
        name: "Integration tests".into(),
        mark,
        word,
        task: None,
    })
}

fn screens_of<'a>(view: &'a BuildView, part: &'a BuildPart) -> impl Iterator<Item = &'a BuildScreen> {
    view.screens.iter().filter(|s| part.screens.contains(&s.id))
}

// Each screen of the feature. The review hands in all of them at its end, so while it runs it looks at each.
pub fn screen_rows(view: &BuildView, part: &BuildPart) -> Vec<ReviewRow> {
    let step = feature_steps(view, part).next_back();
    let looks = view.sum.state == BuildState::Running && step.is_some_and(|s| s.kind == "review" && s.state != "done");
    let rows = screens_of(view, part).map(|s| {
        let (mark, word) = match &s.compared {
            _ if s.back.is_some() => (Mark::Working, Some("Sent back")),
            _ if s.accepted => (Mark::Done, None),
            Some(x) if x.differences.is_empty() => (Mark::Done, None),
            Some(_) => (Mark::Waiting, Some("Not fixed")),
            None if looks => (Mark::Working, Some("Looking")),
            None => (Mark::Waiting, None),
        };
        ReviewRow {
            name: s.name.clone(),
            mark,
            word,
            task: s.tasks.first().copied(),
        }
    });
    rows.collect()
}

pub fn review_text(view: &BuildView, part: &BuildPart) -> String {
    let of = |phone: bool| screens_of(view, part).any(|s| (s.app == "phone") == phone);
    let on = match (of(false), of(true)) {
        (true, true) => Some("the Mac and the phone"),
        (true, false) => Some("the Mac"),
        (false, true) => Some("the phone"),
        (false, false) => None,
    };
    let agent = "an agent that didn\u{2019}t build this";
    let tests = if view.check.is_some() {
        " The full app is compiled once and the integration tests run."
    } else {
        ""
    };
    let looks = match on {
        Some(on) => {
            format!("{agent} uses the app on {on}, in light and dark, and compares each screen with its drawing.")
        }
        None => format!("{agent} reads the changes and tries them."),
    };
    format!("All tasks are built and merged.{tests} Then {looks}")
}

// Those of a feature. The page of a build with one feature has all of them.
pub fn problems_of<'a>(view: &'a BuildView, part: &BuildPart) -> Vec<&'a BuildProblem> {
    let alone = only_feature(view).is_some();
    let own = |p: &&BuildProblem| alone || p.feature.as_ref() == Some(&part.id);
    view.problems.iter().filter(own).collect()
}

pub fn problem_title(p: &BuildProblem) -> String {
    match p.texts.len() {
        _ if !p.serious => "One small thing is not fixed".into(),
        1 => "One thing could not be fixed".into(),
        n => format!("{n} things could not be fixed"),
    }
}

// Work can go back to the build: it was not stopped, and the weekly limit leaves room.
pub fn takes_work(view: &BuildView) -> bool {
    view.sum.state != BuildState::Stopped && view.full.is_none()
}

// The built screens of a finished task that you can send back. None while the review's own problem stands on its page.
pub fn returnable(view: &BuildView, n: u32) -> Vec<&BuildScreen> {
    let task = view.tasks.iter().any(|t| t.n == n);
    let done = task && work_row(view, n, &[]).is_some_and(|r| r.mark == Mark::Done);
    if !done || !takes_work(view) || view.problems.iter().any(|p| p.task == Some(n)) {
        return Vec::new();
    }
    let made = |s: &&BuildScreen| s.tasks.iter().rfind(|t| home_of(view, **t) == **t) == Some(&n);
    let built = |s: &&BuildScreen| s.back.is_none() && (s.real.is_some() || s.compared.is_some());
    view.screens.iter().filter(built).filter(made).collect()
}

// What Open it tells: how to try each feature by its name, and what the build leaves for you.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
#[cfg_attr(test, derive(serde::Deserialize))]
pub struct Tried {
    pub features: Vec<(String, String)>,
    pub left: Vec<String>,
    pub unchecked: Vec<String>,
}

// part: the finished feature it is of, None for the whole build. None when there is nothing to tell.
pub fn tried_of(view: &BuildView, part: Option<&BuildPart>) -> Option<Tried> {
    let done = part.map_or(view.sum.state == BuildState::Done, |p| p.state == FeatureState::Done);
    if !done {
        return None;
    }
    let says = |p: &BuildPart| {
        let end = view.result.as_ref().and_then(|r| r.parts.iter().find(|x| x.id == p.id));
        let told: Vec<String> = end
            .into_iter()
            .flat_map(|x| [&x.now, &x.how])
            .flatten()
            .cloned()
            .collect();
        let told = if told.is_empty() { p.works.clone() } else { told };
        let text = told.join("\n\n");
        (!text.is_empty()).then(|| (p.name.clone(), text))
    };
    let own = part.map_or(view.parts.as_slice(), std::slice::from_ref);
    let features: Vec<_> = own.iter().filter_map(says).collect();
    let whole = part.is_none() || only_feature(view).is_some();
    let end = view.result.as_ref().filter(|_| whole);
    let left = end.into_iter().flat_map(|r| &r.left).filter(|l| l.task.is_none());
    let left: Vec<String> = left
        .map(|l| match l.detail.as_deref() {
            Some(detail) if !detail.is_empty() => format!("{}: {detail}", l.title),
            _ => l.title.clone(),
        })
        .collect();
    let unchecked = end.map(|r| r.unchecked.clone()).unwrap_or_default();
    (!features.is_empty() || !left.is_empty()).then_some(Tried {
        features,
        left,
        unchecked,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // The mark and word of a row.
    type Line = (String, Option<String>);

    fn line(row: &ReviewRow) -> Line {
        let mark = match row.mark {
            Mark::Waiting => "waiting",
            Mark::Working => "working",
            Mark::Planning => "planning",
            Mark::NeedsYou => "needs",
            Mark::NotBuilt => "out",
            Mark::Done => "done",
        };
        (mark.to_owned(), row.word.map(str::to_owned))
    }

    // The phone reads the same list. Each case is about the first feature of the build and its task 1.
    #[test]
    fn the_review_of_a_feature_and_what_it_leaves() {
        #[derive(serde::Deserialize)]
        struct Case {
            name: String,
            build: BuildView,
            #[serde(default)]
            asks: Vec<u32>,
            text: String,
            tests: Option<Line>,
            screens: Vec<Line>,
            returns: Vec<String>,
            problems: Vec<String>,
            tried: Option<Tried>,
            whole: Option<Tried>,
        }
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/build-review.json");
        let cases: Vec<Case> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in cases {
            let (view, part) = (&c.build, &c.build.parts[0]);
            assert_eq!(review_text(view, part), c.text, "{}", c.name);
            assert_eq!(test_row(view, part, &c.asks).as_ref().map(line), c.tests, "{}", c.name);
            let rows: Vec<_> = screen_rows(view, part).iter().map(line).collect();
            assert_eq!(rows, c.screens, "{}", c.name);
            let back: Vec<_> = returnable(view, 1).iter().map(|s| s.id.clone()).collect();
            assert_eq!(back, c.returns, "{}", c.name);
            let titles: Vec<_> = problems_of(view, part).into_iter().map(problem_title).collect();
            assert_eq!(titles, c.problems, "{}", c.name);
            assert_eq!(tried_of(view, Some(part)), c.tried, "{}", c.name);
            assert_eq!(tried_of(view, None), c.whole, "{}", c.name);
        }
    }
}
