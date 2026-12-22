// Hover, go to definition, diagnostics and the rules of the completion list (assist.rs) through the server's `/api/ts` (tsserver or pyright, picked
// by the server from the path), so no language server runs in the app.
use std::rc::Rc;

use gpui_kit::component::input::{DefinitionProvider, EditorState, HoverProvider, Position, Rope, RopeExt};
use gpui_kit::*;
use lsp_types::{CompletionItem, Hover, HoverContents, LocationLink, MarkupContent, MarkupKind, Range, TextEdit, Uri};

use crate::net::{Api, TsCompletion, TsDiagnostic, TsSpan};

// Opens a file at a 1-based line and column.
pub type OpenAt = Rc<dyn Fn(&str, usize, usize, &mut Window, &mut App)>;

pub struct Lang {
    pub api: Api,
    pub chat: String,
    pub path: String,
}

impl Lang {
    fn ask<T: Send + 'static>(
        &self,
        text: &Rope,
        offset: usize,
        op: &'static str,
        cx: &App,
        map: impl FnOnce(crate::net::TsReply) -> T + Send + 'static,
    ) -> Task<Result<T>> {
        let (api, chat, path) = (self.api.clone(), self.chat.clone(), self.path.clone());
        let pos = text.offset_to_offset_utf16(offset);
        let text = text.to_string();
        cx.background_spawn(async move {
            api.ts(&chat, &path, &text, op, pos)
                .map(map)
                .map_err(|e| anyhow::anyhow!(e.to_string()))
        })
    }
}

impl HoverProvider for Lang {
    fn hover(&self, text: &Rope, offset: usize, _: &mut Window, cx: &mut App) -> Task<Result<Option<Hover>>> {
        let lang = lang_id(&self.path);
        self.ask(text, offset, "quickinfo", cx, move |r| {
            r.info.filter(|i| !i.text.is_empty()).map(|i| Hover {
                contents: HoverContents::Markup(MarkupContent {
                    kind: MarkupKind::Markdown,
                    value: hover_markdown(&i.text, &i.docs, lang),
                }),
                range: None,
            })
        })
    }
}

impl DefinitionProvider for Lang {
    fn definitions(&self, text: &Rope, offset: usize, _: &mut Window, cx: &mut App) -> Task<Result<Vec<LocationLink>>> {
        self.ask(text, offset, "definition", cx, |r| {
            r.spans.unwrap_or_default().iter().filter_map(location).collect()
        })
    }
}

// The editor's providers for a file the server answers language requests for.
pub fn attach(state: &mut EditorState, lang: Lang, open: OpenAt) {
    let own = lang.path.clone();
    let lang = Rc::new(lang);
    let lsp = state.lsp_mut();
    lsp.hover_provider = Some(lang.clone());
    lsp.definition_provider = Some(lang);
    // A definition in another file opens it; one in this file falls through to the editor's own caret move.
    lsp.show_document = Some(Rc::new(move |p, window, cx| {
        let Some(path) = uri_path(&p.uri) else {
            return false;
        };
        if path == own {
            return false;
        }
        let at = p
            .selection
            .map_or((1, 1), |r| (r.start.line as usize + 1, r.start.character as usize + 1));
        let open = open.clone();
        window.defer(cx, move |window, cx| open(&path, at.0, at.1, window, cx));
        true
    }));
}

// Puts the server's diagnostics on the editor, replacing the ones it held.
pub fn show_diagnostics(state: &mut EditorState, diags: &[TsDiagnostic], cx: &mut Context<EditorState>) {
    let text = state.text().clone();
    let Some(set) = state.diagnostics_mut() else {
        return;
    };
    set.reset(&text);
    set.extend(diags.iter().map(|d| lsp_diagnostic(&text, d)));
    cx.notify();
}

pub fn is_word(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '$'
}

// The byte offset where the identifier before the end of `before` starts.
pub fn word_start(before: &str) -> usize {
    before
        .char_indices()
        .rev()
        .take_while(|(_, c)| is_word(*c))
        .last()
        .map_or(before.len(), |(i, _)| i)
}

// The 0-based char column of a 1-based UTF-16 column in `line`.
pub fn char_col(line: &str, col16: u32) -> u32 {
    let mut units = 0;
    let mut chars = 0;
    for c in line.chars() {
        if units + 1 >= col16 as usize {
            break;
        }
        units += c.len_utf16();
        chars += 1;
    }
    chars
}

