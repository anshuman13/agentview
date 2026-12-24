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

impl Slot {
    // What it adds to the text, none for a field without a line.
    fn line(&self) -> Option<&str> {
        match self {
            Self::Text { text, own } => (*own || !text.is_empty()).then_some(text),
            Self::Link(part) => Some(&part.text),
        }
    }
}

fn joined(slots: &[Slot]) -> String {
    let lines: Vec<&str> = slots.iter().filter_map(Slot::line).collect();
    lines.join("\n")
}

// `text` with `line` under it.
pub(super) fn with_line(text: &str, line: &str) -> String {
    let between = if text.is_empty() || text.ends_with('\n') {
        ""
    } else {
        "\n"
    };
    format!("{text}{between}{line}")
}

#[derive(Debug, PartialEq)]
pub(super) struct Placed {
    pub text: String,
    // The field that has the caret then, and its place there.
    pub caret: (usize, usize),
}

// Puts `line`, one link or more, under the line with the caret and the links that are under it already. The caret stays
// where it is, and on an empty line it goes under the links. Cases in shared/fixtures/task-line.json.
fn place_line(mut slots: Vec<Slot>, (field, at): (usize, usize), line: &str) -> Option<Placed> {
    let Some(Slot::Text { text, own }) = slots.get_mut(field) else {
        return None;
    };
    let start = text[..at].rfind('\n').map_or(0, |i| i + 1);
    let end = text[at..].find('\n').map_or(text.len(), |i| at + i);
    let rest = text.split_off(end);
    let empty = start == end;
    let mut to = field + 1;
    let (caret, below) = if empty {
        text.truncate(start.saturating_sub(1));
        *own = start > 0;
        let under = field + 2 * line.split('\n').count();
        ((under, 0), (!rest.is_empty()).then_some(rest))
    } else {
        ((field, at), rest.strip_prefix('\n').map(str::to_owned))
    };
    if let Some(text) = below {
        slots.insert(to, Slot::Text { text, own: true });
    } else if !empty {
        while slots
            .get(to)
            .is_some_and(|s| matches!(s, Slot::Link(_)) || s.line().is_none())
        {
            to += 1;
        }
    }
    let text = line.to_owned();
    slots.insert(to, Slot::Text { text, own: true });
    let text = joined(&slots);
    Some(Placed { text, caret })
}

// The same for a text that is read first.
#[cfg(test)]
pub(super) fn placed(text: &str, caret: (usize, usize), line: &str) -> Option<Placed> {
    place_line(slots(read_parts(text, &[])), caret, line)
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
        joined(&self.now(cx))
    }

    // The pieces as they are typed now.
    fn now(&self, cx: &App) -> Vec<Slot> {
        let slot = |piece: &Piece| match piece {
            Piece::Text { input, own, .. } => Slot::Text {
                text: input.read(cx).value().to_string(),
                own: *own,
            },
            Piece::Link(part) => Slot::Link(part.clone()),
        };
        self.pieces.iter().map(slot).collect()
    }

    // The field that had the caret last and its place there, none when it was in no field yet.
    fn caret(&self, cx: &App) -> Option<(usize, usize)> {
        self.pieces.iter().enumerate().find_map(|(i, piece)| match piece {
            Piece::Text { input, .. } if Some(input.entity_id()) == self.at => Some((i, input.read(cx).cursor())),
            _ => None,
        })
    }

    fn set_caret(&mut self, (i, at): (usize, usize), typing: bool, window: &mut Window, cx: &mut Context<Self>) {
        let Some(Piece::Text { input, .. }) = self.pieces.get(i) else {
            return;
        };
        self.at = Some(input.entity_id());
        input.update(cx, |input, cx| {
            input.set_selected_range(at..at, cx);
            if typing {
                input.focus(window, cx);
            }
        });
    }

    fn typing(&self, window: &Window, cx: &App) -> bool {
        self.pieces.iter().any(|piece| match piece {
            Piece::Text { input, .. } => input.focus_handle(cx).is_focused(window),
            Piece::Link(_) => false,
        })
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

    // Puts a sketch or image under the line with the caret, or under the text when no field had it yet. Typing goes on
    // in the new fields.
    pub fn insert(&mut self, line: &str, window: &mut Window, cx: &mut Context<Self>) {
        let typing = self.typing(window, cx);
        let placed = self.caret(cx).and_then(|caret| place_line(self.now(cx), caret, line));
        let Some(Placed { text, caret }) = placed else {
            return self.edit(with_line(&self.text, line), window, cx);
        };
        self.edit(text, window, cx);
        self.set_caret(caret, typing, window, cx);
    }

    // Another line in the place of link `i`, or none.
    pub fn replace(&mut self, i: usize, line: Option<&str>, window: &mut Window, cx: &mut Context<Self>) {
        if !matches!(self.pieces.get(i), Some(Piece::Link(_))) {
            return;
        }
        let mut slots = self.now(cx);
        slots.remove(i);
        if let Some(line) = line {
            let text = line.to_owned();
            slots.insert(i, Slot::Text { text, own: true });
        }
        self.edit(joined(&slots), window, cx);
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
        if !self.typing(window, cx) {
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
            assert_eq!(joined(&shape(&text)), text);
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
    fn a_link_goes_under_the_text() {
        assert_eq!(with_line("", LINK), LINK);
        assert_eq!(with_line("One\nTwo", LINK), format!("One\nTwo\n{LINK}"));
        assert_eq!(with_line("One\n", LINK), format!("One\n{LINK}"));
    }

    // An upload ends while the description is typed in.
    #[gpui_kit::test]
    fn typing_goes_on_when_an_image_comes_in(cx: &mut TestAppContext) {
        cx.update(gpui_kit::init);
        let cx = cx.add_empty_window();
        let body = cx.new(|_| Body::new(1));
        cx.update(|window, cx| {
            body.update(cx, |b, cx| {
                b.fill("One\nTwo".into(), window, cx);
                b.set_caret((0, 2), true, window, cx);
                b.insert(OTHER, window, cx);
                assert_eq!(b.text, format!("One\n{OTHER}\nTwo"));
                assert_eq!(b.caret(cx), Some((0, 2)));
                assert!(b.typing(window, cx));
                b.insert(LINK, window, cx);
                assert_eq!(b.text, format!("One\n{OTHER}\n{LINK}\nTwo"));
                assert!(b.typing(window, cx));
            });
        });
    }
}
