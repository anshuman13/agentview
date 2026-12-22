// What a task card and the line over the lanes say.
use crate::protocol::{BuildFlow, FlowLane, FlowState, FlowStep, FlowTask};

pub const STEPS: [FlowStep; 4] = [FlowStep::Build, FlowStep::Test, FlowStep::Evaluate, FlowStep::Merge];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mark {
    Done,
    Now,
    Open,
}

// The muted line under a card's title, empty for a task that waits.
pub fn line(t: &FlowTask) -> String {
    match t.state {
        FlowState::Merged => merged(t),
        FlowState::Working => {
            let agent = t.agent.as_deref().unwrap_or("Agent");
            t.step.map_or_else(|| agent.to_owned(), |s| format!("{agent} · {s:?}"))
        }
        FlowState::Started => "Started, no agent on it now".into(),
        FlowState::Built => "Built, next to test".into(),
        FlowState::Blocked => t.why.clone().unwrap_or_default(),
        FlowState::Waiting => String::new(),
    }
}

// "✓ Merged · 1a2b3c4 and 1 more", or why there is no commit.
fn merged(t: &FlowTask) -> String {
    match (t.commits.as_slice(), &t.no_commit) {
        ([], None) => "✓ Merged".into(),
        ([], Some(why)) => format!("✓ No commit: {why}"),
        ([c], _) => format!("✓ Merged · {}", c.hash),
        ([c, rest @ ..], _) => format!("✓ Merged · {} and {} more", c.hash, rest.len()),
    }
}

// The commits one per line, for the card's tooltip.
pub fn commits(t: &FlowTask) -> String {
    let lines: Vec<String> = t.commits.iter().map(|c| format!("{} {}", c.hash, c.subject)).collect();
    lines.join("\n")
}

// The four steps, only for a task whose step was reported.
pub fn marks(t: &FlowTask) -> Option<[Mark; 4]> {
    if t.state == FlowState::Built {
        return Some([Mark::Done, Mark::Open, Mark::Open, Mark::Open]);
    }
    let now = t.step? as usize;
    Some(STEPS.map(|s| match (s as usize).cmp(&now) {
        std::cmp::Ordering::Less => Mark::Done,
        std::cmp::Ordering::Equal => Mark::Now,
        std::cmp::Ordering::Greater => Mark::Open,
    }))
}

// "2 of 16 merged · 2 agents".
pub fn summary(f: &BuildFlow) -> String {
    let merged = format!("{} of {} merged", f.merged, f.total);
    match f.agents {
        0 => merged,
        1 => format!("{merged} · 1 agent"),
        n => format!("{merged} · {n} agents"),
    }
}

// "Testing now: Outline · Next: Sessions".
pub fn testing(f: &BuildFlow) -> Option<String> {
    let part = |label: &str, tasks: &[String]| (!tasks.is_empty()).then(|| format!("{label}: {}", tasks.join(", ")));
    let parts: Vec<String> = [part("Testing now", &f.testing), part("Next", &f.next)]
        .into_iter()
        .flatten()
        .collect();
    (!parts.is_empty()).then(|| parts.join(" · "))
}

// A lane that needs you comes first, so its card is never below the fold.
pub fn needs_first(mut f: BuildFlow) -> BuildFlow {
    f.lanes.sort_by_key(|l| !l.tasks.iter().any(|t| t.needs));
    f
}

// The card a lane scrolls to: its first task that is not merged.
pub fn current(lane: &FlowLane) -> usize {
    let open = lane.tasks.iter().position(|t| t.state != FlowState::Merged);
    open.unwrap_or(lane.tasks.len().saturating_sub(1))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cards_read_as_the_shared_fixture_says() {
        #[derive(serde::Deserialize)]
        struct Case {
            name: String,
            want: BuildFlow,
        }
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/build-flow.json");
        let cases: Vec<Case> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let flow = |name: &str| &cases.iter().find(|c| c.name == name).expect(name).want;
        let card = |f: &BuildFlow, n: u32| {
            let t = f.lanes.iter().flat_map(|l| &l.tasks).find(|t| t.n == n).unwrap();
            (line(t), marks(t))
        };
        use Mark::*;

        let lanes = flow("lanes, a helper sent back, one waiting for its test");
        assert_eq!(card(lanes, 1), ("✓ Merged".into(), None));
        assert_eq!(
            card(lanes, 3),
            ("Main agent · Evaluate".into(), Some([Done, Done, Now, Open]))
        );
        assert_eq!(card(lanes, 4), (String::new(), None));
        assert_eq!(
            card(lanes, 5),
            ("Helper 1 · Build".into(), Some([Now, Open, Open, Open]))
        );
        assert_eq!(
            card(lanes, 6),
            ("Built, next to test".into(), Some([Done, Open, Open, Open]))
        );
        assert_eq!(summary(lanes), "2 of 7 merged · 2 agents");
        assert_eq!(testing(lanes).unwrap(), "Testing now: Outline · Next: Sessions");
        assert_eq!(lanes.lanes.iter().map(current).collect::<Vec<_>>(), [0, 1, 0, 0, 0]);

        let unsaid = flow("helpers are numbered by start, and nothing says what the main agent does");
        assert_eq!(card(unsaid, 2), ("Helper 2".into(), None));
        assert_eq!(testing(unsaid), None);

        let blocked = flow("a blocked task needs you and says what was asked");
        assert_eq!(card(blocked, 2), ("Which colour?".into(), None));
        assert_eq!(summary(blocked), "1 of 3 merged");

        let shown = flow("a merged task shows its commits, or why there are none");
        assert_eq!(card(shown, 1).0, "✓ Merged");
        assert_eq!(card(shown, 2).0, "✓ Merged · 1a2b3c4 and 1 more");
        assert_eq!(card(shown, 3).0, "✓ No commit: It only measures.");
        assert_eq!(
            commits(&shown.lanes[0].tasks[1]),
            "1a2b3c4 Add the header\n5d6e7f8 Test the header"
        );

        let mut two = lanes.clone();
        two.lanes[2].tasks[0].needs = true;
        let titles: Vec<String> = needs_first(two).lanes.into_iter().map(|l| l.title).collect();
        assert_eq!(titles, ["Codex", "Start", "Chat", "Pages", "Last, alone"]);

        let paused = flow("paused by you, the reported step stays");
        assert_eq!(
            card(paused, 2),
            ("Started, no agent on it now".into(), Some([Done, Now, Open, Open]))
        );
    }
}
