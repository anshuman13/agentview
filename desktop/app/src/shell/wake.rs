// Every repeating timer in the app. A timer runs only while the window shows what it is for, so a hidden or idle window
// wakes for nothing; it catches up once when that shows again.
use std::time::{Duration, Instant};

use gpui_kit::component::Theme as Components;
use gpui_kit::*;

use super::frames;
use crate::sidebar::{Page, View};

const SECOND: Duration = Duration::from_secs(1);
// The least time between two redraws for new content in the active window.
const BATCH: Duration = Duration::from_millis(100);

// One short wait for a loop that ends by itself, also while the window is hidden: the test bridge's `settle`, and a
// sketch's change that waits until Mordin has the task.
pub async fn tick(period: Duration, cx: &AsyncApp) {
    cx.background_executor().timer(period).await;
}

// What has to show for a timer to run. All but `Clock` also need the window to be the active one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    // Repaints a running clock, also in a window behind another.
    Clock,
    Window,
    Page(Page),
    // The Board or Projects, which both open tasks.
    Tasks,
    // A view of the side panel.
    Panel(View),
}

// What the window shows now.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Place {
    visible: bool,
    active: bool,
    page: Page,
    panel: Option<View>,
    // The transcript is drawn: on its page or beside the editor.
    chat: bool,
    // When the window last came into view.
    shown: Option<Instant>,
}

impl Place {
    // The open chat is in front of the user, so what it says now counts as seen.
    fn watches(&self) -> bool {
        self.visible && self.active && self.chat
    }

    // How long until a timer that last ran at `last` runs: zero is now, None is not while the window is like this.
    // A window that came into view since then is due at once, active or not.
    fn wait(&self, scope: Scope, last: Option<Instant>, period: Duration, now: Instant) -> Option<Duration> {
        let shows = match scope {
            Scope::Clock | Scope::Window => true,
            Scope::Page(p) => self.page == p,
            Scope::Tasks => self.page.has_board(),
            Scope::Panel(v) => self.panel == Some(v),
        };
        if !self.visible || !shows {
            return None;
        }
        match last {
            Some(last) if self.shown.is_none_or(|s| last >= s) => {
                (self.active || scope == Scope::Clock).then(|| (last + period).saturating_duration_since(now))
            }
            _ => Some(Duration::ZERO),
        }
    }
}

struct Wake {
    place: Entity<Place>,
    ticker: WeakEntity<Ticker>,
}

impl Global for Wake {}

fn place(cx: &mut App) -> Entity<Place> {
    if let Some(w) = cx.try_global::<Wake>() {
        return w.place.clone();
    }
    let place = cx.new(|_| Place {
        visible: false,
        active: false,
        page: Page::Chat,
        panel: None,
        chat: false,
        shown: None,
    });
    cx.set_global(Wake {
        place: place.clone(),
        ticker: WeakEntity::new_invalid(),
    });
    place
}

fn set(cx: &mut App, f: impl FnOnce(&mut Place)) {
    let now = cx.background_executor().now();
    place(cx).update(cx, |p, cx| {
        let was = *p;
        f(p);
        if p.visible && !was.visible {
            p.shown = Some(now);
        }
        if *p != was {
            cx.notify();
        }
    });
}

// The text cursor stops blinking 5 s after the last key, so a focused field at rest draws nothing.
pub fn init(cx: &mut App) {
    Components::update(cx, |t| {
        t.cursor_blink = t.cursor_blink.with_idle_timeout(Duration::from_secs(5));
    });
}

// A test copy can count as shown and active while the screen is locked (`AGENTVIEW_AWAKE=1`).
pub fn window(window: &Window, cx: &mut App) {
    let awake = std::env::var_os("AGENTVIEW_BRIDGE_PORT").is_some() && std::env::var_os("AGENTVIEW_AWAKE").is_some();
    let (visible, active) = (awake || window.is_visible(), awake || window.is_window_active());
    set(cx, |p| (p.visible, p.active) = (visible, active));
}

pub fn showing(page: Page, panel: Option<View>, cx: &mut App) {
    set(cx, |p| (p.page, p.panel) = (page, panel));
}

pub fn showing_chat(on: bool, cx: &mut App) {
    set(cx, |p| p.chat = on);
}

pub fn watching(cx: &mut App) -> bool {
    place(cx).read(cx).watches()
}

pub fn in_front(cx: &mut App) -> bool {
    let p = place(cx).read(cx);
    p.visible && p.active
}

pub fn visible(cx: &mut App) -> bool {
    place(cx).read(cx).visible
}

// Runs `f` when the window comes into view or to the front, and when it leaves.
pub fn on_sight<T: 'static>(cx: &mut Context<T>, f: impl Fn(&mut T, &mut Context<T>) + 'static) -> Subscription {
    let place = place(cx);
    let was = std::cell::Cell::new((false, false));
    cx.observe(&place, move |t, place, cx| {
        let p = place.read(cx);
        let now = (p.visible, p.active);
        if was.replace(now) != now {
            f(t, cx);
        }
    })
}

// Runs `f` when the open chat comes in front of the user.
pub fn on_watch<T: 'static>(cx: &mut Context<T>, f: impl Fn(&mut T, &mut Context<T>) + 'static) -> Subscription {
    let place = place(cx);
    let was = std::cell::Cell::new(false);
    cx.observe(&place, move |t, place, cx| {
        let now = place.read(cx).watches();
        if !was.replace(now) && now {
            f(t, cx);
        }
    })
}

