// Source Control's text rules.
use crate::net::{Clash, GitFile, GitStatus, GraphPage};

// The untracked count past which a crowded folder is offered for .gitignore.
pub const CROWD_MIN: usize = 500;
pub const SUBJECT_MAX: usize = 50;
const NAMES_MAX: usize = 10;

// The status letter a row shows: U for untracked, ! for a conflict.
pub fn letter(f: &GitFile) -> String {
    if f.conflict {
        return "!".into();
    }
    match f.status.as_str() {
        "?" => "U".into(),
        s => s.into(),
    }
}

// The folder a row shows after the name in `path`: its first and last part, as in `src/…/session`. Of `all` the changed
// paths, those with the same name make the parts show where they part, as in `…/web/…/session`, and the second value true.
pub fn short_folder<'a>(path: &str, all: impl Iterator<Item = &'a str>) -> (String, bool) {
    let (dir, name) = path.rsplit_once('/').unwrap_or(("", path));
    if dir.is_empty() {
        return (String::new(), false);
    }
    let parts: Vec<&str> = dir.split('/').collect();
    let last = parts.len() - 1;
    let mut keep = vec![last];
    let mut twin = false;
    for other in all {
        let (folder, file) = other.rsplit_once('/').unwrap_or(("", other));
        if file != name || folder == dir {
            continue;
        }
        twin = true;
        let same = parts.iter().zip(folder.split('/')).take_while(|(a, b)| *a == b).count();
        keep.push(same.min(last));
    }
    if keep.iter().all(|i| *i == last) {
        keep.push(0);
    }
    keep.sort_unstable();
    keep.dedup();
    let mut out = String::new();
    let mut next = 0;
    for i in keep {
        if i > next {
            out.push_str("…/");
        }
        out.push_str(parts[i]);
        if i < last {
            out.push('/');
        }
        next = i + 1;
    }
    (out, twin)
}

pub fn status_name(letter: &str) -> &'static str {
    match letter {
        "!" => "Conflict",
        "M" => "Modified",
        "A" => "Added",
        "D" => "Deleted",
        "R" => "Renamed",
        "U" => "Untracked",
        _ => "Changed",
    }
}

// The top folder holding most untracked files, once there are more than a section shows.
pub fn crowded_folder(files: &[&GitFile]) -> Option<String> {
    let untracked: Vec<&str> = files
        .iter()
        .filter(|f| f.status == "?")
        .map(|f| f.path.as_str())
        .collect();
    if untracked.len() <= CROWD_MIN {
        return None;
    }
    let mut counts: Vec<(&str, usize)> = vec![];
    for p in &untracked {
        let Some(slash) = p.find('/').filter(|&i| i > 0) else {
            continue;
        };
        let top = &p[..=slash];
        match counts.iter_mut().find(|(t, _)| *t == top) {
            Some((_, n)) => *n += 1,
            None => counts.push((top, 1)),
        }
    }
    let (folder, count) = counts.into_iter().max_by_key(|(_, n)| *n)?;
    (count * 2 > untracked.len()).then(|| folder.to_owned())
}

// What the page offers while git has stopped halfway through an operation.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Stopped {
    // Git's name, which its routes start with.
    pub op: &'static str,
    pub name: &'static str,
    // Only in a merge is "ours" the user's own side: the others replay commits onto another one, so they swap the two.
    pub sides: bool,
    pub finish: &'static str,
    pub abort: &'static str,
}

pub fn stopped(op: &str) -> Option<Stopped> {
    let (op, name, finish, abort) = match op {
        "merge" => ("merge", "Merge", "Finish Merge", "Abort Merge"),
        "rebase" => ("rebase", "Rebase", "Continue Rebase", "Abort Rebase"),
        "cherry-pick" => (
            "cherry-pick",
            "Cherry-pick",
            "Continue Cherry-pick",
            "Abort Cherry-pick",
        ),
        "revert" => ("revert", "Revert", "Continue Revert", "Abort Revert"),
        _ => return None,
    };
    Some(Stopped {
        op,
        name,
        sides: op == "merge",
        finish,
        abort,
    })
}

pub fn stopped_text(s: Stopped, left: usize) -> String {
    match left {
        0 => format!("{} stopped, all solved", s.name),
        1 => format!("{} stopped, 1 file left", s.name),
        n => format!("{} stopped, {n} files left", s.name),
    }
}

