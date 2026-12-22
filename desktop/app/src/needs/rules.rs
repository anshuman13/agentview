use crate::chat::asked;
use crate::protocol::{BuildRun, LiveChat, PendingRequest};
use crate::sidebar::{NeedsRow, Page, RowState};
use crate::store::Chats;

// The most rows of a list; the rest is a count.
pub const SHOWN: usize = 3;

// Where the lists stand. Their order is taken when this changes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Place {
    Home,
    // The open chat, by id, while it has no messages.
    Chat(String),
}

pub fn place(page: Page, chats: &Chats) -> Option<Place> {
    match page {
        Page::Home => Some(Place::Home),
        // Beside the editor the chat shows too.
        p if (p == Page::Chat || p.is_workspace()) && chats.fresh() => Some(Place::Chat(chats.session.id.clone())),
        _ => None,
    }
}

// One row as drawn.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Line {
    pub row: String,
    pub title: String,
    pub state: RowState,
    // The folder's name.
    pub project: String,
    // What it asks, last said or works on.
    pub text: String,
    // How far a running chat is.
    pub progress: String,
}

impl Line {
    pub fn of(r: &NeedsRow, state: RowState, builds: &[BuildRun]) -> Self {
        let running = r.live.filter(|_| state == RowState::Running);
        Self {
            row: r.row.to_owned(),
            title: if r.title.is_empty() { "New chat" } else { r.title }.to_owned(),
            state,
            project: r
                .cwd
                .trim_end_matches('/')
                .rsplit('/')
                .next()
                .unwrap_or_default()
                .to_owned(),
            text: match state {
                RowState::Needs => r.live.and_then(ask).unwrap_or_else(|| "Needs you".into()),
                // Its last reply is from before the failure.
                RowState::Failed => "Failed".into(),
                RowState::Finished => r
                    .live
                    .and_then(|c| first_line(c.last.as_deref()?))
                    .unwrap_or_else(|| "Finished".into()),
                RowState::Running => running.and_then(|c| works_on(c, builds)).unwrap_or_default(),
            },
            progress: running.map(progress).unwrap_or_default(),
        }
    }
}

fn first_line(text: &str) -> Option<String> {
    text.lines().map(str::trim).find(|l| !l.is_empty()).map(str::to_owned)
}

// The question, the permission with what it is for, or why a build waits.
fn ask(c: &LiveChat) -> Option<String> {
    let label = || c.ask.clone().filter(|a| !a.is_empty());
    match &c.request {
        Some(PendingRequest::Question { questions, .. }) => {
            questions.first().and_then(|q| first_line(&q.question)).or_else(label)
        }
        Some(PendingRequest::Permission { tool_name, input, .. }) if tool_name != "ExitPlanMode" => {
            let what = first_line(&asked(tool_name, input));
            Some(label().into_iter().chain(what).collect::<Vec<_>>().join(" · ")).filter(|t| !t.is_empty())
        }
        _ => label().or_else(|| first_line(c.rest.get("run")?["why"].as_str()?)),
    }
}

// A build's task, else what the chat says it does now, else its status.
fn works_on(c: &LiveChat, builds: &[BuildRun]) -> Option<String> {
    let run = c.rest.get("run").and_then(|r| r["id"].as_str());
    let build = builds.iter().find(|b| Some(b.id.as_str()) == run);
    let now = c.rest.get("now").and_then(|n| n["text"].as_str());
    [build.and_then(|b| b.task.as_deref()), now, Some(c.status.as_str())]
        .into_iter()
        .flatten()
        .find_map(first_line)
}

// "7 of 18 · 2 agents": the build's tasks or the chat's own list, and its subagents.
fn progress(c: &LiveChat) -> String {
    let build = c
        .rest
        .get("run")
        .and_then(|r| r["progress"].as_str())
        .map(str::to_owned);
    let todos = c.rest.get("todos");
    let own = todos.and_then(|t| Some(format!("{} of {}", t["done"].as_u64()?, t["total"].as_u64()?)));
    let agents = match c.agents {
        0 => None,
        1 => Some("1 agent".to_owned()),
        n => Some(format!("{n} agents")),
    };
    build.or(own).into_iter().chain(agents).collect::<Vec<_>>().join(" · ")
}

// One list, whose rows keep their order for as long as it is open: a new one goes last.
#[derive(Debug, Default)]
pub struct List {
    order: Vec<String>,
    // The first `SHOWN`.
    pub rows: Vec<Line>,
    pub more: usize,
}

impl List {
    // Whether what it shows changed.
    pub fn take(&mut self, mut lines: Vec<Line>) -> bool {
        let at = |l: &Line| self.order.iter().position(|o| *o == l.row).unwrap_or(usize::MAX);
        lines.sort_by_key(at);
        self.order = lines.iter().map(|l| l.row.clone()).collect();
        let more = lines.len().saturating_sub(SHOWN);
        lines.truncate(SHOWN);
        let changed = lines != self.rows || more != self.more;
        (self.rows, self.more) = (lines, more);
        changed
    }
}
