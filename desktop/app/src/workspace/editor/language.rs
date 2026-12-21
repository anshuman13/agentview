// Completions, hover, go to definition and diagnostics through the server's `/api/ts` (tsserver or pyright, picked
// by the server from the path), so no language server runs in the app.
use std::rc::Rc;

use gpui_kit::component::input::{
    CompletionProvider, DefinitionProvider, EditorState, HoverProvider, Position, Rope, RopeExt,
};
use gpui_kit::*;
use lsp_types::{
    CompletionContext, CompletionItem, CompletionItemKind, CompletionResponse, CompletionTextEdit, Hover,
    HoverContents, LocationLink, MarkupContent, MarkupKind, Range, TextEdit, Uri,
};

use crate::net::{Api, TsCompletion, TsDiagnostic, TsInfo, TsSpan};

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

impl CompletionProvider for Lang {
    fn completions(
        &self,
        text: &Rope,
        offset: usize,
        _: CompletionContext,
        _: &mut Window,
        cx: &mut App,
    ) -> Task<Result<CompletionResponse>> {
        let start = word_start(&text.slice(..offset).to_string());
        let range = Range::new(text.offset_to_position(start), text.offset_to_position(offset));
        let typed = text.slice(start..offset).to_string();
        self.ask(text, offset, "completions", cx, move |r| {
            let items = matching(r.completions.unwrap_or_default(), &typed);
            CompletionResponse::Array(items.iter().map(|c| completion_item(c, range)).collect())
        })
    }

    fn is_completion_trigger(&self, _: usize, new_text: &str, _: &mut App) -> bool {
        new_text == "." || new_text.chars().next().is_some_and(is_word)
    }
}

impl HoverProvider for Lang {
    fn hover(&self, text: &Rope, offset: usize, _: &mut Window, cx: &mut App) -> Task<Result<Option<Hover>>> {
        let lang = lang_id(&self.path);
        self.ask(text, offset, "quickinfo", cx, move |r| {
            r.info.filter(|i| !i.text.is_empty()).map(|i| Hover {
                contents: HoverContents::Markup(MarkupContent {
                    kind: MarkupKind::Markdown,
                    value: hover_markdown(&i, lang),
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
    lsp.completion_provider = Some(lang.clone());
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

fn is_word(c: char) -> bool {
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

// The completions that fit the typed word, since the server answers with every name in scope and the menu shows what
// it is given: names that start with it first, then those that hold its letters in order.
pub fn matching(items: Vec<TsCompletion>, typed: &str) -> Vec<TsCompletion> {
    let typed = typed.to_lowercase();
    let rank = |name: &str| {
        let name = name.to_lowercase();
        if name.starts_with(&typed) {
            return Some(0);
        }
        let mut letters = name.chars();
        typed.chars().all(|t| letters.any(|l| l == t)).then_some(1)
    };
    let mut ranked: Vec<(i32, TsCompletion)> = items
        .into_iter()
        .filter_map(|c| rank(&c.name).map(|r| (r, c)))
        .collect();
    ranked.sort_by_key(|(r, _)| *r);
    ranked.into_iter().map(|(_, c)| c).collect()
}

pub fn completion_item(c: &TsCompletion, range: Range) -> CompletionItem {
    // Snippet bodies carry VS Code placeholders the editor does not expand, so a snippet inserts its name.
    let new_text = c
        .insert
        .clone()
        .filter(|_| !c.snippet)
        .unwrap_or_else(|| c.name.clone());
    CompletionItem {
        label: c.name.clone(),
        kind: Some(completion_kind(&c.kind)),
        sort_text: Some(c.sort.clone()),
        filter_text: Some(c.name.clone()),
        text_edit: Some(CompletionTextEdit::Edit(TextEdit { range, new_text })),
        ..Default::default()
    }
}

// tsserver's ScriptElementKind and pyright's completion kinds, as the editor's icons.
fn completion_kind(kind: &str) -> CompletionItemKind {
    match kind {
        "method" | "construct" => CompletionItemKind::METHOD,
        "function" | "local function" => CompletionItemKind::FUNCTION,
        "property" | "getter" | "setter" | "field" => CompletionItemKind::FIELD,
        "class" | "local class" => CompletionItemKind::CLASS,
        "interface" => CompletionItemKind::INTERFACE,
        "type" | "type parameter" | "alias" => CompletionItemKind::TYPE_PARAMETER,
        "enum" => CompletionItemKind::ENUM,
        "enum member" => CompletionItemKind::ENUM_MEMBER,
        "module" | "external module name" | "directory" => CompletionItemKind::MODULE,
        "keyword" => CompletionItemKind::KEYWORD,
        "const" | "constant" => CompletionItemKind::CONSTANT,
        "var" | "let" | "local var" | "parameter" | "variable" => CompletionItemKind::VARIABLE,
        "script" | "file" => CompletionItemKind::FILE,
        _ => CompletionItemKind::TEXT,
    }
}

fn lang_id(path: &str) -> &'static str {
    if path.ends_with(".py") || path.ends_with(".pyi") {
        "python"
    } else {
        "ts"
    }
}

pub fn hover_markdown(info: &TsInfo, lang: &str) -> String {
    let code = format!("```{lang}\n{}\n```", info.text);
    if info.docs.is_empty() {
        code
    } else {
        format!("{code}\n\n{}", info.docs)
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