// How many files are still in conflict, also those outside the chat's folder.
pub fn files_left(s: &GitStatus) -> usize {
    s.files.iter().filter(|f| f.conflict).count() + s.outside.conflicts.len()
}

// Names the files in conflict that this chat cannot solve.
pub fn outside_text(conflicts: &[String]) -> Option<String> {
    let first = conflicts.first()?;
    Some(match conflicts.len() - 1 {
        0 => format!("{first} is outside this chat's folder. Solve it in a chat in the repository's root."),
        n => {
            format!(
                "{first} and {n} more are outside this chat's folder. Solve them in a chat in the repository's root."
            )
        }
    })
}

// Says which files outside the chat's folder a commit takes too. A stopped merge has its own.
// shared: also-commits.json, Android's `alsoCommits`.
pub fn also_commits(staged: &[String], stopped: bool) -> Option<String> {
    match staged {
        _ if stopped => None,
        [] => None,
        [one] => Some(format!("Also commits {one}, staged outside this folder")),
        _ => Some(format!(
            "Also commits {} files staged outside this folder",
            staged.len()
        )),
    }
}

// The names behind the count, for its tooltip.
pub fn some_names(paths: &[String]) -> String {
    let shown = paths.iter().take(NAMES_MAX).map(String::as_str).collect::<Vec<_>>();
    match paths.len() - shown.len() {
        0 => shown.join(", "),
        n => format!("{} and {n} more", shown.join(", ")),
    }
}

// The 1-based line of the first conflict in a file.
pub fn first_marker(text: &str) -> Option<usize> {
    text.lines().position(|l| l.starts_with("<<<<<<< ")).map(|i| i + 1)
}

// Either end of a conflict is still there, also when the other one was edited.
pub fn has_marker(text: &str) -> bool {
    text.lines()
        .any(|l| l.starts_with("<<<<<<< ") || l.starts_with(">>>>>>> "))
}

// Why staging a file asks first: it still has a conflict in its text.
pub const MARKED: &str = "conflict markers left";

// The write would lose edits made by hand, or stage a conflict as it is: it goes through once the user says yes.
pub fn needs_yes(e: &str) -> bool {
    e == MARKED || e.contains("has edits beyond the conflict markers")
}

// The write itself went as far as it could, and the line over the files says what is left.
pub fn hit_conflicts(e: &str) -> bool {
    e.contains("stopped on conflicts") || e.contains("Resolve the conflicts and stage the files")
}

// The step a note offers.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Next {
    Pull,
    // With the changes that are in the way set aside and put back.
    PullKeeping,
    Push,
    // The undo that was refused, once more.
    Undo,
    BringBack,
}

// Where the server found a mark of a conflict in what is staged.
#[derive(Clone, Debug, PartialEq)]
pub struct Marks {
    pub file: String,
    pub line: usize,
}

// shared: conflict-marks.json, Android's `marksIn`.
pub fn marks_in(e: &str) -> Option<Marks> {
    let (file, rest) = e.split_once(" still has the marks of a conflict on line ")?;
    let digits = rest.split(',').next()?;
    Some(Marks {
        file: file.to_owned(),
        line: digits.trim().parse().ok()?,
    })
}

// A refused git write: what did not happen and where things stand, git's own text when it has more than one line, and
// the way out when the page has one.
#[derive(Clone, Debug, PartialEq)]
pub struct Refusal {
    pub line: String,
    pub raw: Option<String>,
    pub next: Option<Next>,
    // A mark of a conflict is why.
    pub marks: Option<Marks>,
}

pub fn refused(what: &str, e: &str) -> Refusal {
    let note = |line: &str, next| Refusal {
        line: line.to_owned(),
        raw: None,
        next,
        marks: marks_in(e),
    };
    if what == "push" && e.contains("[rejected]") && (e.contains("fetch first") || e.contains("non-fast-forward")) {
        return note("Not pushed. Others pushed to this branch first.", Some(Next::Pull));
    }
    if what == "pull" && e.contains("stopped on conflicts") {
        return note("Pull stopped on conflicts.", None);
    }
    if let Some(r) = (what == "pull").then(|| in_the_way(e)).flatten() {
        return r;
    }
    if what == "undo" && e.starts_with("Nothing was undone") {
        return note(e, Some(Next::Undo));
    }
    if what == "bring back" {
        let next = (!e.contains("That copy is gone")).then_some(Next::BringBack);
        return note(&format!("Not brought back: {e}"), next);
    }
    let line = match what {
        "undo" => "Not undone".to_owned(),
        "commit" => "Not committed".to_owned(),
        "push" => "Not pushed".to_owned(),
        "pull" => "Not pulled".to_owned(),
        "message" => "No message written".to_owned(),
        "amend" => "Not amended".to_owned(),
        "continue" => "Not finished".to_owned(),
        "abort" => "Not aborted".to_owned(),
        "remove" => "Not removed".to_owned(),
        _ => {
            let (first, rest) = what.split_at(1);
            format!("{}{rest} failed", first.to_uppercase())
        }
    };
    let e = e.trim();
    if e.contains('\n') {
        Refusal {
            line,
            raw: Some(e.to_owned()),
            next: None,
            marks: None,
        }
    } else {
        note(&format!("{line}: {e}"), None)
    }
}

