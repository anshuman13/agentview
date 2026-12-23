// Amend: the message box holds the last commit's whole message until the amend goes through or is cancelled. What stood in
// the box before comes back then, and an edited message is kept for the next Amend of the same commit.
use gpui_kit::*;

use super::super::files::fetch;
use super::{Changes, Draft, Keys, rules};
use crate::net::{Api, GraphPage, NetResult};

pub struct Amending {
    pub hash: String,
    pub title: String,
    // The commit's own message.
    original: String,
    // What stood in the box before.
    kept: String,
}

// The last commit as the graph gave it, until that is read all unknown.
#[derive(Default)]
pub struct LastCommit {
    // The hash of an unpushed one, and none for one that is pushed.
    hash: Option<Option<String>>,
    parents: Option<usize>,
    // Why it cannot be amended.
    pub blocked: Option<&'static str>,
}

impl LastCommit {
    pub fn new(g: &GraphPage, parents: Option<usize>) -> Self {
        Self {
            hash: Some(g.local.first().cloned()),
            parents,
            blocked: rules::no_amend(g, parents),
        }
    }

    pub fn known(&self) -> Option<(String, usize)> {
        Some((self.hash.clone()??, self.parents?))
    }
}

// How many parents the last commit has. The page holds the newest commit of all branches, which is often another one, so
// this asks for its details unless it is `known`.
pub fn parents(api: &Api, chat: &str, g: &GraphPage, known: Option<(String, usize)>) -> Option<usize> {
    let hash = g.local.first()?;
    if let Some((_, n)) = known.filter(|(h, _)| h == hash) {
        return Some(n);
    }
    if let Some(c) = g.commits.iter().find(|c| c.hash == *hash) {
        return Some(c.parents.len());
    }
    api.commit_details(chat, hash).ok().map(|d| d.parents.len())
}

// The last commit's hash and whole message, or why it cannot be amended.
fn read(api: &Api, chat: &str) -> NetResult<(String, String)> {
    let g = api.graph(chat, 0, 1)?;
    let (Some(hash), None) = (g.local.first(), rules::no_amend(&g, None)) else {
        return Err(rules::no_amend(&g, None).unwrap_or_default().into());
    };
    let d = api.commit_details(chat, hash)?;
    match rules::no_amend(&g, Some(d.parents.len())) {
        Some(why) => Err(why.into()),
        None => Ok((hash.clone(), d.message)),
    }
}

// Refuses once another commit came on top of `hash`, such as one an agent made: the amend would rewrite that one.
pub fn still_last(api: &Api, chat: &str, hash: &str) -> NetResult<()> {
    match api.graph(chat, 0, 1)?.local.first() {
        Some(now) if now != hash => Err("there is a newer commit. Cancel, then amend again".into()),
        // The server says why a pushed one is refused.
        _ => Ok(()),
    }
}

impl Changes {
    // The box stays as it is until the message is read, so nothing typed meanwhile is lost, nor when it cannot be read.
    pub(super) fn start_amend(&mut self, cx: &mut Context<Self>) {
        if self.amend.is_some() || self.busy.is_some() || self.stopped.is_some() || self.chat.is_empty() {
            return;
        }
        let (api, chat) = (self.api.clone(), self.chat.clone());
        self.busy = Some("amend");
        self.error = None;
        self.done = None;
        cx.notify();
        let asked = chat.clone();
        fetch(
            cx,
            move || read(&api, &chat).map_err(|e| e.to_string()),
            move |c, r, cx| {
                c.busy = None;
                cx.notify();
                if c.chat != asked {
                    return;
                }
                let (hash, original) = match r {
                    Ok(read) => read,
                    Err(e) => return c.refuse(Some(rules::refused("amend", &e))),
                };
                let kept = c.text(cx);
                c.drafted = Some(Draft {
                    text: c.edits.get(&hash).unwrap_or(&original).clone(),
                    keys: Keys::Title,
                });
                c.amend = Some(Amending {
                    title: original.lines().next().unwrap_or_default().to_owned(),
                    hash,
                    original,
                    kept,
                });
            },
        );
    }

    // Back to what stood in the box before.
    pub(super) fn end_amend(&mut self, cx: &mut Context<Self>) {
        let text = self.text(cx);
        let Some(a) = self.amend.take() else { return };
        self.queued = None;
        let edited = !text.trim().is_empty() && text != a.original;
        // Amend cannot come back to a commit that is no longer the last, so its text stays in the box.
        let gone = self.last.hash.as_ref().is_some_and(|h| h.as_ref() != Some(&a.hash));
        let mut back = a.kept;
        if edited && gone {
            back = rules::together(&back, &text);
        } else if edited {
            self.edits.insert(a.hash, text);
        } else {
            self.edits.remove(&a.hash);
        }
        self.drafted = Some(Draft {
            text: back,
            keys: Keys::Stay,
        });
        cx.notify();
    }

    pub(super) fn cancel_amend(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        // Too late to take back.
        if self.busy != Some("commit") && self.amend.is_some() {
            self.end_amend(cx);
            self.error = None;
        }
        self.focus.focus(window, cx);
    }

    // Empties the message of `chat` after its commit went through, or gives back what an amend had put aside. Text typed
    // while the commit ran stays.
    pub(super) fn clear_sent(&mut self, chat: &str, cx: &mut Context<Self>) {
        let Some((sent, hash)) = self.sending.take() else {
            return;
        };
        let shown = self.chat == chat;
        let before = if shown {
            self.text(cx)
        } else {
            self.texts.remove(chat).unwrap_or_default()
        };
        let unsent = |text: String| if text == sent { String::new() } else { text };
        let text = match hash {
            None => unsent(before.clone()),
            Some(hash) => {
                let edited = self.edits.remove(&hash).unwrap_or_default();
                match self.amend.take_if(|a| shown && a.hash == hash) {
                    Some(a) => rules::together(&a.kept, &unsent(before.clone())),
                    // A switch to another chat ended the amend, and put its text with the edits.
                    None => rules::together(&before, &unsent(edited)),
                }
            }
        };
        if !shown {
            self.texts.insert(chat.to_owned(), text);
        } else if text != before {
            self.drafted = Some(Draft { text, keys: Keys::Stay });
        }
    }
}
