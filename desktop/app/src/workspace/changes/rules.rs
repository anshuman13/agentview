// Source Control's text rules.
use crate::net::GitFile;

// Rows a section shows before Show More, and the untracked count past which a crowded folder is offered for
// .gitignore.
pub const ROW_CAP: usize = 500;
pub const SUBJECT_MAX: usize = 50;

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
    if untracked.len() <= ROW_CAP {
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

// What a refused git write says: "Not committed: ..." or the route's own name, as in "Push failed: ...".
pub fn refused(what: &str, e: &str) -> String {
    if what == "commit" {
        return format!("Not committed: {e}");
    }
    let (first, rest) = what.split_at(1);
    format!("{}{rest} failed: {e}", first.to_uppercase())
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

// The message box hint; a branch name too long for one line is left out, as a wrapped hint grows the box.
pub fn placeholder(amend: bool, branch: &str) -> String {
    let verb = if amend { "amend" } else { "commit" };
    let long = format!("Message (⌘Enter to {verb} on {branch})");
    if branch.is_empty() || long.chars().count() > 36 {
        format!("Message (⌘Enter to {verb})")
    } else {
        long
    }
}

pub fn subject_len(message: &str) -> usize {
    message.lines().next().unwrap_or("").trim_end().chars().count()
}

// The confirm title and action for discarding these files.
pub fn discard_ask(files: &[GitFile]) -> (String, &'static str) {
    let removes = files.iter().any(|f| f.status == "?");
    let title = match files {
        [one] => format!("Discard changes in {}?", one.path),
        _ => format!("Discard changes in {} files?", files.len()),
    };
    (title, if removes { "Discard and Delete" } else { "Discard" })
}

#[cfg(test)]
mod tests {
    use super::*;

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
    fn crowded_folder_needs_most_of_many_untracked() {
        let many: Vec<GitFile> = (0..=ROW_CAP).map(|i| f(&format!("target/{i}"), "?")).collect();
        let refs: Vec<&GitFile> = many.iter().collect();
        assert_eq!(crowded_folder(&refs).as_deref(), Some("target/"));
        assert_eq!(crowded_folder(&refs[..10]), None);
        let spread: Vec<GitFile> = (0..=ROW_CAP).map(|i| f(&format!("d{}/x", i % 3), "?")).collect();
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
    fn placeholder_drops_a_long_branch() {
        assert_eq!(placeholder(false, "main"), "Message (⌘Enter to commit on main)");
        assert_eq!(placeholder(true, ""), "Message (⌘Enter to amend)");
        assert_eq!(
            placeholder(false, "a-very-long-branch-name"),
            "Message (⌘Enter to commit)"
        );
    }

    #[test]
    fn subject_counts_the_first_line() {
        assert_eq!(subject_len("abc\n\nbody that is long"), 3);
        assert_eq!(subject_len(""), 0);
    }

    #[test]
    fn discard_text() {
        assert_eq!(
            discard_ask(&[f("a.rs", "M")]),
            ("Discard changes in a.rs?".into(), "Discard")
        );
        assert_eq!(
            discard_ask(&[f("a", "M"), f("b", "?")]),
            ("Discard changes in 2 files?".into(), "Discard and Delete")
        );
    }

    #[test]
    fn a_refused_write_is_named() {
        assert_eq!(refused("commit", "hook failed"), "Not committed: hook failed");
        assert_eq!(refused("push", "rejected"), "Push failed: rejected");
    }
}