// A pull that uncommitted changes block, from the server's line and the file names under it. Git can set changes aside,
// but not files it does not track.
fn in_the_way(e: &str) -> Option<Refusal> {
    let (first, names) = e.trim().split_once('\n')?;
    let what = first.strip_suffix(" block the pull")?;
    let n = names.lines().count();
    let (line, next) = if what.starts_with("Untracked files") {
        let line = match n {
            1 => format!("Not pulled. {names} is in the way and not in git. Move or delete it."),
            _ => format!("Not pulled. {n} files that are not in git are in the way. Move or delete them."),
        };
        (line, None)
    } else {
        let whose = match n {
            _ if what.contains("untracked") => "Your changes and new files".to_owned(),
            1 => "Your changes to 1 file".to_owned(),
            _ => format!("Your changes to {n} files"),
        };
        (format!("Not pulled. {whose} are in the way."), Some(Next::PullKeeping))
    };
    let named = n == 1 && next.is_none();
    Some(Refusal {
        line,
        raw: (!named).then(|| names.to_owned()),
        next,
        marks: None,
    })
}

// The stash entry the user wants removed was dropped by someone else.
pub fn is_gone(e: &str) -> bool {
    e.contains("no longer in the stash")
}

// The write went through, but git could not put the user's own changes back. Where they are in the stash only, git's text
// says how to get them out.
pub fn clashed(what: &str, clash: &Clash) -> Refusal {
    let did = match what {
        "continue" => "Merged",
        "abort" => "Merge aborted",
        _ => "Pulled",
    };
    Refusal {
        line: format!("{did}, but your changes clash with it. They are safe in the stash."),
        raw: Some(clash.said.trim().to_owned()).filter(|e| clash.kept.is_none() && !e.is_empty()),
        next: None,
        marks: None,
    }
}

// The commit is made, and what was to follow it was refused.
pub fn unsent(step: &str, e: &str) -> Refusal {
    let r = refused(step, e);
    Refusal {
        line: format!("Committed. {}", r.line),
        ..r
    }
}

// The files were not staged, so the commit that waited for them was not made either.
pub fn uncommitted(r: Refusal) -> Refusal {
    Refusal {
        line: format!("Not committed. {}", r.line),
        ..r
    }
}

// Why the last commit cannot be amended, as the server would refuse it, or None when it can or the app cannot tell.
// `parents` is how many the commit has, where that is known.
pub fn no_amend(g: &GraphPage, parents: Option<usize>) -> Option<&'static str> {
    if g.commits.is_empty() {
        Some("There is no commit yet")
    } else if parents.is_some_and(|n| n > 1) {
        Some("The last commit is a merge")
    } else if g.local.is_empty() {
        Some("The last commit is already pushed")
    } else {
        None
    }
}

// Two texts that both belong in the message box.
pub fn together(a: &str, b: &str) -> String {
    match (a.trim().is_empty(), b.trim().is_empty()) {
        (true, _) => b.to_owned(),
        (_, true) => a.to_owned(),
        _ => format!("{a}\n\n{b}"),
    }
}

