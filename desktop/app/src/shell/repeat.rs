// What a held key may do again. macOS repeats it until it is let go, and an action does not say whether its key is held,
// so the window looks at each key before the bindings do: moving and typing go on, all else waits for a new press.
use std::cell::Cell;

use gpui_kit::{App, FocusHandle, KeyContext, Keystroke, KeystrokeEvent, Window};

thread_local! {
    static PRETEND: Cell<bool> = const { Cell::new(false) };
}

// The bridge's and the tests' held key, since no event of the Mac stands behind it.
pub fn pretend(held: bool) {
    PRETEND.set(held);
}

// Asked of the Mac: gpui passes on the repeats of Escape, Delete and the arrows as new presses.
#[cfg(target_os = "macos")]
fn held() -> bool {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSEventType};
    PRETEND.get()
        || MainThreadMarker::new()
            .and_then(|mtm| NSApplication::sharedApplication(mtm).currentEvent())
            .is_some_and(|e| e.r#type() == NSEventType::KeyDown && e.isARepeat())
}

#[cfg(not(target_os = "macos"))]
fn held() -> bool {
    PRETEND.get()
}

enum Again {
    Moves,
    // Only in the field where the key went down.
    Types,
    No,
}

// `action` is the name of what the key is bound to here.
fn again(stroke: &Keystroke, stack: &[KeyContext], action: Option<&str>) -> Again {
    let on = |name: &str| stack.iter().any(|c| c.contains(name));
    let m = stroke.modifiers;
    let key = stroke.key.as_str();
    let bare = !(m.platform || m.control || m.alt);
    let terminal = on("Terminal");
    let field = terminal || on("Input");
    // In the chat's box ⇧Tab changes the mode, and Enter sends or takes a row of the list. ⇧Enter adds a line.
    if on("ChatBox") && field && bare && ((key == "tab" && m.shift) || (key == "enter" && !m.shift)) {
        return Again::No;
    }
    let moves = match key {
        "tab" => bare,
        // ⌥ goes from line to line in the chat; elsewhere it moves the card or the task.
        "up" | "down" => bare || (m.alt && !m.platform && !m.control && on("Chat")),
        "left" | "right" | "pageup" | "pagedown" | "home" | "end" | "f7" => bare,
        // The next change in the editor.
        "f5" => m.alt,
        "j" | "k" => bare && !field,
        _ => false,
    };
    if moves {
        return Again::Moves;
    }
    // These send or close something, also in a field.
    if (key == "escape" && !terminal) || (key == "enter" && m.platform) {
        return Again::No;
    }
    let types = match action {
        Some(name) => name.starts_with("input::"),
        None => !m.platform,
    };
    if field && types { Again::Types } else { Again::No }
}

// The key that went down last, and what had the keys then.
#[derive(Default)]
pub struct Down(Option<(String, Option<FocusHandle>)>);

impl Down {
    // Whether this key is a repeat that must do nothing.
    pub fn stops(&mut self, e: &KeystrokeEvent, window: &Window, cx: &App) -> bool {
        if e.keystroke.is_modifier_key() {
            return false;
        }
        let now = (e.keystroke.key.clone(), window.focused(cx));
        if !held() {
            self.0 = Some(now);
            return false;
        }
        let keymap = cx.key_bindings();
        let bound = keymap
            .borrow()
            .bindings_for_input(std::slice::from_ref(&e.keystroke), &e.context_stack)
            .0;
        match again(&e.keystroke, &e.context_stack, bound.first().map(|b| b.action().name())) {
            Again::Moves => false,
            Again::Types => self.0.as_ref() != Some(&now),
            Again::No => true,
        }
    }
}