fn position(text: &Rope, line: u32, col16: u32) -> Position {
    let row = line.saturating_sub(1);
    let s = if (row as usize) < text.lines_len() {
        text.slice_line(row as usize).to_string()
    } else {
        String::new()
    };
    Position::new(row, char_col(&s, col16))
}

fn lsp_diagnostic(text: &Rope, d: &TsDiagnostic) -> lsp_types::Diagnostic {
    let severity = match d.severity.as_str() {
        "error" => lsp_types::DiagnosticSeverity::ERROR,
        "warning" => lsp_types::DiagnosticSeverity::WARNING,
        _ => lsp_types::DiagnosticSeverity::INFORMATION,
    };
    let code = d.rule.clone().map_or(
        lsp_types::NumberOrString::Number(d.code as i32),
        lsp_types::NumberOrString::String,
    );
    lsp_types::Diagnostic {
        range: Range::new(position(text, d.line, d.col), position(text, d.end_line, d.end_col)),
        severity: Some(severity),
        code: Some(code),
        message: d.message.clone(),
        ..Default::default()
    }
}

// The completions that fit the typed word, since the server answers with every name in scope: the index of each name
// that starts with it first, then of those that hold its letters in order.
pub fn matching(items: &[TsCompletion], typed: &str) -> Vec<usize> {
    let typed = typed.to_lowercase();
    let rank = |name: &str| {
        let name = name.to_lowercase();
        if name.starts_with(&typed) {
            return Some(0);
        }
        let mut letters = name.chars();
        typed.chars().all(|t| letters.any(|l| l == t)).then_some(1)
    };
    let mut ranked: Vec<(i32, usize)> = (items.iter().enumerate())
        .filter_map(|(i, c)| rank(&c.name).map(|r| (r, i)))
        .collect();
    ranked.sort_unstable();
    ranked.into_iter().map(|(_, i)| i).collect()
}

// The name in place of `range`, with the edits that add its import.
pub fn completion_item(c: &TsCompletion, range: Range, import: Vec<TextEdit>) -> CompletionItem {
    // Snippet bodies carry VS Code placeholders the editor does not expand, so a snippet inserts its name.
    let new_text = c
        .insert
        .clone()
        .filter(|_| !c.snippet)
        .unwrap_or_else(|| c.name.clone());
    CompletionItem {
        label: c.name.clone(),
        text_edit: Some(TextEdit::new(range, new_text).into()),
        additional_text_edits: Some(import),
        ..Default::default()
    }
}

pub fn lang_id(path: &str) -> &'static str {
    if path.ends_with(".py") || path.ends_with(".pyi") {
        "python"
    } else {
        "ts"
    }
}

pub fn hover_markdown(text: &str, docs: &str, lang: &str) -> String {
    let code = format!("```{lang}\n{text}\n```");
    if docs.is_empty() {
        code
    } else {
        format!("{code}\n\n{docs}")
    }
}

pub fn path_uri(path: &str) -> Option<Uri> {
    format!("file:///{}", crate::net::enc(path).replace("%2F", "/"))
        .parse()
        .ok()
}

pub fn uri_path(uri: &Uri) -> Option<String> {
    let s = uri.as_str().strip_prefix("file:///")?;
    let mut out = Vec::new();
    let mut i = 0;
    while i < s.len() {
        match s.get(i + 1..i + 3).filter(|_| s.as_bytes()[i] == b'%') {
            Some(hex) if u8::from_str_radix(hex, 16).is_ok() => {
                out.push(u8::from_str_radix(hex, 16).ok()?);
                i += 3;
            }
            _ => {
                out.push(s.as_bytes()[i]);
                i += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

// A definition span as a location; the column stays in UTF-16 units, as the target file's text is not at hand.
fn location(s: &TsSpan) -> Option<LocationLink> {
    let at = |l: u32, c: u32| Position::new(l.saturating_sub(1), c.saturating_sub(1));
    let range = Range::new(at(s.line, s.col), at(s.end_line, s.end_col));
    Some(LocationLink {
        origin_selection_range: None,
        target_uri: path_uri(&s.path)?,
        target_range: range,
        target_selection_range: range,
    })
}
