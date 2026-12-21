// Ports of web's `paletteLogic.ts` command ranking: word-start and subsequence matching, recent commands first.
#[derive(Debug, Clone, PartialEq)]
pub struct Command {
    pub id: String,
    pub label: String,
    pub key: Option<&'static str>,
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

fn boundary(lower: &[char], i: usize) -> bool {
    i == 0 || !lower[i - 1].is_ascii_lowercase() && !lower[i - 1].is_ascii_digit()
}

fn find_from(hay: &[char], w: &[char], from: usize) -> Option<usize> {
    (from..=hay.len().checked_sub(w.len())?).find(|&i| hay[i..i + w.len()] == *w)
}

fn match_word(lower: &[char], w: &[char]) -> Option<Match> {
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
    if best.is_some() {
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

pub fn match_command(label: &str, query: &str) -> Option<Match> {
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
        let m = match_word(&lower, w)?;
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
        .filter_map(|c| match_command(&c.label, query).map(|m| (c, m)))
        .collect();
    rows.sort_by(|(a, ma), (b, mb)| match (at(a), at(b)) {
        (Some(x), Some(y)) if query.trim().is_empty() => x.cmp(&y),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (x, y) => mb.score.total_cmp(&ma.score).then(x.cmp(&y)),
    });
    rows.into_iter()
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
        }
    }

    #[test]
    fn word_start_beats_inside_a_word() {
        let start = match_command("View: Show Explorer", "show").unwrap();
        let inside = match_command("View: Showcase", "how").unwrap();
        assert_eq!(start.hits, vec![6, 7, 8, 9]);
        assert!(start.score > inside.score);
    }

    #[test]
    fn phrase_beats_scattered_words() {
        let phrase = match_command("Editor: Go to Type Definition", "go to type definition")
            .unwrap()
            .score;
        let scattered = match_command("TypeScript: Go to Source Definition", "go to type definition")
            .unwrap()
            .score;
        assert!(phrase > scattered);
        assert!(scattered > 0.0);
    }

    #[test]
    fn subsequence_scores_below_substring() {
        let sub = match_command("Chat: Compact Context", "cct").unwrap();
        assert_eq!(sub.hits, vec![0, 6, 12]);
        assert!(sub.score < match_command("Chat: Compact Context", "compact").unwrap().score);
        assert!(match_command("Chat: Stop the Agent", "xyz").is_none());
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
