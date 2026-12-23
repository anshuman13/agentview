// Source Control's text rules.
use crate::net::GitFile;

// The untracked count past which a crowded folder is offered for .gitignore.
pub const CROWD_MIN: usize = 500;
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

// What a refused git write says: "Not committed: ..." or the route's own name, as in "Push failed: ...".
pub fn refused(what: &str, e: &str) -> String {
    if what == "commit" {
        return format!("Not committed: {e}");
    }
    let (first, rest) = what.split_at(1);
    format!("{}{rest} failed: {e}", first.to_uppercase())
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

// The confirm title and action for discarding these files.
pub fn discard_ask(files: &[GitFile]) -> (String, &'static str) {
    let removes = files.iter().any(|f| f.status == "?");
    let title = match files {
        [one] => format!("Discard changes in {}?", one.path),
        _ => format!("Discard changes in {} files?", files.len()),
    };
    (title, if removes { "Discard and Delete" } else { "Discard" })
}

// The row the arrows lead to from `at`: the first one without a row, and never past the ends.
pub fn step_to(n: usize, at: Option<usize>, by: isize) -> Option<usize> {
    let last = n.checked_sub(1)?;
    Some(at.map_or(0, |i| i.saturating_add_signed(by).min(last)))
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
}