// A write that went through, for the line that says so.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Done {
    Committed,
    CommittedAndPushed,
    // With how many commits came in, where the server says it.
    Pulled(Option<i64>),
    // The changes that were in the way are back.
    PulledKeeping(Option<i64>),
    // The same pull stopped on conflicts, and git holds the changes until the merge ends.
    SetAside,
    // With how many commits there were to send.
    Pushed(i64),
    // With the operation's name.
    Continued(&'static str),
    Aborted(&'static str),
    // The copy a clash had left in the stash.
    Removed,
}

// What the line says, and whether Push is the step after it.
pub fn done_text(done: Done, unpushed: i64) -> (String, bool) {
    match done {
        Done::Committed if unpushed > 0 => ("Committed, not pushed".into(), true),
        Done::Committed => ("Committed".into(), false),
        Done::CommittedAndPushed => ("Committed and pushed".into(), false),
        Done::Pulled(n) if unpushed > 0 => (format!("{}, your commits are not pushed", pulled(n)), true),
        Done::Pulled(n) => (pulled(n), false),
        Done::PulledKeeping(n) => (format!("{}. Your changes are back.", pulled(n)), unpushed > 0),
        Done::SetAside => ("Your other changes come back when the merge ends.".into(), false),
        Done::Continued("Merge") if unpushed > 0 => ("Merged, not pushed".into(), true),
        Done::Continued(name) => (format!("{name} continued"), false),
        Done::Aborted(name) => (format!("{name} aborted"), false),
        Done::Removed => ("The kept copy is removed.".into(), unpushed > 0),
        Done::Pushed(0) => ("Pushed".into(), false),
        Done::Pushed(n) => (format!("Pushed {}", commits(n)), false),
    }
}

fn pulled(count: Option<i64>) -> String {
    match count {
        None => "Pulled".into(),
        Some(0) => "Already up to date".into(),
        Some(n) => format!("Pulled {}", commits(n)),
    }
}

// The line while a write that can take long runs: a hook, or the network.
pub fn doing(what: &str, publishes: bool) -> Option<&'static str> {
    match what {
        "commit" if publishes => Some("Committing and pushing"),
        "commit" => Some("Committing"),
        "push" => Some("Pushing"),
        "pull" => Some("Pulling"),
        "continue" => Some("Continuing"),
        "abort" => Some("Aborting"),
        _ => None,
    }
}

// The tooltip of Fetch, Pull and Push in the bar, with the key.
pub fn sync_tip(route: &str, count: i64, unpushed: i64) -> String {
    match route {
        "pull" if unpushed > 0 => format!("Pull {} and merge (U)", commits(count)),
        "pull" => format!("Pull {} (U)", commits(count)),
        "push" => format!("Push {} (P)", commits(count)),
        _ => "Fetching".into(),
    }
}

pub fn commits(n: i64) -> String {
    format!("{n} commit{}", if n == 1 { "" } else { "s" })
}

// With commits of your own the branches have parted, so a pull has to merge; otherwise it only moves the branch forward.
pub fn pull_route(unpushed: i64) -> &'static str {
    if unpushed > 0 { "pull-merge" } else { "pull" }
}

pub fn fetched_text(last: Option<f64>, now: f64) -> String {
    let Some(at) = last else { return "Never fetched".into() };
    let m = ((now - at) / 60_000.0).floor().max(0.0) as u64;
    let age = match m {
        0 => return "Fetched just now".into(),
        1..60 => format!("{m}m"),
        60..1440 => format!("{}h", m / 60),
        _ => format!("{}d", m / 1440),
    };
    format!("Fetched {age} ago")
}

pub fn placeholder(amend: bool) -> String {
    let verb = if amend { "amend" } else { "commit" };
    format!("Message (⌘Enter to {verb})")
}

pub fn subject_len(message: &str) -> usize {
    message.lines().next().unwrap_or("").trim_end().chars().count()
}

// What the page says after an undo, or after it was brought back, and the button that takes that back.
// shared: undo-text.json, Android's `undoneLine`.
pub fn undone_text(files: &[String], back: bool) -> (String, &'static str) {
    let what = match files {
        [one] => format!("{} is", name_of(one)),
        _ => format!("{} files are", files.len()),
    };
    match (back, files.len()) {
        (true, _) => (format!("{what} back"), "Undo"),
        (false, 1) => (format!("{what} as it was"), "Bring it back"),
        (false, _) => (format!("{what} undone"), "Bring them back"),
    }
}

// The question before all changes are undone. shared: undo-text.json, Android's `undoAllAsk`.
pub fn undo_all_ask(files: usize, new: bool) -> (String, String) {
    let removes = if new { ", and new files are removed" } else { "" };
    (
        format!("Undo the changes in {files} file{}?", if files == 1 { "" } else { "s" }),
        format!("They go back to what is staged or committed{removes}. A copy is kept for 7 days."),
    )
}

