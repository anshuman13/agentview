// A new card comes up where the last one was answered, so for a moment its buttons are grey and neither a click nor a key
// answers it: the second press of a double one was meant for the card before. The phone has the same in Rests.kt.
use std::cell::{Cell, RefCell};
use std::time::{Duration, Instant};

use gpui_kit::prelude::*;
use gpui_kit::*;

pub const REST: Duration = Duration::from_millis(500);

#[derive(Default)]
pub struct Rest {
    // The card on show, where one takes the place of another.
    on: RefCell<String>,
    until: Cell<Option<Instant>>,
    // Draws the buttons again once they can be used.
    wake: RefCell<Option<Task<()>>>,
}

impl Rest {
    pub fn now(&self, cx: &App) -> bool {
        self.until.get().is_some_and(|t| cx.background_executor().now() < t)
    }

    pub fn start<T: 'static>(&self, cx: &Context<T>) {
        self.until.set(Some(cx.background_executor().now() + REST));
        let wake = cx.spawn(async move |this, cx| {
            cx.background_executor().timer(REST).await;
            let _ = this.update(cx, |_, cx| cx.notify());
        });
        *self.wake.borrow_mut() = Some(wake);
    }

    // Whether `card`, which is on show now, rests. It does from when it took the place of another.
    pub fn of<T: 'static>(&self, card: &str, cx: &Context<T>) -> bool {
        if *self.on.borrow() != card {
            *self.on.borrow_mut() = card.to_owned();
            self.start(cx);
        }
        self.now(cx)
    }
}

// A button that rests, or `on` with what it does.
pub fn unless(rests: bool, button: Stateful<Div>, on: impl FnOnce(Stateful<Div>) -> Stateful<Div>) -> Stateful<Div> {
    if rests {
        button.opacity(0.4).cursor_default()
    } else {
        on(button)
    }
}
