use serde::Deserialize;

#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize)]
#[serde(default)]
pub struct Finding {
    pub file: String,
    pub line: usize,
    pub summary: String,
    pub failure: Option<String>,
    pub weight: Option<String>,
    pub code: Option<FoundCode>,
}

// The lines around a finding.
#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize)]
pub struct FoundCode {
    pub lines: Vec<String>,
}

// What a review found, the most serious first. `findings` has those that wait for you, `done` counts the others, and
// `chat` is the one that did the review.
#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize)]
#[serde(default)]
pub struct ReviewFindings {
    pub target: String,
    pub at: i64,
    pub findings: Vec<Finding>,
    pub done: usize,
    pub chat: Option<String>,
}
