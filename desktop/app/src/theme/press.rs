// What a press does on the page that draws the button: Tilework's parts take a closure of the app, the pages one of theirs.
use gpui_kit::prelude::*;
use gpui_kit::*;
use tilework_gpui::Button;

// How a button looks: `Button::primary`, `Button::quiet`, `Button::danger`, or `edged`.
pub type Look = fn(Button) -> Button;

pub fn edged(button: Button) -> Button {
    button
}

pub fn on<T: 'static>(
    cx: &Context<T>,
    act: impl Fn(&mut T, &mut Window, &mut Context<T>) + 'static,
) -> impl Fn(&mut Window, &mut App) + 'static {
    let page = cx.weak_entity();
    move |window, cx| {
        let _ = page.update(cx, |page, cx| act(page, window, cx));
    }
}

// A button that rests while the question it answers came up just now. The tests find it by its id.
pub fn press<T: 'static>(
    id: impl Into<SharedString>,
    label: impl Into<SharedString>,
    look: Look,
    rests: bool,
    cx: &Context<T>,
    act: impl Fn(&mut T, &mut Window, &mut Context<T>) + 'static,
) -> AnyElement {
    let id: SharedString = id.into();
    let act = on(cx, act);
    look(Button::new(id, label))
        .disabled(rests)
        .on_click(move |_, window, cx| act(window, cx))
        .into_any_element()
}

// A button with a name for the tests, where its id changes with what it is about.
pub fn found(name: impl Into<String>, button: Button) -> AnyElement {
    let name = name.into();
    div()
        .flex()
        .flex_none()
        .debug_selector(|| name)
        .child(button)
        .into_any_element()
}
