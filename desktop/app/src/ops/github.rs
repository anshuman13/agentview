// The GitHub page's rules.
use super::data::{CheckState, PrCheck, PullRequest};

pub struct Setup {
    pub title: &'static str,
    pub text: &'static str,
    pub cmd: Option<&'static str>,
}

// What to do about a pull request list error: install gh, sign in, or open a GitHub repo.
pub fn setup_for(error: &str) -> Option<Setup> {
    let e = error.to_lowercase();
    if e.contains("not installed") {
        Some(Setup {
            title: "GitHub CLI not installed",
            text: "Install it, then refresh",
            cmd: Some("brew install gh"),
        })
    } else if e.contains("not logged in") {
        Some(Setup {
            title: "Not signed in to GitHub",
            text: "Sign in with the GitHub CLI, then refresh",
            cmd: Some("gh auth login"),
        })
    } else if e.contains("no github remote") {
        Some(Setup {
            title: "No GitHub remote",
            text: "Open a chat in a folder whose repository lives on GitHub",
            cmd: None,
        })
    } else {
        None
    }
}

pub fn check_text(state: CheckState) -> &'static str {
    match state {
        CheckState::Success => "Checks passed",
        CheckState::Failure => "Checks failed",
        CheckState::Pending => "Checks running",
        CheckState::None => "No checks",
    }
}

// One check's state, beside its name.
pub fn check_word(state: CheckState) -> &'static str {
    match state {
        CheckState::Success => "Passed",
        CheckState::Failure => "Failed",
        CheckState::Pending => "Running",
        CheckState::None => "No result",
    }
}

// A check's own page, which any service can name: only a web address is opened.
pub fn web_url(url: &str, or: String) -> String {
    if url.starts_with("https://") || url.starts_with("http://") {
        url.to_owned()
    } else {
        or
    }
}

// The checks that failed first, then those that run; each kind keeps its order.
pub fn checks_first(checks: &[PrCheck]) -> Vec<PrCheck> {
    let mut out = checks.to_vec();
    out.sort_by_key(|k| match k.state {
        CheckState::Failure => 0,
        CheckState::Pending => 1,
        _ => 2,
    });
    out
}

// The review state's chip text and whether it asks for attention.
pub fn review_chip(state: &str) -> Option<(&'static str, bool)> {
    Some(match state {
        "APPROVED" => ("Approved", false),
        "CHANGES_REQUESTED" => ("Changes requested", true),
        "REVIEW_REQUIRED" => ("Review required", true),
        "COMMENTED" => ("Commented", false),
        "DISMISSED" => ("Dismissed", false),
        "PENDING" => ("Pending", true),
        _ => return None,
    })
}

// The chat that made a PR: the same number in the same repository (both carry the server's repoKey).
pub fn pr_chat<'a, C>(
    live: &'a [C],
    pr: &PullRequest,
    of: impl Fn(&C) -> (Option<u64>, Option<String>),
) -> Option<&'a C> {
    let repo = pr.repo.clone()?;
    live.iter().find(|c| of(c) == (Some(pr.number), Some(repo.clone())))
}

// The groups of the list that have any: the title and its pull requests. The last one has those that are in neither group
// above it.
pub fn groups(prs: &[PullRequest]) -> Vec<(&'static str, Vec<&PullRequest>)> {
    let of = |keep: fn(&PullRequest) -> bool| prs.iter().filter(|p| keep(p)).collect::<Vec<_>>();
    let mut out = vec![
        ("Waiting for my review", of(|p| p.review_requested)),
        ("My pull requests", of(|p| p.mine)),
        ("Other open", of(|p| !p.review_requested && !p.mine)),
    ];
    out.retain(|(_, list)| !list.is_empty());
    out
}

// The one that shows before any is chosen: the first that waits for my review, else mine with a failed check, else mine.
pub fn first(prs: &[PullRequest]) -> Option<&PullRequest> {
    let failed = |p: &&PullRequest| p.mine && p.checks == CheckState::Failure;
    let asked = prs.iter().find(|p| p.review_requested);
    asked
        .or_else(|| prs.iter().find(failed))
        .or_else(|| prs.iter().find(|p| p.mine))
        .or_else(|| prs.first())
}