// Runs `f` when the window becomes the active one, shows another page or stops being active: the page in front, or None.
pub fn on_front<T: 'static>(
    cx: &mut Context<T>,
    f: impl Fn(&mut T, Option<Page>, &mut Context<T>) + 'static,
) -> Subscription {
    let place = place(cx);
    let was = std::cell::Cell::new(None);
    cx.observe(&place, move |t, place, cx| {
        let p = place.read(cx);
        let now = p.active.then_some(p.page);
        if was.replace(now) != now {
            f(t, now, cx);
        }
    })
}

pub struct Every {
    period: Duration,
    scope: Scope,
    last: Option<Instant>,
    place: Entity<Place>,
    run: std::rc::Rc<dyn Fn(&mut App)>,
    timer: Option<Task<()>>,
    _sub: Subscription,
}

impl Every {
    fn start(
        period: Duration,
        scope: Scope,
        last: Option<Instant>,
        cx: &mut App,
        run: impl Fn(&mut App) + 'static,
    ) -> Entity<Self> {
        let place = place(cx);
        cx.new(|cx| {
            let mut every = Self {
                period,
                scope,
                last,
                run: std::rc::Rc::new(run),
                timer: None,
                _sub: cx.observe(&place, |e: &mut Self, _, cx| e.plan(cx)),
                place,
            };
            every.plan(cx);
            every
        })
    }

    fn plan(&mut self, cx: &mut Context<Self>) {
        let now = cx.background_executor().now();
        let place = *self.place.read(cx);
        let mut wait = place.wait(self.scope, self.last, self.period, now);
        if wait == Some(Duration::ZERO) {
            self.last = Some(now);
            // Deferred: the owner may be the one that changed the timer.
            let run = self.run.clone();
            cx.defer(move |cx| run(cx));
            wait = place.wait(self.scope, self.last, self.period, now);
        }
        self.timer = wait.map(|wait| {
            cx.spawn(async move |this, cx| {
                cx.background_executor().timer(wait).await;
                let _ = this.update(cx, |e, cx| e.plan(cx));
            })
        });
    }

    // What it reads has changed: runs now, or when the window shows it.
    pub fn due(&mut self, cx: &mut Context<Self>) {
        self.last = None;
        self.plan(cx);
    }

    pub fn set_period(&mut self, period: Duration, cx: &mut Context<Self>) {
        if self.period != period {
            self.period = period;
            self.plan(cx);
        }
    }
}

// Runs `f` as soon as `scope` shows and then every `period` while it does, until the handle is dropped.
pub fn every<T: 'static>(
    period: Duration,
    scope: Scope,
    cx: &mut Context<T>,
    f: impl Fn(&mut T, &mut Context<T>) + 'static,
) -> Entity<Every> {
    let this = cx.weak_entity();
    Every::start(period, scope, None, cx, move |cx| {
        let _ = this.update(cx, |t, cx| f(t, cx));
    })
}

// Waits `period`, and on until `scope` shows: for asking again while something is still pending.
pub async fn wait(period: Duration, scope: Scope, cx: &mut AsyncApp) {
    let (tx, rx) = async_channel::bounded(1);
    let _every = cx.update(|cx| {
        let now = cx.background_executor().now();
        Every::start(period, scope, Some(now), cx, move |_| {
            let _ = tx.try_send(());
        })
    });
    let _ = rx.recv().await;
}

struct Tick;

struct Ticker {
    _every: Entity<Every>,
}

impl EventEmitter<Tick> for Ticker {}

pub struct Ticking {
    _ticker: Entity<Ticker>,
    _sub: Subscription,
}

// Runs `f` on the one-second tick all running clocks share, so they repaint in one frame, until the handle is dropped.
pub fn ticking<T: 'static>(cx: &mut Context<T>, f: impl Fn(&mut T, &mut Context<T>) + 'static) -> Ticking {
    place(cx);
    let ticker = cx.global::<Wake>().ticker.upgrade().unwrap_or_else(|| {
        let ticker = cx.new(|cx| Ticker {
            _every: every(SECOND, Scope::Clock, cx, |_, cx| {
                frames::clock(cx);
                cx.emit(Tick);
            }),
        });
        cx.global_mut::<Wake>().ticker = ticker.downgrade();
        ticker
    });
    Ticking {
        _sub: cx.subscribe(&ticker, move |t, _, _: &Tick, cx| f(t, cx)),
        _ticker: ticker,
    }
}

// Holds back the next redraw for new content.
pub enum Hold {
    Batch { _timer: Task<()> },
    Tick { _tick: Ticking },
}

// Runs `f` when new content may draw again, until the handle is dropped: a batch later in the active window, and behind
// another on the tick the clocks share, so both come in one frame a second.
pub fn hold<T: 'static>(cx: &mut Context<T>, f: impl Fn(&mut T, &mut Context<T>) + 'static) -> Hold {
    if place(cx).read(cx).active {
        return Hold::Batch {
            _timer: cx.spawn(async move |this, cx| {
                cx.background_executor().timer(BATCH).await;
                let _ = this.update(cx, |t, cx| f(t, cx));
            }),
        };
    }
    let from = cx.background_executor().now();
    Hold::Tick {
        _tick: ticking(cx, move |t, cx| {
            // A new ticker ticks at once, and a shared one may tick at any moment.
            if cx.background_executor().now().saturating_duration_since(from) >= SECOND * 9 / 10 {
                f(t, cx);
            }
        }),
    }
}

// A test's window that shows and is the active one, or not.
#[cfg(test)]
pub fn stand(visible: bool, active: bool, cx: &mut App) {
    set(cx, |p| (p.visible, p.active) = (visible, active));
}

#[cfg(test)]
mod tests;
