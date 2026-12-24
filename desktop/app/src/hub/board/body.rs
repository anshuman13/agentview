// The description of a task as it is typed: a field for each run of text, with the sketches and images between them. As
// a whole it is one text, so `Field` holds, saves and keeps it like any other.
use gpui_kit::component::input::{InputEvent, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::sketch::{DrawnScreen, PartKind, TextPart, read_parts};
use crate::held::TextInput;

// A field grows with its text and never scrolls by itself.
const MOST_LINES: usize = 10_000;

pub enum Piece {
    Text {
        input: Entity<TextareaState>,
        // False for a field where the text has no line yet, before, between or after links. It counts once something is
        // typed in it.
        own: bool,
        _sub: Subscription,
    },
    Link(TextPart),
}

#[derive(Debug, PartialEq)]
enum Slot {
    Text { text: String, own: bool },
    Link(TextPart),
}

// The parts of a text with a field on both sides of every link.
fn slots(parts: Vec<TextPart>) -> Vec<Slot> {
    let gap = || Slot::Text {
        text: String::new(),
        own: false,
    };
    let mut slots: Vec<Slot> = Vec::new();
    for part in parts {
        if part.kind == PartKind::Text {
            slots.push(Slot::Text {
                text: part.text,
                own: true,
            });
            continue;
        }
        if !matches!(slots.last(), Some(Slot::Text { .. })) {
            slots.push(gap());
        }
        slots.push(Slot::Link(part));
    }
    if !matches!(slots.last(), Some(Slot::Text { .. })) {
        slots.push(gap());
    }
    slots
}

fn joined<'a>(lines: impl Iterator<Item = (&'a str, bool)>) -> String {
    let lines: Vec<&str> = lines
        .filter(|(text, own)| *own || !text.is_empty())
        .map(|(text, _)| text)
        .collect();
    lines.join("\n")
}

// `text` with `line` under the line that `at` is in, or in its place when that is empty.
pub(super) fn with_line(text: &str, at: usize, line: &str) -> String {
    let end = text[at..].find('\n').map_or(text.len(), |i| at + i);
    let (head, tail) = text.split_at(end);
    let between = if head.is_empty() || head.ends_with('\n') {
        ""
    } else {
        "\n"
    };
    format!("{head}{between}{line}{tail}")
}

pub enum BodyEvent {
    Edited,
    Left,
}

pub struct Body {
    pub pieces: Vec<Piece>,
    // The screens an old line, "Drawing: Order in .mekk/designs/refunds", may name.
    screens: Vec<DrawnScreen>,
    lines: usize,
    text: String,
    // The field that had the caret last, which a picked sketch or image goes under.
    at: Option<EntityId>,
}

impl EventEmitter<BodyEvent> for Body {}

impl TextInput for Body {
    fn text(&self) -> String {
        self.text.clone()
    }

    fn fill(&mut self, text: String, window: &mut Window, cx: &mut Context<Self>) {
        let slots = slots(read_parts(&text, &self.screens));
        let alone = slots.len() == 1;
        self.at = None;
        self.pieces = slots
            .into_iter()
            .map(|slot| match slot {
                Slot::Link(part) => Piece::Link(part),
                Slot::Text { text, own } => self.text_piece(text, own, alone, window, cx),
            })
            .collect();
        self.text = self.read(cx);
        cx.notify();
    }
}

impl Body {
    // `lines` is how high it is while there is no link in it.
    pub fn new(lines: usize) -> Self {
        Self {
            pieces: Vec::new(),
            screens: Vec::new(),
            lines,
            text: String::new(),
            at: None,
        }
    }

    fn text_piece(&self, text: String, own: bool, alone: bool, window: &mut Window, cx: &mut Context<Self>) -> Piece {
        let lines = if alone { self.lines } else { 1 };
        let input = cx.new(|cx| {
            let state = TextareaState::new(window, cx).auto_grow(lines, MOST_LINES);
            if alone {
                state.placeholder("Add a description")
            } else {
                state
            }
        });
        input.update(cx, |i, cx| i.set_value(text, window, cx));
        let sub = cx.subscribe(&input, |b, input, ev: &InputEvent, cx| match ev {
            InputEvent::Change => {
                b.text = b.read(cx);
                cx.emit(BodyEvent::Edited);
            }
            InputEvent::Focus => b.at = Some(input.entity_id()),
            InputEvent::Blur => cx.emit(BodyEvent::Left),
            _ => {}
        });
        Piece::Text { input, own, _sub: sub }
    }

    fn read(&self, cx: &App) -> String {
        let lines: Vec<(String, bool)> = self.lines_now(self.pieces.len(), cx);
        joined(lines.iter().map(|(text, own)| (text.as_str(), *own)))
    }

    // The text of the first `n` pieces.
    fn lines_now(&self, n: usize, cx: &App) -> Vec<(String, bool)> {
        let line = |piece: &Piece| match piece {
            Piece::Text { input, own, .. } => (input.read(cx).value().to_string(), *own),
            Piece::Link(part) => (part.text.clone(), true),
        };
        self.pieces[..n].iter().map(line).collect()
    }

