// What stands on the page of a plan, and where you are on it. The phone has the same in PlanLogic.kt.
use crate::protocol::{BuildPlan, DesignVersion, NightQuestion, PlanPart, PlanScreen, PlanTask};

// What you opened over the page, the last one on top.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Opened {
    // By the id of its part.
    Feature(String),
    // By its place.
    Task(u32),
    // By the id of its screen.
    Picture(String),
}

// A feature is a part of the plan.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum At<'a> {
    // The list of a plan with several.
    Features,
    Feature(&'a PlanPart),
    Task(&'a PlanPart, &'a PlanTask),
    Picture(&'a PlanPart, &'a PlanScreen),
}

fn find<'a>(plan: &'a BuildPlan, opened: &Opened) -> Option<At<'a>> {
    plan.parts.iter().find_map(|part| match opened {
        Opened::Feature(id) => (part.id == *id).then_some(At::Feature(part)),
        Opened::Task(n) => part.tasks.iter().find(|t| t.n == *n).map(|t| At::Task(part, t)),
        Opened::Picture(id) => part.screens.iter().find(|s| s.id == *id).map(|s| At::Picture(part, s)),
    })
}

// What is opened as far as the plan still has it, since the chat can write the plan again.
pub fn there<'a>(plan: &BuildPlan, opened: &'a [Opened]) -> &'a [Opened] {
    let n = opened.iter().take_while(|o| find(plan, o).is_some()).count();
    &opened[..n]
}

// A plan with one feature opens on it.
pub fn at<'a>(plan: &'a BuildPlan, opened: &[Opened]) -> At<'a> {
    let top = || match plan.parts.as_slice() {
        [one] => At::Feature(one),
        _ => At::Features,
    };
    let last = there(plan, opened).last().and_then(|o| find(plan, o));
    last.unwrap_or_else(top)
}

// The only feature has the name of the plan.
pub fn feature_name<'a>(plan: &'a BuildPlan, part: &'a PlanPart) -> &'a str {
    if plan.parts.len() == 1 { &plan.title } else { &part.name }
}

// The name of the page under the one on show, none on the first page.
pub fn back_to<'a>(plan: &'a BuildPlan, opened: &[Opened]) -> Option<&'a str> {
    let (_, under) = there(plan, opened).split_last()?;
    Some(match at(plan, under) {
        At::Features => plan.title.as_str(),
        At::Feature(part) => feature_name(plan, part),
        At::Task(_, task) => &task.name,
        At::Picture(_, screen) => &screen.name,
    })
}

// In the order they are built.
pub fn tasks_of(parts: &[PlanPart]) -> Vec<&PlanTask> {
    let mut tasks: Vec<_> = parts.iter().flat_map(|p| &p.tasks).collect();
    tasks.sort_by_key(|t| t.n);
    tasks
}

// The drawing of a screen in the plan. One that cannot be shown does not count.
pub fn version_of(s: &PlanScreen) -> Option<&DesignVersion> {
    s.versions
        .iter()
        .find(|v| Some(v.version) == s.version && v.problem.is_none())
}

// What a question before the night is about: a question names its feature where there are several, the rest its task.
pub fn asked_by<'a>(plan: &'a BuildPlan, q: &NightQuestion) -> &'a str {
    let part = plan.parts.iter().find(|p| Some(&p.id) == q.part.as_ref());
    let part = part.filter(|_| q.kind == "question" && plan.parts.len() > 1);
    let task = || plan.parts.iter().flat_map(|p| &p.tasks).find(|t| Some(t.n) == q.task);
    let name = part.map(|p| p.name.as_str());
    name.or_else(|| Some(task()?.name.as_str())).unwrap_or_default()
}

// A line under How it behaves.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Behaviour {
    pub label: Option<&'static str>,
    pub text: String,
    // What the agent decided by itself, so you may want another.
    pub decision: Option<String>,
}

pub fn sentence(text: &str) -> String {
    let text = text.trim();
    if text.is_empty() || text.ends_with(['.', '!', '?']) {
        text.to_owned()
    } else {
        format!("{text}.")
    }
}

