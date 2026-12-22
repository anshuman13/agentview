// Command ranking: word-start and subsequence matching, recent commands first, then pages and actions before the rows
// of chats and the hub.
use std::collections::HashMap;

#[derive(Debug, Clone, PartialEq)]
pub struct Command {
    pub id: String,
    pub label: String,
    pub key: Option<&'static str>,
    pub from: Option<From>,
}

// Where a found row comes from: its kind, which has a limit of its own, and what is shown beside it.
#[derive(Debug, Clone, PartialEq)]
pub struct From {
    pub kind: &'static str,
    pub note: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Match {
    pub score: f64,
    pub hits: Vec<usize>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Row {
    pub cmd: Command,
    pub hits: Vec<usize>,
    pub recent: bool,
}

pub const MAX_ROWS: usize = 12;
// Rows of one kind, so a name many meetings share leaves room for the rest.
pub const MAX_KIND: usize = 4;
// What a page or an action scores over a chat or hub row that matches as well.
const COMMAND: f64 = 30.0;

fn boundary(lower: &[char], i: usize) -> bool {
    i == 0 || !lower[i - 1].is_ascii_lowercase() && !lower[i - 1].is_ascii_digit()
}

fn find_from(hay: &[char], w: &[char], from: usize) -> Option<usize> {
    (from..=hay.len().checked_sub(w.len())?).find(|&i| hay[i..i + w.len()] == *w)
}

// `loose` also takes the letters of a word one by one, in order.
fn match_word(lower: &[char], w: &[char], loose: bool) -> Option<Match> {
    let mut best: Option<Match> = None;
    let mut at = find_from(lower, w, 0);
    while let Some(i) = at {
        let score = 100.0 + if boundary(lower, i) { 50.0 } else { 0.0 } + if i == 0 { 20.0 } else { 0.0 };
        if best.as_ref().is_none_or(|b| score > b.score) {
            best = Some(Match {
                score,
                hits: (i..i + w.len()).collect(),
            });
        }
        at = find_from(lower, w, i + 1);
    }
    if best.is_some() || !loose {
        return best;
    }
    let mut hits: Vec<usize> = Vec::new();
    let mut score = 0.0;
    let mut from = 0;
    for ch in w {
        let i = (from..lower.len()).find(|&i| lower[i] == *ch)?;
        score += 1.0
            + if boundary(lower, i) { 3.0 } else { 0.0 }
            + if hits.last().is_some_and(|&h| h + 1 == i) {
                2.0
            } else {
                0.0
            };
        hits.push(i);
        from = i + 1;
    }
    Some(Match { score, hits })
}

pub fn match_command(label: &str, query: &str, loose: bool) -> Option<Match> {
    let q = query.to_lowercase();
    let words: Vec<Vec<char>> = q.split_whitespace().map(|w| w.chars().collect()).collect();
    if words.is_empty() {
        return Some(Match {
            score: 0.0,
            hits: vec![],
        });
    }
    let lower_s = label.to_lowercase();
    let lower: Vec<char> = lower_s.chars().collect();
    let mut hits = std::collections::BTreeSet::new();
    let mut score = 0.0;
    for w in &words {
        let m = match_word(&lower, w, loose)?;
        score += m.score;
        hits.extend(m.hits);
    }
    let joined = q.split_whitespace().collect::<Vec<_>>().join(" ");
    let phrase = if words.len() > 1 && lower_s.contains(&joined) {
        100.0
    } else {
        0.0
    };
    Some(Match {
        score: score + phrase - label.chars().count() as f64 / 100.0,
        hits: hits.into_iter().collect(),
    })
}

// Without a query: recent commands first, then definition order. With one: recent matches first, then by score.
pub fn rank_commands(commands: &[Command], query: &str, recent: &[String], max: usize) -> Vec<Row> {
    let at = |c: &Command| recent.iter().position(|r| *r == c.id);
    let mut rows: Vec<(&Command, Match)> = commands
        .iter()
        .filter_map(|c| {
            let own = c.from.is_none();
            let mut m = match_command(&c.label, query, own)?;
            m.score += if own { COMMAND } else { 0.0 };
            Some((c, m))
        })
        .collect();
    rows.sort_by(|(a, ma), (b, mb)| match (at(a), at(b)) {
        (Some(x), Some(y)) if query.trim().is_empty() => x.cmp(&y),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (x, y) => mb.score.total_cmp(&ma.score).then(x.cmp(&y)),
    });
    let mut kinds: HashMap<&str, usize> = HashMap::new();
    rows.into_iter()
        .filter(|(c, _)| {
            c.from.as_ref().is_none_or(|f| {
                let n = kinds.entry(f.kind).or_default();
                *n += 1;
                *n <= MAX_KIND
            })
        })
        .take(max)
        .map(|(c, m)| Row {
            recent: at(c).is_some(),
            cmd: c.clone(),
            hits: m.hits,
        })
        .collect()
}

pub fn remember(recent: &[String], id: &str, max: usize) -> Vec<String> {
    std::iter::once(id.to_string())
        .chain(recent.iter().filter(|x| *x != id).cloned())
        .take(max)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cmd(id: &str, label: &str) -> Command {
        Command {
            id: id.into(),
            label: label.into(),
            key: None,
            from: None,
        }
    }

    fn found(kind: &'static str, label: &str) -> Command {
        let note = String::new();
        Command {
            from: Some(From { kind, note }),
            ..cmd(&format!("{kind}:{label}"), label)
        }
    }

    #[test]
    fn finds_one_row_of_each_kind() {
        let mut cmds = vec![cmd("page", "Codex: Plan"), cmd("action", "Chat: Plan a Chat")];
        for kind in ["Meeting", "Open chat", "Chat", "Task", "Library", "Routine"] {
            cmds.push(found(kind, "Plan the week"));
        }
        let ids = |q: &str| -> Vec<String> {
            let rows = rank_commands(&cmds, q, &[], MAX_ROWS);
            rows.into_iter().map(|r| r.cmd.id).collect()
        };
        let all = ids("plan");
        assert_eq!(all.len(), 8);
        assert_eq!(all[..2], ["page", "action"]);
        // Only a page or an action is found by letters in between.
        assert_eq!(ids("cpln"), ["page", "action"]);
    }

    #[test]
    fn one_kind_leaves_room_for_the_others() {
        let mut cmds: Vec<Command> = (0..20).map(|n| found("Meeting", &format!("Standup {n}"))).collect();
        cmds.push(found("Task", "Write notes after the standup"));
        let rows = rank_commands(&cmds, "standup", &[], MAX_ROWS);
        assert_eq!(rows.len(), MAX_KIND + 1);
        assert_eq!(rows[MAX_KIND].cmd.from.as_ref().unwrap().kind, "Task");
    }

    #[test]
    fn word_start_beats_inside_a_word() {
        let start = match_command("View: Show Explorer", "show", true).unwrap();
        let inside = match_command("View: Showcase", "how", true).unwrap();
        assert_eq!(start.hits, vec![6, 7, 8, 9]);
        assert!(start.score > inside.score);
    }

    #[test]
    fn phrase_beats_scattered_words() {
        let phrase = match_command("Editor: Go to Type Definition", "go to type definition", true)
            .unwrap()
            .score;
        let scattered = match_command("TypeScript: Go to Source Definition", "go to type definition", true)
            .unwrap()
            .score;
        assert!(phrase > scattered);
        assert!(scattered > 0.0);
    }

    #[test]
    fn subsequence_scores_below_substring() {
        let sub = match_command("Chat: Compact Context", "cct", true).unwrap();
        assert_eq!(sub.hits, vec![0, 6, 12]);
        assert!(sub.score < match_command("Chat: Compact Context", "compact", true).unwrap().score);
        assert!(match_command("Chat: Stop the Agent", "xyz", true).is_none());
    }

    #[test]
    fn recent_first_then_order_or_score() {
        let cmds = [
            cmd("a", "View: Explorer"),
            cmd("b", "View: Search"),
            cmd("c", "Chat: Stop"),
        ];
        let ids = |rows: Vec<Row>| rows.into_iter().map(|r| r.cmd.id).collect::<Vec<_>>();
        assert_eq!(ids(rank_commands(&cmds, "", &[], 2)), ["a", "b"]);
        let recent = ["c".to_string(), "b".to_string()];
        let rows = rank_commands(&cmds, "", &recent, MAX_ROWS);
        assert_eq!(rows.iter().map(|r| r.recent).collect::<Vec<_>>(), [true, true, false]);
        assert_eq!(ids(rows), ["c", "b", "a"]);
        assert_eq!(ids(rank_commands(&cmds, "view", &recent, MAX_ROWS)), ["b", "a"]);
    }

    #[test]
    fn remember_moves_to_front_and_caps() {
        let r = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(remember(&r(&["a", "b", "c"]), "b", MAX_ROWS), r(&["b", "a", "c"]));
        assert_eq!(remember(&r(&["a", "b"]), "c", 2), r(&["c", "a"]));
    }
}
