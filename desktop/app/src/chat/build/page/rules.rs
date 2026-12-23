// What the build page shows by itself, how it shares the room with the conversation and what its header says.
use crate::chat::running::rules::time;
use crate::chat::transcript::rows::step_label;
use crate::format::plural;
use crate::protocol::{
    BeforePicture, BuildPlan, BuildScreen, BuildState, BuildSummary, BuildView, BuiltPicture, ChatEvent, TaskState,
};

// The narrowest page beside the conversation, and the conversation's own widths.
const PAGE_MIN: f32 = 480.;
const TALK_MIN: f32 = 350.;
const TALK_MAX: f32 = 460.;

// What of the chat's room the page takes.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Layout {
    // The conversation is covered: by a task or the history, or because only one of them fits.
    Alone,
    // The conversation stands at the right, this wide.
    Beside(f32),
    // Only the conversation, with a way back to the page.
    Talk,
}

// How wide the conversation is beside the page, none when only one of them fits.
pub fn talk_width(room: f32) -> Option<f32> {
    (room >= PAGE_MIN + TALK_MIN).then(|| (room / 3.).clamp(TALK_MIN, TALK_MAX))
}

// covered: a task or the history is open. talk: a narrow window shows the conversation.
pub fn layout(room: f32, covered: bool, talk: bool) -> Layout {
    match talk_width(room) {
        Some(_) if covered => Layout::Alone,
        Some(w) => Layout::Beside(w),
        None if talk => Layout::Talk,
        None => Layout::Alone,
    }
}

// What you chose in the switch, by the build's id.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Pick {
    Plan,
    Build(String),
}

pub fn over(state: BuildState) -> bool {
    matches!(state, BuildState::Done | BuildState::Stopped)
}

pub fn runs(state: BuildState) -> bool {
    matches!(state, BuildState::Running | BuildState::Pausing)
}

// Whether the plan is on show: the one you chose, else one that waits for Build all, unless the build needs you.
pub fn plan_first(pick: Option<&Pick>, plan: Option<&BuildPlan>, view: Option<&BuildView>) -> bool {
    let Some(plan) = plan else { return false };
    let Some(view) = view else { return true };
    match pick {
        Some(Pick::Plan) => true,
        Some(Pick::Build(_)) => false,
        None => !plan.started && !view.sum.needs_you,
    }
}

// One line of the switch between the builds of a chat.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub pick: Pick,
    pub title: String,
    // "Plan", "3 of 8", "Done" or "Needs you".
    pub word: String,
    pub on: bool,
}

// The builds, oldest first, and then a plan that has not started. Empty when there is nothing to choose.
pub fn entries(plan: Option<&BuildPlan>, view: Option<&BuildView>, plan_on: bool) -> Vec<Entry> {
    let on = view.map(|v| v.sum.id.as_str());
    let builds = view.iter().flat_map(|v| &v.builds).map(|b| Entry {
        pick: Pick::Build(b.id.clone()),
        title: b.title.clone(),
        word: match b.state {
            _ if b.needs_you => "Needs you".into(),
            BuildState::Running | BuildState::Pausing | BuildState::Unknown => format!("{} of {}", b.done, b.total),
            state => state_word(state).into(),
        },
        on: !plan_on && on == Some(b.id.as_str()),
    });
    let plan = plan.filter(|p| !p.started).map(|p| Entry {
        pick: Pick::Plan,
        title: p.title.clone(),
        word: "Plan".into(),
        on: plan_on,
    });
    let all: Vec<Entry> = builds.chain(plan).collect();
    if all.len() > 1 { all } else { Vec::new() }
}

pub fn state_word(state: BuildState) -> &'static str {
    match state {
        BuildState::Waiting => "Waiting",
        BuildState::Running => "Running",
        BuildState::Pausing => "Pausing",
        BuildState::Paused => "Paused",
        BuildState::Stopped => "Stopped",
        BuildState::Done => "Done",
        BuildState::Unknown => "Build",
    }
}

// How long the build has run.
pub fn took(b: &BuildSummary, now: i64) -> String {
    time(b.ended_at.unwrap_or(now) - b.started_at)
}

// Beside the title: "Running" and "· 7 of 12 · 48m".
pub fn stand(b: &BuildSummary, now: i64) -> (&'static str, String) {
    let word = if b.needs_you { "Needs you" } else { state_word(b.state) };
    let tally = format!("· {} of {}", b.done, b.total);
    if b.state == BuildState::Waiting || b.started_at == 0 {
        return (word, tally);
    }
    (word, format!("{tally} · {}", took(b, now)))
}

pub fn plan_stand(p: &BuildPlan) -> String {
    let parts = plural(p.parts.len(), "part");
    format!("· {parts}, {}", plural(p.tasks as usize, "task"))
}

// The commit the build started from: the parent of the first commit of the task that started first.
pub fn base(view: &BuildView) -> Option<String> {
    let built = view.tasks.iter().filter(|t| !t.commits.is_empty());
    let first = built.min_by_key(|t| t.tries.first().map_or(i64::MAX, |x| x.start))?;
    Some(format!("{}^", first.commits.first()?))
}