// The question when files changed after the undo that is to be brought back. shared: undo-text.json, Android's `changedAsk`.
pub fn changed_ask(files: &[String]) -> (String, String) {
    let (title, whose) = match files {
        [one] => (format!("{} has changed since", name_of(one)), "it has"),
        _ => (format!("{} files have changed since", files.len()), "they have"),
    };
    let more = match files.len() {
        n if n > 3 => format!(" and {} more", n - 3),
        _ => String::new(),
    };
    let names = files.iter().take(3).map(String::as_str).collect::<Vec<_>>().join(", ");
    let text = format!("This replaces the text in {names}{more}. A copy of the text {whose} now is kept for 7 days.");
    (title, text)
}

fn name_of(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

// The row the arrows lead to from `at`: the first one without a row, and never past the ends.
pub fn step_to(n: usize, at: Option<usize>, by: isize) -> Option<usize> {
    let last = n.checked_sub(1)?;
    Some(at.map_or(0, |i| i.saturating_add_signed(by).min(last)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn f(path: &str, status: &str) -> GitFile {
        GitFile {
            path: path.into(),
            status: status.into(),
            staged: false,
            conflict: false,
        }
    }

    #[test]
    fn letters() {
        assert_eq!(letter(&f("a", "?")), "U");
        assert_eq!(letter(&f("a", "M")), "M");
        let mut c = f("a", "M");
        c.conflict = true;
        assert_eq!(letter(&c), "!");
    }

    #[test]
    fn a_short_folder_tells_files_of_one_name_apart() {
        let short = |path: &str, all: &[&str]| short_folder(path, all.iter().copied());
        assert_eq!(short("notes.md", &[]), ("".into(), false));
        assert_eq!(short("src/login.ts", &[]), ("src".into(), false));
        assert_eq!(
            short("src/chat/session/store.ts", &["src/login.ts"]),
            ("src/…/session".into(), false)
        );
        let twins = ["apps/web/src/session/store.ts", "apps/phone/src/session/store.ts"];
        assert_eq!(short(twins[0], &twins), ("…/web/…/session".into(), true));
        assert_eq!(short(twins[1], &twins), ("…/phone/…/session".into(), true));
        // They part at the end, which shows anyway.
        let twins = ["src/shops/north/hours.ts", "src/shops/south/hours.ts"];
        assert_eq!(short(twins[0], &twins), ("src/…/north".into(), true));
        // One folder lies in the other.
        let twins = ["src/a/store.ts", "src/a/b/c/store.ts"];
        assert_eq!(short(twins[0], &twins), ("src/a".into(), true));
        assert_eq!(short(twins[1], &twins), ("…/b/c".into(), true));
        // Staged and changed again: one file, no twin.
        assert_eq!(short(twins[0], &[twins[0], twins[0]]), ("src/a".into(), false));
    }

    #[test]
    fn crowded_folder_needs_most_of_many_untracked() {
        let many: Vec<GitFile> = (0..=CROWD_MIN).map(|i| f(&format!("target/{i}"), "?")).collect();
        let refs: Vec<&GitFile> = many.iter().collect();
        assert_eq!(crowded_folder(&refs).as_deref(), Some("target/"));
        assert_eq!(crowded_folder(&refs[..10]), None);
        let spread: Vec<GitFile> = (0..=CROWD_MIN).map(|i| f(&format!("d{}/x", i % 3), "?")).collect();
        assert_eq!(crowded_folder(&spread.iter().collect::<Vec<_>>()), None);
    }

    #[test]
    fn fetched() {
        assert_eq!(fetched_text(None, 0.), "Never fetched");
        assert_eq!(fetched_text(Some(0.), 30_000.), "Fetched just now");
        assert_eq!(fetched_text(Some(0.), 4. * 60_000.), "Fetched 4m ago");
        assert_eq!(fetched_text(Some(0.), 3. * 3_600_000.), "Fetched 3h ago");
    }

    #[test]
    fn subject_counts_the_first_line() {
        assert_eq!(subject_len("abc\n\nbody that is long"), 3);
        assert_eq!(subject_len(""), 0);
    }

    #[test]
    fn a_refusal_says_what_was_done_and_the_way_out() {
        let first = "To example.com:o/r.git\n ! [rejected] a -> a (fetch first)\nerror: failed to push some refs";
        let r = unsent("push", first);
        assert_eq!(r.line, "Committed. Not pushed. Others pushed to this branch first.");
        assert_eq!((r.raw, r.next), (None, Some(Next::Pull)));
        let hook = refused("commit", "FAIL a.test.ts\n1 test failed\n");
        assert_eq!(hook.line, "Not committed");
        assert_eq!(hook.raw.as_deref(), Some("FAIL a.test.ts\n1 test failed"));
        assert_eq!(refused("stage", "No paths given").line, "Stage failed: No paths given");
    }

    #[test]
    fn a_blocked_pull_offers_to_keep_changes_but_not_untracked_files() {
        let r = refused("pull", "Local changes to 2 files block the pull\na.rs\nb.rs");
        assert_eq!(r.line, "Not pulled. Your changes to 2 files are in the way.");
        assert_eq!(
            (r.raw.as_deref(), r.next),
            (Some("a.rs\nb.rs"), Some(Next::PullKeeping))
        );
        let r = refused("pull", "Untracked files (1 file) block the pull\nnew.rs");
        assert_eq!(
            r.line,
            "Not pulled. new.rs is in the way and not in git. Move or delete it."
        );
        assert_eq!((r.raw, r.next), (None, None));
        let r = refused(
            "pull",
            "Local changes and untracked files (2 files) block the pull\na.rs\nnew.rs",
        );
        assert_eq!(r.line, "Not pulled. Your changes and new files are in the way.");
        assert_eq!(r.next, Some(Next::PullKeeping));
    }

    #[test]
    fn a_pull_says_how_many_commits_came_in() {
        let line = |done, unpushed| done_text(done, unpushed).0;
        assert_eq!(line(Done::Pulled(Some(0)), 0), "Already up to date");
        assert_eq!(line(Done::Pulled(Some(1)), 0), "Pulled 1 commit");
        assert_eq!(
            line(Done::Pulled(Some(3)), 2),
            "Pulled 3 commits, your commits are not pushed"
        );
        assert_eq!(
            line(Done::PulledKeeping(Some(3)), 0),
            "Pulled 3 commits. Your changes are back."
        );
        // An older server does not say.
        assert_eq!(line(Done::Pulled(None), 0), "Pulled");
    }

    #[test]
    fn a_clash_shows_gits_way_out_only_without_the_pages_own() {
        let clash = |kept: Option<&str>| Clash {
            said: "You can run \"git stash pop\" at any time.\n".into(),
            kept: kept.map(str::to_owned),
        };
        assert_eq!(clashed("pull", &clash(Some("a1"))).raw, None);
        assert!(clashed("pull", &clash(None)).raw.is_some());
    }

    #[test]
    fn amend_is_offered_for_an_unpushed_commit_that_is_no_merge() {
        let page = |local: &[&str]| GraphPage {
            // The newest commit of all branches, which may be another one.
            commits: vec![crate::net::GraphCommit {
                hash: "c3".into(),
                parents: vec![],
                author: String::new(),
                at: 0.,
                subject: String::new(),
                refs: vec![],
            }],
            local: local.iter().map(|h| h.to_string()).collect(),
            ..Default::default()
        };
        assert_eq!(no_amend(&page(&["a1"]), Some(1)), None);
        // The first commit of all.
        assert_eq!(no_amend(&page(&["a1"]), Some(0)), None);
        // Its parents could not be read, so the server decides.
        assert_eq!(no_amend(&page(&["a1"]), None), None);
        assert_eq!(no_amend(&page(&["a1"]), Some(2)), Some("The last commit is a merge"));
        assert_eq!(no_amend(&page(&[]), None), Some("The last commit is already pushed"));
        assert_eq!(no_amend(&GraphPage::default(), None), Some("There is no commit yet"));
    }

    #[test]
    fn only_a_merge_offers_the_two_sides() {
        let offers = |op: &str| stopped(op).map(|s| (s.sides, s.finish, s.abort));
        assert_eq!(offers("merge"), Some((true, "Finish Merge", "Abort Merge")));
        assert_eq!(offers("rebase"), Some((false, "Continue Rebase", "Abort Rebase")));
        assert_eq!(
            offers("cherry-pick"),
            Some((false, "Continue Cherry-pick", "Abort Cherry-pick"))
        );
        assert_eq!(offers("revert"), Some((false, "Continue Revert", "Abort Revert")));
        assert_eq!(offers("bisect"), None);
    }

    #[test]
    fn a_conflict_outside_the_folder_is_left_to_solve() {
        let status = |v| serde_json::from_value::<GitStatus>(v).unwrap();
        let read = |s: &GitStatus| stopped_text(stopped("merge").unwrap(), files_left(s));
        let here = json!([{ "path": "b.ts", "status": "M", "staged": false, "conflict": true }]);
        let mut s = status(json!({ "branch": "main", "files": here }));
        assert_eq!(read(&s), "Merge stopped, 1 file left");
        assert_eq!(outside_text(&s.outside.conflicts), None);
        s.files.clear();
        assert_eq!(read(&s), "Merge stopped, all solved");
        let outside = json!({ "staged": ["../c.ts"], "conflicts": ["../a.ts"] });
        s = status(json!({ "branch": "main", "files": [], "outside": outside }));
        assert_eq!(read(&s), "Merge stopped, 1 file left");
        assert_eq!(
            outside_text(&s.outside.conflicts).unwrap(),
            "../a.ts is outside this chat's folder. Solve it in a chat in the repository's root."
        );
        let three = ["../a.ts", "../b.ts", "../c.ts"].map(String::from);
        assert_eq!(
            outside_text(&three).unwrap(),
            "../a.ts and 2 more are outside this chat's folder. Solve them in a chat in the repository's root."
        );
    }

    #[derive(serde::Deserialize)]
    struct Also {
        name: String,
        staged: Vec<String>,
        stopped: bool,
        line: Option<String>,
    }

    #[test]
    fn also_commits_fixture() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/also-commits.json");
        let cases: Vec<Also> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        assert!(!cases.is_empty());
        for c in cases {
            assert_eq!(also_commits(&c.staged, c.stopped), c.line, "{}", c.name);
        }
    }

    #[derive(serde::Deserialize)]
    struct Marked {
        name: String,
        text: String,
        file: Option<String>,
        line: Option<usize>,
    }

    #[test]
    fn conflict_marks_fixture() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/conflict-marks.json");
        let cases: Vec<Marked> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        assert!(!cases.is_empty());
        for c in cases {
            let marks = c.file.zip(c.line).map(|(file, line)| Marks { file, line });
            assert_eq!(marks_in(&c.text), marks, "{}", c.name);
        }
    }

    #[test]
    fn a_long_list_of_names_is_cut() {
        let names: Vec<String> = (0..12).map(|n| format!("../{n}")).collect();
        assert_eq!(some_names(&names[..2]), "../0, ../1");
        assert!(some_names(&names).ends_with("../9 and 2 more"));
    }

    #[test]
    fn a_conflict_opens_at_its_first_marker() {
        assert_eq!(first_marker("a\nb\n<<<<<<< HEAD\nc\n=======\nd\n>>>>>>> x\n"), Some(3));
        assert_eq!(first_marker("a\n=======\n"), None);
        assert!(has_marker("// both<<<<<<< HEAD\nc\n=======\nd\n>>>>>>> x\n"));
        assert!(!has_marker("Title\n=======\n"));
    }

    #[test]
    fn undo_texts_follow_the_shared_list() {
        let list: serde_json::Value =
            serde_json::from_str(include_str!("../../../../../shared/fixtures/undo-text.json")).unwrap();
        let files = |c: &serde_json::Value| serde_json::from_value::<Vec<String>>(c["files"].clone()).unwrap();
        for c in list["line"].as_array().unwrap() {
            let (text, action) = undone_text(&files(c), c["back"].as_bool().unwrap());
            assert_eq!(json!([text, action]), json!([c["text"], c["action"]]));
        }
        for c in list["all"].as_array().unwrap() {
            let asked = undo_all_ask(c["files"].as_u64().unwrap() as usize, c["new"].as_bool().unwrap());
            assert_eq!(json!(asked), json!([c["title"], c["detail"]]));
        }
        for c in list["changed"].as_array().unwrap() {
            assert_eq!(json!(changed_ask(&files(c))), json!([c["title"], c["detail"]]));
        }
    }

    #[test]
    fn an_undo_without_a_copy_can_be_tried_again() {
        let e = "Nothing was undone. Mekk could not keep a copy, because the disk has no space left";
        let r = refused("undo", e);
        assert_eq!((r.line.as_str(), r.next), (e, Some(Next::Undo)));
        assert_eq!(refused("undo", "index.lock exists").next, None);
        assert_eq!(refused("bring back", "a").next, Some(Next::BringBack));
        assert_eq!(refused("bring back", "That copy is gone").next, None);
    }
}