    // The place of the caret in the whole text, its end when it was in no field yet.
    fn caret(&self, cx: &App) -> usize {
        let field = self.pieces.iter().enumerate().find_map(|(i, piece)| match piece {
            Piece::Text { input, .. } if Some(input.entity_id()) == self.at => Some((i, input)),
            _ => None,
        });
        let Some((i, input)) = field else {
            return self.text.len();
        };
        let before = self.lines_now(i, cx);
        let kept = before.iter().filter(|(text, own)| *own || !text.is_empty());
        let start: usize = kept.map(|(text, _)| text.len() + 1).sum();
        (start + input.read(cx).cursor()).min(self.text.len())
    }

    // The links in the text, by their place among the pieces.
    pub fn links(&self) -> impl Iterator<Item = (usize, &PartKind)> {
        self.pieces.iter().enumerate().filter_map(|(i, piece)| match piece {
            Piece::Link(part) => Some((i, &part.kind)),
            Piece::Text { .. } => None,
        })
    }

    // The place of a sketch, by its design and screen.
    pub fn sketch(&self, (design, id): &(String, String)) -> Option<usize> {
        self.links()
            .find(|(_, kind)| matches!(kind, PartKind::Sketch { slug, screen, .. } if slug == design && screen == id))
            .map(|(i, _)| i)
    }

    pub fn link(&self, i: usize) -> Option<&PartKind> {
        self.links().find(|(at, _)| *at == i).map(|(_, kind)| kind)
    }

    // Puts a sketch or image under the line with the caret.
    pub fn insert(&mut self, line: &str, window: &mut Window, cx: &mut Context<Self>) {
        let text = with_line(&self.text, self.caret(cx), line);
        self.edit(text, window, cx);
    }

    // Another line in the place of link `i`, or none.
    pub fn replace(&mut self, i: usize, line: Option<&str>, window: &mut Window, cx: &mut Context<Self>) {
        if !matches!(self.pieces.get(i), Some(Piece::Link(_))) {
            return;
        }
        let mut lines = self.lines_now(self.pieces.len(), cx);
        match line {
            Some(line) => lines[i].0 = line.to_owned(),
            None => {
                lines.remove(i);
            }
        }
        let text = joined(lines.iter().map(|(text, own)| (text.as_str(), *own)));
        self.edit(text, window, cx);
    }

    fn edit(&mut self, text: String, window: &mut Window, cx: &mut Context<Self>) {
        self.fill(text, window, cx);
        cx.emit(BodyEvent::Edited);
    }

    // Whether an old line may name a screen that is not known here yet.
    pub fn asks_screens(&self) -> bool {
        self.screens.is_empty() && self.text.lines().any(|l| l.trim_start().starts_with("Drawing:"))
    }

    pub fn know(&mut self, screens: Vec<DrawnScreen>, window: &mut Window, cx: &mut Context<Self>) {
        self.screens = screens;
        // The field that is being typed in keeps its caret; the lines are read the next time the task opens.
        let typing = self.pieces.iter().any(|piece| match piece {
            Piece::Text { input, .. } => input.focus_handle(cx).is_focused(window),
            Piece::Link(_) => false,
        });
        if !typing {
            self.fill(self.text.clone(), window, cx);
        }
    }

    pub fn focus(&self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(Piece::Text { input, .. }) = self.pieces.first() {
            input.update(cx, |i, cx| i.focus(window, cx));
        }
    }
}

#[cfg(test)]
mod tests {
    // Over the test macro that gpui_kit exports.
    use core::prelude::v1::test;

    use super::*;

    const LINK: &str = "![Order](sketch:refunds/order)";
    const OTHER: &str = "![till](/tmp/till.png)";

    fn shape(text: &str) -> Vec<Slot> {
        slots(read_parts(text, &[]))
    }

    fn back(slots: &[Slot]) -> String {
        joined(slots.iter().map(|s| match s {
            Slot::Text { text, own } => (text.as_str(), *own),
            Slot::Link(part) => (part.text.as_str(), true),
        }))
    }

    #[test]
    fn a_text_comes_back_as_it_was() {
        let texts = [
            String::new(),
            "One\n\nTwo\n".into(),
            LINK.into(),
            format!("Before\n{LINK}\nAfter"),
            format!("\n{LINK}\n\n{OTHER}\n"),
            format!("{LINK}\n{OTHER}"),
        ];
        for text in texts {
            assert_eq!(back(&shape(&text)), text);
        }
    }

    #[test]
    fn there_is_a_field_on_both_sides_of_a_link() {
        let kinds = |text: &str| -> Vec<Option<bool>> {
            let kind = |s: &Slot| match s {
                Slot::Text { own, .. } => Some(*own),
                Slot::Link(_) => None,
            };
            shape(text).iter().map(kind).collect()
        };
        assert_eq!(kinds("Text"), [Some(true)]);
        assert_eq!(kinds(LINK), [Some(false), None, Some(false)]);
        assert_eq!(
            kinds(&format!("{LINK}\n{OTHER}\nAfter")),
            [Some(false), None, Some(false), None, Some(true)]
        );
    }

    #[test]
    fn a_link_goes_under_the_line_with_the_caret() {
        assert_eq!(with_line("", 0, LINK), LINK);
        assert_eq!(with_line("One\nTwo", 1, LINK), format!("One\n{LINK}\nTwo"));
        assert_eq!(with_line("One\nTwo", 7, LINK), format!("One\nTwo\n{LINK}"));
        assert_eq!(with_line("One\n\nTwo", 4, LINK), format!("One\n{LINK}\nTwo"));
        assert_eq!(with_line("Blå", "Blå".len(), LINK), format!("Blå\n{LINK}"));
    }
}