// The newest tool step in a task's log, "Editing form.tsx".
pub fn last_step(events: &[ChatEvent], cwd: &str) -> Option<String> {
    events.iter().rev().find_map(|e| match e {
        ChatEvent::ToolUse {
            name, input, summary, ..
        } => {
            let (tool, object) = step_label(name, input, summary, cwd);
            let does = match tool.as_str() {
                // Its description says it, "Run the tests".
                "Bash" if !object.is_empty() => return Some(object),
                "Read" => "Reading",
                "Edit" | "MultiEdit" | "NotebookEdit" => "Editing",
                "Write" => "Writing",
                "Grep" | "Glob" => "Searching for",
                other => other,
            };
            Some(format!("{does} {object}").trim_end().to_owned())
        }
        _ => None,
    })
}

// Every task that changes the screen is done, or its pictures were compared.
pub fn is_finished(view: &BuildView, s: &BuildScreen) -> bool {
    let done = |n: &u32| view.tasks.iter().any(|t| t.n == *n && t.state == TaskState::Done);
    s.compared.is_some() || s.tasks.iter().all(done)
}

// The built picture of a state in the window's theme, else in the other one, else of another state.
pub fn built<'a>(pictures: &'a [BuiltPicture], state: &str, theme: &str) -> Option<&'a BuiltPicture> {
    let own = |p: &&BuiltPicture| p.state == state;
    pictures
        .iter()
        .filter(own)
        .find(|p| p.theme == theme)
        .or_else(|| pictures.iter().find(own))
        .or_else(|| pictures.iter().find(|p| p.theme == theme))
        .or(pictures.first())
}

pub fn before<'a>(pictures: &'a [BeforePicture], theme: &str) -> Option<&'a BeforePicture> {
    pictures.iter().find(|p| p.theme == theme).or(pictures.first())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::{BuildTask, BuildTry};

    fn view(state: BuildState) -> BuildView {
        let sum = BuildSummary {
            id: "r1".into(),
            title: "Refunds".into(),
            state,
            ..Default::default()
        };
        BuildView {
            builds: vec![sum.clone()],
            sum,
            ..Default::default()
        }
    }

    #[test]
    fn a_plan_that_waits_shows_before_a_build() {
        let plan = BuildPlan::default();
        let first = |pick: Option<&Pick>, state| plan_first(pick, Some(&plan), Some(&view(state)));
        assert!(plan_first(None, Some(&plan), None));
        assert!(first(None, BuildState::Running));
        assert!(first(None, BuildState::Done));
        assert!(first(Some(&Pick::Plan), BuildState::Running));
        assert!(!first(Some(&Pick::Build("r1".into())), BuildState::Done));
        // The plan of the build that ended.
        let started = BuildPlan {
            started: true,
            ..plan.clone()
        };
        assert!(!plan_first(None, Some(&started), Some(&view(BuildState::Done))));
    }

    // The phone reads the same list.
    #[test]
    fn the_plan_or_the_build_is_first_as_on_the_phone() {
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Built {
            state: BuildState,
            needs_you: bool,
        }
        #[derive(serde::Deserialize)]
        struct Case {
            name: String,
            plan: Option<String>,
            build: Option<Built>,
            pick: Option<String>,
            expected: String,
        }
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/build-first.json");
        let cases: Vec<Case> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in cases {
            let plan = c.plan.map(|p| BuildPlan {
                started: p == "started",
                ..Default::default()
            });
            let built = c.build.map(|b| {
                let mut v = view(b.state);
                v.sum.needs_you = b.needs_you;
                v
            });
            let pick = c.pick.map(|p| {
                if p == "plan" {
                    Pick::Plan
                } else {
                    Pick::Build("r1".into())
                }
            });
            let first = plan_first(pick.as_ref(), plan.as_ref(), built.as_ref());
            assert_eq!(if first { "plan" } else { "build" }, c.expected, "{}", c.name);
        }
    }

    #[test]
    fn the_changes_of_a_build_start_before_its_first_commit() {
        let task = |n: u32, start: i64, commits: &[&str]| BuildTask {
            n,
            commits: commits.iter().map(|c| (*c).to_owned()).collect(),
            tries: vec![BuildTry {
                start,
                ..Default::default()
            }],
            ..Default::default()
        };
        let mut v = view(BuildState::Done);
        assert_eq!(base(&v), None);
        v.tasks = vec![task(1, 30, &["c"]), task(2, 10, &["a", "b"]), task(3, 5, &[])];
        assert_eq!(base(&v).as_deref(), Some("a^"));
    }

    #[test]
    fn the_switch_needs_two_to_choose_from() {
        let v = view(BuildState::Done);
        assert!(entries(None, Some(&v), false).is_empty());
        let all = entries(Some(&BuildPlan::default()), Some(&v), true);
        assert_eq!(all.iter().map(|e| e.on).collect::<Vec<_>>(), [false, true]);
    }

    #[test]
    fn a_narrow_window_shows_the_page_or_the_conversation() {
        assert_eq!(layout(829., false, false), Layout::Alone);
        assert_eq!(layout(829., false, true), Layout::Talk);
        assert_eq!(layout(1200., false, true), Layout::Beside(400.));
        assert_eq!(layout(1200., true, false), Layout::Alone);
    }
}