pub fn behaviours(plan: &BuildPlan) -> Vec<Behaviour> {
    let line = |label, text| Behaviour {
        label,
        text,
        decision: None,
    };
    // Each of several features says it on its own page.
    let notice = match plan.parts.as_slice() {
        [one] => sentence(&one.notice),
        _ => String::new(),
    };
    let decisions = plan.decisions.iter().map(|d| {
        let words = [sentence(&d.what), sentence(&d.why)];
        Behaviour {
            label: None,
            text: words.join(" ").trim().to_owned(),
            decision: Some(d.what.clone()),
        }
    });
    let note = plan.note.clone().map(|n| line(Some("Good to know"), n));
    let rest = (!plan.untouched.is_empty()).then(|| line(Some("Not touched"), plan.untouched.join(", ")));
    let first = (!notice.is_empty()).then(|| line(None, notice));
    first.into_iter().chain(decisions).chain(note).chain(rest).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn part(id: &str, screens: &[&str], tasks: &[u32]) -> PlanPart {
        PlanPart {
            id: id.into(),
            name: format!("Part {id}"),
            screens: screens
                .iter()
                .map(|s| PlanScreen {
                    id: (*s).into(),
                    name: format!("Screen {s}"),
                    ..Default::default()
                })
                .collect(),
            tasks: tasks
                .iter()
                .map(|n| PlanTask {
                    n: *n,
                    name: format!("Task {n}"),
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        }
    }

    fn plan(parts: Vec<PlanPart>) -> BuildPlan {
        BuildPlan {
            title: "Refunds".into(),
            parts,
            ..Default::default()
        }
    }

    #[test]
    fn a_plan_with_one_feature_opens_on_it() {
        let one = plan(vec![part("list", &[], &[])]);
        assert_eq!(at(&one, &[]), At::Feature(&one.parts[0]));
        let two = plan(vec![part("list", &[], &[]), part("form", &[], &[])]);
        assert_eq!(at(&two, &[]), At::Features);
        assert_eq!(at(&two, &[Opened::Feature("form".into())]), At::Feature(&two.parts[1]));
    }

    #[test]
    fn a_question_before_the_night_names_its_feature_and_a_command_its_task() {
        let two = plan(vec![part("list", &[], &[1]), part("form", &[], &[2])]);
        let q = |kind: &str, task| NightQuestion {
            kind: kind.into(),
            task,
            part: task.map(|_| "form".into()),
            ..Default::default()
        };
        assert_eq!(asked_by(&two, &q("question", Some(2))), "Part form");
        assert_eq!(asked_by(&two, &q("command", Some(2))), "Task 2");
        assert_eq!(asked_by(&two, &q("check", None)), "");
        let one = plan(vec![part("form", &[], &[2])]);
        assert_eq!(asked_by(&one, &q("question", Some(2))), "Task 2");
    }

    #[test]
    fn what_was_opened_goes_once_the_plan_has_it_no_more() {
        let opened = [Opened::Task(2), Opened::Picture("page".into())];
        let whole = plan(vec![part("list", &["page"], &[1, 2])]);
        assert_eq!(
            at(&whole, &opened),
            At::Picture(&whole.parts[0], &whole.parts[0].screens[0])
        );
        let undrawn = plan(vec![part("list", &[], &[1, 2])]);
        assert_eq!(
            at(&undrawn, &opened),
            At::Task(&undrawn.parts[0], &undrawn.parts[0].tasks[1])
        );
        // What stood over a page that is gone goes with it.
        let fewer = plan(vec![part("list", &["page"], &[1])]);
        assert_eq!(at(&fewer, &opened), At::Feature(&fewer.parts[0]));
    }

    #[test]
    fn the_way_back_names_the_page_under_it() {
        let one = plan(vec![part("list", &["page"], &[1])]);
        let picture = Opened::Picture("page".into());
        assert_eq!(back_to(&one, &[]), None);
        assert_eq!(back_to(&one, &[Opened::Task(1)]), Some("Refunds"));
        assert_eq!(back_to(&one, &[Opened::Task(1), picture]), Some("Task 1"));
        let two = plan(vec![part("list", &[], &[1]), part("form", &[], &[2])]);
        let form = Opened::Feature("form".into());
        assert_eq!(back_to(&two, std::slice::from_ref(&form)), Some("Refunds"));
        assert_eq!(back_to(&two, &[form, Opened::Task(2)]), Some("Part form"));
    }

    #[test]
    fn tasks_stand_in_the_order_they_are_built() {
        let two = plan(vec![part("list", &[], &[3, 1]), part("form", &[], &[2])]);
        let order: Vec<u32> = tasks_of(&two.parts).iter().map(|t| t.n).collect();
        assert_eq!(order, [1, 2, 3]);
    }

    #[test]
    fn a_drawing_that_cannot_be_shown_does_not_count() {
        let version = |version, problem: Option<&str>| DesignVersion {
            version,
            problem: problem.map(str::to_owned),
            ..Default::default()
        };
        let mut screen = PlanScreen {
            version: Some(2),
            versions: vec![version(1, None), version(2, None)],
            ..Default::default()
        };
        assert_eq!(version_of(&screen).map(|v| v.version), Some(2));
        screen.versions[1] = version(2, Some("It is gone"));
        assert_eq!(version_of(&screen), None);
    }

    // The phone reads the same list.
    #[test]
    fn every_decision_stands_with_its_reason() {
        #[derive(serde::Deserialize)]
        struct Line {
            label: Option<String>,
            text: String,
            decision: Option<String>,
        }
        #[derive(serde::Deserialize)]
        struct Case {
            name: String,
            plan: BuildPlan,
            expected: Vec<Line>,
        }
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/plan-behaves.json");
        let cases: Vec<Case> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in cases {
            let got: Vec<_> = behaviours(&c.plan)
                .into_iter()
                .map(|b| (b.label.map(str::to_owned), b.text, b.decision))
                .collect();
            let want: Vec<_> = c.expected.into_iter().map(|l| (l.label, l.text, l.decision)).collect();
            assert_eq!(got, want, "{}", c.name);
        }
    }
}
