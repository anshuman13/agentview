// What the nav shows for a search, where the keys go next, and which page a guide's link opens.
use super::NavGroup;
use super::guides::GUIDES;

// The pages whose name has every word of the query, without the groups left empty.
pub fn filter(groups: Vec<NavGroup>, query: &str) -> Vec<NavGroup> {
    let query = query.to_lowercase();
    let words: Vec<&str> = query.split_whitespace().collect();
    groups
        .into_iter()
        .map(|(label, mut pages)| {
            pages.retain(|p| {
                let name = p.name.to_lowercase();
                words.iter().all(|w| name.contains(w))
            });
            (label, pages)
        })
        .filter(|(_, pages)| !pages.is_empty())
        .collect()
}

// The row after or before `at`, stopping at the ends; the first row when `at` is not shown.
pub fn step(slugs: &[&'static str], at: Option<&str>, down: bool) -> Option<&'static str> {
    let next = match slugs.iter().position(|s| Some(*s) == at) {
        Some(i) if down => (i + 1).min(slugs.len() - 1),
        Some(i) => i.saturating_sub(1),
        None => 0,
    };
    slugs.get(next).copied()
}

// The guide a link in `docs/design` points at: "layout.md" and "layout.md#grid" are the Layout page.
pub fn guide_link(url: &str) -> Option<&'static str> {
    let file = url.split('#').next()?.strip_suffix(".md")?;
    GUIDES.iter().map(|g| g.slug).find(|s| *s == file)
}
