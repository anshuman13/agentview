// The commit graph's lane layout, as web's `graph/lanes.ts`: a commit takes the first lane waiting for it (or a free
// one), its first parent keeps the lane, other parents join a lane already waiting for them or open one, and a stash
// sits on a lane right of its parent's. The lanes carry over, so a next page lays out as if it came with the first.
use std::collections::HashSet;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Half {
    Top,
    Bottom,
}

// A line in the row's top half (lane `from` at the top edge to `to` at the middle) or bottom half (`from` at the
// middle to `to` at the bottom edge); `tone` is the lane whose colour it takes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LaneLine {
    pub half: Half,
    pub from: usize,
    pub to: usize,
    pub tone: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LaneRow {
    pub lane: usize,
    pub width: usize,
    pub lines: Vec<LaneLine>,
}

pub struct Laid<'a> {
    pub hash: &'a str,
    pub parents: &'a [String],
    pub stash: bool,
}

type Lanes = Vec<Option<String>>;

fn slot(lanes: &mut Lanes, hash: &str) -> usize {
    side_slot(lanes, None, hash)
}

fn side_slot(lanes: &mut Lanes, after: Option<usize>, hash: &str) -> usize {
    let free = lanes
        .iter()
        .enumerate()
        .position(|(i, h)| h.is_none() && after.is_none_or(|a| i > a));
    match free {
        Some(i) => {
            lanes[i] = Some(hash.to_owned());
            i
        }
        None => {
            lanes.push(Some(hash.to_owned()));
            lanes.len() - 1
        }
    }
}

fn find(lanes: &Lanes, hash: &str) -> Option<usize> {
    lanes.iter().position(|h| h.as_deref() == Some(hash))
}

fn stash_slot(lanes: &mut Lanes, reserved: &mut HashSet<String>, c: &Laid) -> usize {
    let base = c.parents.first().map_or("", String::as_str);
    if find(lanes, base).is_none() {
        slot(lanes, base);
        reserved.insert(base.to_owned());
    }
    let at = find(lanes, base);
    side_slot(lanes, at, c.hash)
}

pub fn layout(prev: &Lanes, commits: &[Laid]) -> (Vec<LaneRow>, Lanes) {
    let mut lanes = prev.clone();
    let mut reserved = HashSet::new();
    let rows = commits
        .iter()
        .map(|c| {
            let above = lanes.clone();
            let lane = match find(&above, c.hash) {
                Some(l) => l,
                None if c.stash => stash_slot(&mut lanes, &mut reserved, c),
                None => slot(&mut lanes, c.hash),
            };
            let mut lines = Vec::new();
            for (i, h) in above.iter().enumerate() {
                let Some(h) = h else { continue };
                let line = |half, to| LaneLine {
                    half,
                    from: i,
                    to,
                    tone: i,
                };
                if h == c.hash {
                    lines.push(line(Half::Top, lane));
                    if i != lane {
                        lanes[i] = None;
                    }
                } else {
                    lines.push(line(Half::Top, i));
                    lines.push(line(Half::Bottom, i));
                }
            }
            // A reserved lane starts at this dot, so nothing comes down into it.
            if reserved.remove(c.hash)
                && let Some(at) = lines.iter().position(|l| l.half == Half::Top && l.from == lane)
            {
                lines.remove(at);
            }
            lanes[lane] = None;
            for (n, p) in c.parents.iter().enumerate() {
                let known = if n == 0 { Some(lane) } else { find(&lanes, p) };
                let to = known.unwrap_or_else(|| slot(&mut lanes, p));
                lanes[to] = Some(p.clone());
                lines.push(LaneLine {
                    half: Half::Bottom,
                    from: lane,
                    to,
                    tone: to,
                });
            }
            while lanes.last().is_some_and(Option::is_none) {
                lanes.pop();
            }
            let width = above.len().max(lanes.len()).max(lane + 1);
            LaneRow { lane, width, lines }
        })
        .collect();
    (rows, lanes)
}

#[cfg(test)]
mod tests {
    use super::{Half, Laid, layout};

    fn laid(spec: &[(&str, &[&str])]) -> Vec<(String, Vec<String>)> {
        spec.iter()
            .map(|(h, ps)| (h.to_string(), ps.iter().map(|p| p.to_string()).collect()))
            .collect()
    }

    fn run(commits: &[(String, Vec<String>)]) -> Vec<super::LaneRow> {
        let laid: Vec<Laid> = commits
            .iter()
            .map(|(h, ps)| Laid {
                hash: h,
                parents: ps,
                stash: false,
            })
            .collect();
        layout(&Vec::new(), &laid).0
    }

    #[test]
    fn a_side_branch_takes_lane_1_and_joins_its_fork_point() {
        let rows = run(&laid(&[
            ("m2", &["m1"]),
            ("f1", &["base"]),
            ("m1", &["base"]),
            ("base", &[]),
        ]));
        assert_eq!(rows.iter().map(|r| r.lane).collect::<Vec<_>>(), [0, 1, 0, 0]);
        let tops: Vec<_> = rows[3]
            .lines
            .iter()
            .filter(|l| l.half == Half::Top)
            .map(|l| (l.from, l.to))
            .collect();
        assert_eq!(tops, [(0, 0), (1, 0)]);
        assert_eq!(rows[3].width, 2);
    }

    #[test]
    fn an_octopus_merge_opens_one_lane_per_extra_parent() {
        let rows = run(&laid(&[
            ("o", &["a", "b", "d"]),
            ("d", &["r"]),
            ("b", &["r"]),
            ("a", &["r"]),
            ("r", &[]),
        ]));
        let bottoms: Vec<_> = rows[0]
            .lines
            .iter()
            .filter(|l| l.half == Half::Bottom)
            .map(|l| (l.from, l.to))
            .collect();
        assert_eq!(bottoms, [(0, 0), (0, 1), (0, 2)]);
        assert_eq!(rows.iter().map(|r| r.lane).collect::<Vec<_>>(), [0, 2, 1, 0, 0]);
        assert_eq!(rows[4].width, 3);
    }

    #[test]
    fn pages_laid_out_one_after_another_match_one_page() {
        let commits = laid(&[
            ("m3", &["m2", "f2"]),
            ("f2", &["f1"]),
            ("m2", &["m1"]),
            ("f1", &["m1"]),
            ("t1", &["m1"]),
            ("m1", &["root"]),
            ("root", &[]),
        ]);
        let all: Vec<Laid> = commits
            .iter()
            .map(|(h, ps)| Laid {
                hash: h,
                parents: ps,
                stash: false,
            })
            .collect();
        let (whole, _) = layout(&Vec::new(), &all);
        for cut in 1..all.len() {
            let (mut first, state) = layout(&Vec::new(), &all[..cut]);
            first.extend(layout(&state, &all[cut..]).0);
            assert_eq!(first, whole, "cut {cut}");
        }
    }
}
