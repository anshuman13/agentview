// The files of a message as rows: the ones that are there, by their marks in the text, and the ones on their way. The
// phone has the same (`chat/composer/FileRows.kt`), and both read `shared/fixtures/file-rows.json`.
use std::sync::LazyLock;

use regex::Regex;

// What the server takes (`server/src/http/body.ts`).
pub const MAX_FILE: u64 = 100_000_000;
const ROWS: usize = 3;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum State {
    Ready,
    Uploading,
    Failed,
    // Over the limit: it is never sent, and the message goes without it.
    Large,
}

impl State {
    pub fn of(size: u64) -> Self {
        if size > MAX_FILE { Self::Large } else { Self::Uploading }
    }
}

// Where a file is kept: its place in the marks, or the id it got when it was picked.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum At {
    Mark(usize),
    Picked(usize),
}

pub struct File {
    pub at: At,
    pub name: String,
    pub image: bool,
    pub state: State,
}

// All files in the order they were picked. Each one on its way comes with the number of marks before it.
pub fn listed(marks: &[String], picked: impl IntoIterator<Item = (usize, File)>) -> Vec<File> {
    let mut picked = picked.into_iter().peekable();
    let mut out = Vec::new();
    for (i, mark) in marks.iter().enumerate() {
        while let Some((_, f)) = picked.next_if(|(before, _)| *before <= i) {
            out.push(f);
        }
        out.push(File {
            at: At::Mark(i),
            name: mark_name(mark),
            image: mark.starts_with("[Image"),
            state: State::Ready,
        });
    }
    out.extend(picked.map(|(_, f)| f));
    out
}

// The name the file had, without the date and code the server puts in front.
pub fn mark_name(mark: &str) -> String {
    static STAMP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\d{4}(-\d\d){5}-[0-9a-f]{6}-").unwrap());
    let path = mark.split_once(": ").map_or(mark, |(_, p)| p).trim_end_matches(']');
    let name = path.rsplit('/').next().unwrap_or(path);
    STAMP.replace(name, "").into_owned()
}

// The message waits while one of them is on its way or failed.
pub fn holds(files: &[File]) -> bool {
    files
        .iter()
        .any(|f| matches!(f.state, State::Uploading | State::Failed))
}

// What a row says. A file that is there says so only while the message waits for another.
pub fn says(state: State, holds: bool) -> &'static str {
    match state {
        State::Ready if holds => "Ready",
        State::Ready => "",
        State::Uploading => "Uploading",
        State::Failed => "Not uploaded",
        State::Large => "Too large",
    }
}

// The places of the files in the box, three at most. One that went wrong is always among them.
pub fn in_box(files: &[File]) -> Vec<usize> {
    let wrong = |i: &usize| matches!(files[*i].state, State::Failed | State::Large);
    let (first, rest): (Vec<usize>, Vec<usize>) = (0..files.len()).partition(wrong);
    let mut out: Vec<usize> = first.into_iter().chain(rest).take(ROWS).collect();
    out.sort_unstable();
    out
}

// The line under them that opens the rest, with what a file only seen there still does.
pub fn more(files: &[File]) -> Option<(String, &'static str)> {
    let shown = in_box(files);
    let busy = |all: bool| {
        let mut at = (0..files.len()).filter(|i| all || shown.contains(i));
        at.any(|i| files[i].state == State::Uploading)
    };
    let state = if busy(true) && !busy(false) {
        State::Uploading
    } else {
        State::Ready
    };
    (files.len() > ROWS).then(|| (format!("All {} files", files.len()), says(state, false)))
}

const MARK: &str = r"\[(?:Image|File): [^\]]+\]";
static ANY: LazyLock<Regex> = LazyLock::new(|| Regex::new(MARK).unwrap());
static LAST: LazyLock<Regex> = LazyLock::new(|| Regex::new(&format!(" ?(?:{MARK} ?)+$")).unwrap());

// A sent message: its words, and the files after them as one line, "8 photos", with their names. One file alone stays in
// the words and shows itself.
pub fn sent_files(text: &str) -> (&str, Option<(String, Vec<String>)>) {
    let Some(last) = LAST.find(text) else {
        return (text, None);
    };
    let marks: Vec<&str> = ANY.find_iter(last.as_str()).map(|m| m.as_str()).collect();
    if marks.len() < 2 {
        return (text, None);
    }
    let photos = marks.iter().all(|m| m.starts_with("[Image"));
    let line = format!("{} {}", marks.len(), if photos { "photos" } else { "files" });
    let names = marks.into_iter().map(mark_name).collect();
    (text[..last.start()].trim_end(), Some((line, names)))
}

// A message as the box keeps it: its words, and the marks of its files after them.
pub fn split_marks(text: &str) -> (String, Vec<String>) {
    static AMID: LazyLock<Regex> = LazyLock::new(|| Regex::new(&format!(" ?{MARK} ?")).unwrap());
    let body = LAST.replace(text, "");
    let marks = ANY.find_iter(text).map(|m| m.as_str().to_owned()).collect();
    (AMID.replace_all(&body, " ").into_owned(), marks)
}

pub fn join_marks(body: &str, marks: &[String]) -> String {
    let gap = if body.is_empty() || marks.is_empty() { "" } else { " " };
    let marks: String = marks.iter().map(|m| format!("{m} ")).collect();
    format!("{body}{gap}{marks}")
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    fn cases(name: &str) -> Vec<Value> {
        let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    fn texts(v: &Value) -> Vec<String> {
        serde_json::from_value(v.clone()).unwrap()
    }

    #[test]
    fn the_rows_are_those_of_the_phone() {
        for c in cases("file-rows") {
            let picked = c["picked"].as_array().unwrap().iter().enumerate().map(|(i, p)| {
                let file = File {
                    at: At::Picked(i),
                    name: p["name"].as_str().unwrap().to_owned(),
                    image: true,
                    state: if p["failed"] == true {
                        State::Failed
                    } else {
                        State::of(p["size"].as_u64().unwrap())
                    },
                };
                (p["before"].as_u64().unwrap().try_into().unwrap(), file)
            });
            let files = listed(&texts(&c["marks"]), picked);
            let holds = holds(&files);
            let rows: Vec<Value> = in_box(&files)
                .into_iter()
                .map(|i| json!([files[i].name, says(files[i].state, holds)]))
                .collect();
            let (more, state) = more(&files).unzip();
            assert_eq!(json!(rows), c["rows"], "{}", c["name"]);
            assert_eq!(json!(more), c["more"], "{}", c["name"]);
            assert_eq!(state.unwrap_or_default(), c["moreState"], "{}", c["name"]);
            assert_eq!(holds, c["holds"], "{}", c["name"]);
        }
    }

    #[test]
    fn the_files_of_a_sent_message_are_one_line() {
        for c in cases("sent-files") {
            let (words, files) = sent_files(c["text"].as_str().unwrap());
            assert_eq!(json!(words), c["words"], "{}", c["name"]);
            assert_eq!(json!(files.map(|(line, _)| line)), c["line"], "{}", c["name"]);
        }
    }

    #[test]
    fn marks_are_split_from_the_words_as_on_the_phone() {
        for c in cases("attachments") {
            let (body, marks) = split_marks(c["text"].as_str().unwrap());
            assert_eq!(body, c["body"], "{}", c["name"]);
            assert_eq!(marks, texts(&c["marks"]), "{}", c["name"]);
            assert_eq!(join_marks(&body, &marks), c["joined"], "{}", c["name"]);
        }
    }
}
