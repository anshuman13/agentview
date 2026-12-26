use crate::chat::{asked, changes, read_first, sends_on_click};
use crate::protocol::{LiveChat, PendingRequest};
use crate::sidebar::NeedsRow;

// More does not fit beside Later.
const OPTIONS: usize = 2;
const OPTION_CHARS: usize = 40;
// A longer permission is read in its chat.
const FITS_CHARS: usize = 180;
const FITS_LINES: usize = 4;

// What can be answered without opening the chat.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ask {
    Pick {
        id: String,
        question: String,
        options: Vec<String>,
    },
    Allow {
        id: String,
        title: String,
    },
    Open,
}

impl Ask {
    pub fn id(&self) -> Option<&str> {
        match self {
            Self::Pick { id, .. } | Self::Allow { id, .. } => Some(id),
            Self::Open => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Call {
    // The listed session, which opens it.
    pub row: String,
    // The live chat an answer goes to.
    pub chat: String,
    pub title: String,
    // Whether it asks a question, or waits for something else.
    pub question: bool,
    pub text: String,
    pub at: i64,
    pub ask: Ask,
}

impl Call {
    pub fn of(r: &NeedsRow) -> Self {
        let request = r.live.and_then(|c| c.request.as_ref());
        Self {
            row: r.row.to_owned(),
            chat: r.id.to_owned(),
            title: if r.title.is_empty() { "New chat" } else { r.title }.to_owned(),
            question: matches!(request, Some(PendingRequest::Question { .. })),
            text: r.live.map(text_of).unwrap_or_default(),
            at: r.last_active as i64,
            ask: request.map_or(Ask::Open, ask_of),
        }
    }
}

fn ask_of(request: &PendingRequest) -> Ask {
    match request {
        PendingRequest::Question { id, questions, .. } if sends_on_click(questions) => {
            let q = &questions[0];
            let short = q.options.iter().all(|o| o.label.chars().count() <= OPTION_CHARS);
            if q.options.is_empty() || q.options.len() > OPTIONS || !short {
                return Ask::Open;
            }
            Ask::Pick {
                id: id.clone(),
                question: q.question.clone(),
                options: q.options.iter().map(|o| o.label.clone()).collect(),
            }
        }
        PendingRequest::Permission {
            id,
            tool_name,
            title,
            input,
            ..
        } if tool_name != "ExitPlanMode"
            && !read_first(request)
            && !title.is_empty()
            && changes(tool_name, input).is_empty() =>
        {
            let what = asked(tool_name, input);
            let fits = title.chars().count() + what.chars().count() <= FITS_CHARS && what.lines().count() < FITS_LINES;
            if fits {
                Ask::Allow {
                    id: id.clone(),
                    title: title.clone(),
                }
            } else {
                Ask::Open
            }
        }
        _ => Ask::Open,
    }
}

fn first_line(text: &str) -> Option<String> {
    text.lines().map(str::trim).find(|l| !l.is_empty()).map(str::to_owned)
}

// The question, the permission with what it is about, or why a build waits, in one line
// (`shared/fixtures/ask-words.json`).
pub(super) fn ask(c: &LiveChat) -> Option<String> {
    let label = || c.ask.clone().filter(|a| !a.is_empty());
    match &c.request {
        Some(PendingRequest::Question { questions, .. }) => {
            questions.first().and_then(|q| first_line(&q.question)).or_else(label)
        }
        Some(PendingRequest::Permission {
            tool_name,
            title,
            detail,
            input,
            ..
        }) if tool_name != "ExitPlanMode" => {
            let about = detail.as_deref().filter(|_| input.get("command").is_none());
            let what = about
                .and_then(first_line)
                .or_else(|| first_line(&asked(tool_name, input)));
            let said = first_line(title).into_iter().chain(what).collect::<Vec<_>>().join(" ");
            Some(said).filter(|t| !t.is_empty())
        }
        _ => label().or_else(|| first_line(c.rest.get("run")?["why"].as_str()?)),
    }
}

// The same, with all of what Allow would run.
fn text_of(c: &LiveChat) -> String {
    if let Some(
        request @ PendingRequest::Permission {
            tool_name,
            title,
            input,
            ..
        },
    ) = &c.request
        && matches!(ask_of(request), Ask::Allow { .. })
    {
        return format!("{title}\n{}", asked(tool_name, input)).trim_end().to_owned();
    }
    ask(c).unwrap_or_default()
}
