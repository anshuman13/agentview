// The 22px bar across the window bottom: the chat's folder and turn state on the left; the desktop update, running chats,
// what needs you and the fuller usage limit on the right. Each part has a tooltip and opens what it is about.
use std::time::Duration;

use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::Value;

use super::frames;
use super::update::AppUpdate;
use super::wake::{self, Every, Scope, Ticking};
use crate::chat::{head, timeline};
use crate::hub::setup::ShowSettings;
use crate::hub::time::clock;
use crate::ops::data::{UsageLatest, UsageReport};
use crate::ops::usage::{jround, time_left};
use crate::protocol::LiveChat;
use crate::sidebar::{Page, RowState, Sidebar, row_state};
use crate::store::{Changed, Store};
use crate::theme::kit::Tip;
use crate::theme::{Colors, Theme, icons, tokens};

const USAGE_EVERY: Duration = Duration::from_secs(5 * 60);
pub const H: Pixels = px(22.);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tone {
    Running,
    Needs,
    Failed,
    Warn,
    Idle,
}

// Web's `headerState`: what the open chat is doing, in words and a tone.
pub fn header_state(c: &LiveChat) -> (String, Tone) {
    let agents = c.rest.get("agentList").and_then(Value::as_array).map_or(0, Vec::len);
    let run = c.rest.get("run").filter(|r| r.is_object());
    if c.pending > 0 {
        return ("Needs you".into(), Tone::Needs);
    }
    if c.failed {
        return ("Failed".into(), Tone::Failed);
    }
    if c.stalled {
        return ("No activity for 10 min".into(), Tone::Failed);
    }
    if c.running {
        return ("Working".into(), Tone::Running);
    }
    if agents > 0 {
        let noun = if agents == 1 { "agent" } else { "agents" };
        return (format!("Running · {agents} {noun}"), Tone::Running);
    }
    if let Some(run) = run {
        if run["state"] == "paused" {
            return match run["why"].as_str() {
                Some(why) if !why.is_empty() => (format!("Paused · {why}"), Tone::Warn),
                _ => ("Paused".into(), Tone::Warn),
            };
        }
        return ("Waiting for the next round".into(), Tone::Idle);
    }
    ("Idle".into(), Tone::Idle)
}

// How many open chats run and how many need you.
pub fn run_counts(live: &[LiveChat]) -> (usize, usize) {
    let count = |state| live.iter().filter(|c| row_state(c) == Some(state)).count();
    (count(RowState::Running), count(RowState::Needs))
}

// The fuller of the two limits, in percent.
pub fn fuller(latest: &UsageLatest) -> Option<f64> {
    let limits = [&latest.five_hour, &latest.week].into_iter().flatten();
    limits.map(|w| w.pct).reduce(f64::max)
}

// Both limits: "5 hours 49%, resets in 2h 37m · Week 18%, resets in 6d 13h".
pub fn limits_text(latest: &UsageLatest, now: i64) -> String {
    [("5 hours", &latest.five_hour), ("Week", &latest.week)]
        .into_iter()
        .filter_map(|(name, w)| {
            let w = w.as_ref()?;
            let left = time_left(w.resets_at, now);
            let resets = if left.is_empty() {
                left
            } else {
                format!(", resets in {left}")
            };
            Some(format!("{name} {}%{resets}", jround(w.pct)))
        })
        .collect::<Vec<_>>()
        .join(" · ")
}

// When the prompt cache runs out; None without one, or when it has.
pub fn cache_until(cache: &Value, now: i64) -> Option<i64> {
    let until = (cache["at"].as_f64()? + cache["ttlMs"].as_f64()?) as i64;
    (until > now).then_some(until)
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

pub struct StatusBar {
    store: Entity<Store>,
    sidebar: Entity<Sidebar>,
    pub update: Entity<AppUpdate>,
    usage: Option<UsageReport>,
    // Repaints the turn clock each second while a turn runs.
    tick: Option<Ticking>,
    _poll: Entity<Every>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<ShowSettings> for StatusBar {}

impl StatusBar {
    pub fn new(store: Entity<Store>, sidebar: Entity<Sidebar>, cx: &mut Context<Self>) -> Self {
        let update = cx.new(AppUpdate::new);
        let poll = wake::every(USAGE_EVERY, Scope::Window, cx, |s, cx| s.load_usage(cx));
        Self {
            _subs: vec![
                cx.subscribe(&store, |s, _, changed: &Changed, cx| {
                    if changed.chat() || changed.live || changed.link {
                        s.follow_turn(cx);
                    }
                }),
                cx.observe(&update, |_, _, cx| cx.notify()),
            ],
            store,
            sidebar,
            update,
            usage: None,
            tick: None,
            _poll: poll,
        }
    }

    fn load_usage(&self, cx: &mut Context<Self>) {
        let api = self.store.read(cx).api();
        cx.spawn(async move |this, cx| {
            if let Ok(r) = cx.background_spawn(async move { api.usage() }).await {
                let _ = this.update(cx, |s, cx| {
                    s.usage = Some(r);
                    cx.notify();
                });
            }
        })
        .detach();
    }

    fn follow_turn(&mut self, cx: &mut Context<Self>) {
        let running = self.store.read(cx).chats.session.running == Some(true);
        if running != self.tick.is_some() {
            self.tick = running.then(|| wake::ticking(cx, |s, cx| s.follow_turn(cx)));
        }
        cx.notify();
    }

    fn item(id: &'static str, c: &Colors) -> Stateful<Div> {
        div()
            .id(id)
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_4)
            .h(px(21.))
            .mx(px(3.))
            .px(px(5.))
            .text_color(c.fg_muted)
    }

    fn press(d: Stateful<Div>, c: &Colors) -> Stateful<Div> {
        d.cursor_pointer().hover(|d| d.bg(c.list_hover))
    }

    fn icon(name: &str, color: Hsla) -> Svg {
        svg()
            .path(icons::path(name))
            .size(px(14.))
            .flex_none()
            .text_color(color)
    }

    fn open(&self, page: Page, cx: &mut App) {
        self.sidebar.update(cx, |s, cx| s.open_page(page, cx));
    }
}

impl Render for StatusBar {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("statusbar", cx);
        let c = Theme::of(cx).c;
        let store = self.store.read(cx);
        let session = &store.chats.session;
        let cwd = session.cwd.clone().unwrap_or_default();
        let project = cwd
            .trim_end_matches('/')
            .rsplit('/')
            .next()
            .unwrap_or_default()
            .to_string();
        let linked = store.linked;
        let live = store.chats.live.iter().find(|l| l.id == store.chat_id());
        let (text, tone) = if !store.linked {
            ("Reconnecting".into(), Tone::Running)
        } else if session.compacting == Some(true) {
            ("Compacting".into(), Tone::Running)
        } else if let Some(l) = live {
            header_state(l)
        } else if session.running == Some(true) {
            ("Working".into(), Tone::Running)
        } else {
            ("Idle".into(), Tone::Idle)
        };
        let state_icon = match tone {
            Tone::Running => "circle-filled",
            Tone::Needs => "bell",
            Tone::Failed => "error",
            Tone::Warn => "debug-pause",
            Tone::Idle => "check",
        };
        // An endless spin makes GPUI repaint the whole window every frame, and a still spinner looks stuck: the turn's
        // clock shows that it runs.
        let clock_text = head::turn(session)
            .filter(|_| store.linked && session.running == Some(true))
            .map(|(at, _)| timeline::meter(now_ms() - at, 0));
        let state_icon = Self::icon(state_icon, if tone == Tone::Running { c.agent } else { c.fg_muted });
        let (running, waiting) = run_counts(&store.chats.live);
        let active = if session.provider.as_deref() == Some("codex") {
            Some("codex".to_string())
        } else {
            session.rest.get("account").and_then(Value::as_str).map(str::to_string)
        };
        let openrouter = session.provider.as_deref() == Some("openrouter");
        let now = now_ms();
        let latest = self
            .usage
            .iter()
            .flat_map(|u| &u.accounts)
            .filter(|a| !openrouter && Some(&a.account) == active.as_ref())
            .find_map(|a| a.latest.as_ref());
        let usage = latest.and_then(|l| {
            let pct = fuller(l)?;
            let cache = session.rest.get("cache").and_then(|c| cache_until(c, now));
            let cache = cache.map(|at| format!(" · Prompt cache until {}", clock(at)));
            Some((pct, limits_text(l, now) + &cache.unwrap_or_default()))
        });
        let update = self.update.read(cx).item().map(|item| {
            let entity = self.update.clone();
            let d = Self::item("app-update", &c)
                .child(Self::icon("cloud-download", c.fg_muted))
                .child(item.text);
            if item.click {
                Self::press(d, &c)
                    .tip("Build and install it")
                    .on_click(move |_, _, cx| entity.update(cx, |u, cx| u.build(cx)))
            } else {
                d.tip("The new version starts when you open AgentView again")
            }
        });
        let needs = (waiting > 0).then(|| {
            Self::press(Self::item("needs", &c), &c)
                .debug_selector(|| "status-needs".into())
                .text_color(c.accent)
                .child(Self::icon("bell", c.accent))
                .child(format!("{waiting} {} you", if waiting == 1 { "needs" } else { "need" }))
                .tip("Open the next chat that needs you (⇧⌘N)")
                .on_click(cx.listener(|s, _, _, cx| s.sidebar.update(cx, |b, cx| b.open_next(cx))))
        });
        let runs = (running > 0).then(|| {
            Self::press(Self::item("runs", &c), &c)
                .child(Self::icon("sync", c.fg_muted))
                .child(format!("{running} running"))
                .tip("Show the chats")
                .on_click(cx.listener(|s, _, _, cx| s.sidebar.update(cx, |b, cx| b.show_sessions(cx))))
        });
        let usage = usage.map(|(pct, limits)| {
            Self::press(Self::item("usage", &c), &c)
                .when(pct >= 95., |d| d.text_color(c.err))
                .child(format!("Usage {}%", jround(pct)))
                .tip(limits)
                .on_click(cx.listener(|s, _, _, cx| s.open(Page::Usage, cx)))
        });
        let folder = (!project.is_empty()).then(|| {
            Self::press(Self::item("project", &c), &c)
                .text_color(c.fg)
                .child(Self::icon("folder", c.fg))
                .child(project)
                .tip(cwd)
                .on_click(cx.listener(|s, _, _, cx| s.sidebar.update(cx, |b, cx| b.show_sessions(cx))))
        });
        let state = Self::press(Self::item("turn", &c), &c)
            .child(state_icon)
            .child(text)
            .children(clock_text);
        // Without a connection the way on is another Mac.
        let state = if linked {
            state
                .tip("Open the chat")
                .on_click(cx.listener(|s, _, _, cx| s.open(Page::Chat, cx)))
        } else {
            state
                .debug_selector(|| "status-macs".into())
                .tip("Choose a Mac")
                .on_click(cx.listener(|_, _, _, cx| cx.emit(ShowSettings("Macs"))))
        };
        div()
            .id("statusbar")
            .flex()
            .flex_none()
            .items_center()
            .w_full()
            .h(H)
            .overflow_hidden()
            .bg(c.surf_chrome)
            .border_t_1()
            .border_color(c.border)
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg_muted)
            .children(folder)
            .child(state)
            .child(div().flex_1())
            .children(update)
            .children(runs)
            .children(needs)
            .children(usage)
    }
}

#[cfg(test)]
mod tests {
    use super::{LiveChat, UsageLatest, cache_until, fuller, header_state, limits_text, run_counts};

    fn live(json: &str) -> LiveChat {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn states_follow_web_header_order() {
        let base = r#""id":"a","cwd":"/x","title":"t","status":"","lastActive":0"#;
        let s = |extra: &str| header_state(&live(&format!("{{{base},{extra}}}"))).0;
        assert_eq!(s(r#""running":true,"pending":1"#), "Needs you");
        assert_eq!(s(r#""running":true,"pending":0,"failed":true"#), "Failed");
        assert_eq!(s(r#""running":true,"pending":0"#), "Working");
        assert_eq!(
            s(r#""running":false,"pending":0,"agentList":[{},{}]"#),
            "Running · 2 agents"
        );
        assert_eq!(
            s(r#""running":false,"pending":0,"run":{"state":"paused","why":"limit"}"#),
            "Paused · limit"
        );
        assert_eq!(s(r#""running":false,"pending":0"#), "Idle");
        let all = [
            live(&format!(r#"{{{base},"running":true,"pending":0}}"#)),
            live(&format!(r#"{{{base},"running":false,"pending":2}}"#)),
            live(&format!(r#"{{{base},"running":false,"pending":0}}"#)),
        ];
        assert_eq!(run_counts(&all), (1, 1));
    }

    #[test]
    fn usage_shows_the_fuller_limit_and_tells_both() {
        let usage = |json: &str| -> UsageLatest { serde_json::from_str(json).unwrap() };
        let both = usage(r#"{"fiveHour":{"pct":49.4,"resetsAt":9420000},"week":{"pct":68,"resetsAt":565200000}}"#);
        assert_eq!(fuller(&both), Some(68.));
        assert_eq!(
            limits_text(&both, 0),
            "5 hours 49%, resets in 2h 37m · Week 68%, resets in 6d 13h"
        );
        let week = usage(r#"{"week":{"pct":18}}"#);
        assert_eq!((fuller(&week), limits_text(&week, 0)), (Some(18.), "Week 18%".into()));
        assert_eq!(fuller(&usage("{}")), None);
        let cache = serde_json::json!({ "at": 0, "ttlMs": 3_600_000 });
        assert_eq!(cache_until(&cache, 5_000), Some(3_600_000));
        assert_eq!(cache_until(&cache, 4_000_000), None);
    }
}
