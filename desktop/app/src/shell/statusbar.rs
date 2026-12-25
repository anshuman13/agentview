// The 22px bar across the window bottom: the chat's folder, branch and turn state on the left; the desktop update, what
// needs you and the Mac in use on the right. Each part has a tooltip and opens what it is about.
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::Value;

use super::frames;
use super::update::AppUpdate;
use super::wake::{self, Ticking};
use crate::chat::transcript::timeline;
use crate::chat::{Build, Stand, head, later};
use crate::hub::setup::ShowSettings;
use crate::protocol::LiveChat;
use crate::settings::Settings;
use crate::settings::rules::MacLine;
use crate::sidebar::{Page, RowState, Sidebar, row_state};
use crate::store::{Changed, Store};
use crate::theme::kit::Tip;
use crate::theme::menu::{self, Entry};
use crate::theme::{Colors, Theme, icons, tokens};
use crate::time::now_ms;

pub const H: Pixels = px(22.);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tone {
    Running,
    Needs,
    Failed,
    Warn,
    Idle,
}

// What the open chat is doing, in words and a tone. A chat with a build says what the build's list says, but for a turn
// of its own while the build does not run.
pub fn header_state(c: &LiveChat, build: Option<Stand>) -> (String, Tone) {
    let agents = c.rest.get("agentList").and_then(Value::as_array).map_or(0, Vec::len);
    let run = c.rest.get("run").filter(|r| r.is_object());
    if c.pending > 0 {
        let words = build.map_or("Needs you", |_| Stand::Waiting.word());
        return (words.into(), Tone::Needs);
    }
    if let Some(at) = c.later {
        return (later::row(at, now_ms()), Tone::Idle);
    }
    if c.failed {
        return ("Failed".into(), Tone::Failed);
    }
    if c.stalled {
        return ("No activity for 10 min".into(), Tone::Failed);
    }
    let of_build = |b: Stand, tone| (b.words(), tone);
    match build {
        Some(b @ Stand::Running) => return of_build(b, Tone::Running),
        Some(b @ Stand::Pausing(_)) => return of_build(b, Tone::Warn),
        _ if c.running => return ("Working".into(), Tone::Running),
        Some(b @ (Stand::Waiting | Stand::Blocked)) => return of_build(b, Tone::Needs),
        Some(b @ Stand::Done) if agents == 0 => return of_build(b, Tone::Idle),
        _ => {}
    }
    if agents > 0 {
        let noun = if agents == 1 { "agent" } else { "agents" };
        return (format!("Running · {agents} {noun}"), Tone::Running);
    }
    if let Some(run) = run {
        if run["state"] == "paused" {
            return match run["why"].as_str() {
                // The build's own word says that you did.
                Some("Paused by you") => (Stand::Paused.word().into(), Tone::Warn),
                Some(why) if !why.is_empty() => (format!("Paused · {why}"), Tone::Warn),
                _ => ("Paused".into(), Tone::Warn),
            };
        }
        // Its tasks have agents of their own, so the chat itself is idle.
        if run["engine"] == true {
            let words = if run["needsYou"] == true {
                ("Build needs you", Tone::Needs)
            } else {
                ("Build running", Tone::Running)
            };
            return (words.0.into(), words.1);
        }
        return ("Waiting for the next round".into(), Tone::Idle);
    }
    ("Idle".into(), Tone::Idle)
}

// How many open chats need you.
fn waiting(live: &[LiveChat]) -> usize {
    live.iter().filter(|c| row_state(c) == Some(RowState::Needs)).count()
}

// A branch's name without what a chat's own branch adds to it: "chat/" and the number at its end.
fn short_branch(name: &str) -> &str {
    let short = name.strip_prefix("chat/").unwrap_or(name);
    match short.rsplit_once('-') {
        Some((words, n)) if !words.is_empty() && n.len() >= 6 && n.bytes().all(|b| b.is_ascii_digit()) => words,
        _ => short,
    }
}

pub struct StatusBar {
    store: Entity<Store>,
    sidebar: Entity<Sidebar>,
    build: Entity<Build>,
    // The build's state last drawn.
    stand: Option<Stand>,
    pub update: Entity<AppUpdate>,
    settings: Entity<Settings>,
    // The name of the Mac in use last drawn.
    mac: String,
    linked: bool,
    // Repaints the turn clock each second while a turn runs.
    tick: Option<Ticking>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<ShowSettings> for StatusBar {}

impl StatusBar {
    pub fn new(
        store: Entity<Store>,
        (sidebar, build, settings): (Entity<Sidebar>, Entity<Build>, Entity<Settings>),
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let update = cx.new(AppUpdate::new);
        Self {
            _subs: vec![
                cx.subscribe_in(&store, window, |s, store, changed: &Changed, window, cx| {
                    let linked = store.read(cx).linked;
                    if !std::mem::replace(&mut s.linked, linked) && linked {
                        s.settings.update(cx, |p, cx| p.load_macs(window, cx));
                    }
                    if changed.chat() || changed.live || changed.link {
                        s.follow_turn(cx);
                    }
                }),
                cx.observe(&update, |_, _, cx| cx.notify()),
                cx.observe(&build, |s, build, cx| {
                    let stand = build.read(cx).stand();
                    if std::mem::replace(&mut s.stand, stand) != stand {
                        cx.notify();
                    }
                }),
                cx.observe(&settings, |s, settings, cx| {
                    let mac = settings.read(cx).mac_name();
                    if s.mac != mac {
                        s.mac = mac;
                        cx.notify();
                    }
                }),
            ],
            stand: build.read(cx).stand(),
            build,
            store,
            sidebar,
            update,
            mac: settings.read(cx).mac_name(),
            settings,
            linked: false,
            tick: None,
        }
    }

    fn follow_turn(&mut self, cx: &mut Context<Self>) {
        let running = self.store.read(cx).box_session().running == Some(true);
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

    // The Macs of Settings > Macs, in a menu that switches as it does.
    fn macs(&self, c: &Colors) -> impl IntoElement + use<> {
        let muted = c.fg_muted;
        let lines = move |settings: &Entity<Settings>, cx: &App| {
            let entry = |line: MacLine| {
                let (settings, mac) = (settings.clone(), line.mac);
                Entry::toggle(mac.name.clone(), line.on, move |window, cx| {
                    settings.update(cx, |s, cx| s.use_mac(&mac, window, cx));
                })
                .mark("vm", muted)
                .note(line.note)
            };
            settings.read(cx).mac_lines().into_iter().map(entry).collect::<Vec<_>>()
        };
        let words = ("Mac", format!("Mac: {}", self.mac));
        let of = self.settings.clone();
        menu::status("status-mac", "vm", words, of, lines, Settings::load_macs, muted)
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
        let session = store.box_session();
        let new = store.fresh().is_some();
        // Nothing works on a page that has not started its chat.
        let quiet = store.linked && store.fresh().is_some_and(|f| f.starting.is_none());
        let cwd = session.cwd.clone().unwrap_or_default();
        let project = cwd
            .trim_end_matches('/')
            .rsplit('/')
            .next()
            .unwrap_or_default()
            .to_string();
        let branch = head::branch(session).map(|(name, after)| (short_branch(name).to_owned(), after));
        let full = head::branch_text(session).unwrap_or_default();
        let linked = store.linked;
        let live = store.chats.live.iter().find(|l| !new && l.id == store.chat_id());
        let (text, tone) = if !store.linked {
            ("Reconnecting".into(), Tone::Running)
        } else if session.compacting == Some(true) {
            ("Compacting".into(), Tone::Running)
        } else if let Some(l) = live {
            header_state(l, self.build.read(cx).stand())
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
        // One that waits until the time you chose stands still.
        let stands = !new && store.chats.later.is_some();
        let clock_text = head::turn(session)
            .filter(|_| !stands)
            .filter(|_| store.linked && session.running == Some(true))
            .map(|(at, _)| timeline::meter(now_ms() - at, 0));
        let state_icon = Self::icon(
            state_icon,
            match tone {
                // Yellow as in the list of chats.
                Tone::Running if linked => c.needs,
                _ => c.fg_muted,
            },
        );
        let waiting = waiting(&store.chats.live);
        let update = self.update.read(cx).item().map(|item| {
            let entity = self.update.clone();
            let d = Self::item("app-update", &c)
                .child(Self::icon("cloud-download", c.fg_muted))
                .child(item.text);
            if item.click {
                Self::press(d, &c)
                    .tip("What you typed and what is open stay")
                    .on_click(move |_, _, cx| entity.update(cx, |u, cx| u.click(cx)))
            } else {
                d.tip("Mekk restarts by itself when you are not using it")
            }
        });
        let needs = (waiting > 0).then(|| {
            Self::press(Self::item("needs", &c), &c)
                .debug_selector(|| "status-needs".into())
                .text_color(c.needs)
                .child(Self::icon("bell", c.needs))
                .child(format!("{waiting} {} you", if waiting == 1 { "needs" } else { "need" }))
                .tip("All that need you")
                .on_click(cx.listener(|s, _, _, cx| s.sidebar.update(cx, |b, cx| b.open_waiting(cx))))
        });
        let folder = (!project.is_empty()).then(|| {
            Self::press(Self::item("project", &c), &c)
                .text_color(c.fg)
                .child(Self::icon("folder", c.fg))
                .child(project)
                .tip(cwd)
                .on_click(cx.listener(|s, _, _, cx| s.sidebar.update(cx, |b, cx| b.show_sessions(cx))))
        });
        let branch = branch.map(|(name, after)| {
            Self::press(Self::item("branch", &c), &c)
                .debug_selector(|| "status-branch".into())
                // A long name gives way, and what is left to do stays.
                .flex_initial()
                .min_w_0()
                .max_w(px(360.))
                .gap_0()
                .child(Self::icon("git-branch", c.fg_muted).mr(tokens::SPACE_4))
                .child(div().min_w_0().truncate().child(name))
                .child(div().flex_none().child(after))
                .tip(full)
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
            .children(branch)
            .children((!quiet).then_some(state))
            .child(div().flex_1())
            .children(update)
            .children(needs)
            .child(self.macs(&c))
    }
}

#[cfg(test)]
mod tests {
    use super::{LiveChat, Stand, header_state, short_branch, waiting};

    fn live(json: &str) -> LiveChat {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn states_follow_web_header_order() {
        let base = r#""id":"a","cwd":"/x","title":"t","status":"","lastActive":0"#;
        let s = |extra: &str| header_state(&live(&format!("{{{base},{extra}}}")), None).0;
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
        assert_eq!(waiting(&all), 1);
    }

    #[test]
    fn a_chat_with_a_build_says_the_builds_state() {
        let base = r#""id":"a","cwd":"/x","title":"t","status":"","lastActive":0"#;
        let s = |b: Stand, extra: &str| header_state(&live(&format!("{{{base},{extra}}}")), Some(b)).0;
        let paused = r#""running":false,"run":{"state":"paused","why":"Paused by you"}"#;
        let helped = format!(r#"{paused},"agentList":[{{}},{{}}]"#);
        assert_eq!(s(Stand::Pausing(2), &helped), "Pausing · 2 tasks finish first");
        assert_eq!(s(Stand::Paused, paused), "Paused");
        assert_eq!(s(Stand::Running, r#""running":true"#), "Running");
        assert_eq!(s(Stand::Blocked, r#""running":false"#), "Blocked");
        assert_eq!(s(Stand::Done, r#""running":false"#), "Done");
        // A question after the end.
        assert_eq!(s(Stand::Done, r#""running":true"#), "Working");
        assert_eq!(s(Stand::Running, r#""running":true,"pending":1"#), "Waiting for you");
    }

    #[test]
    fn a_branch_is_named_without_what_its_chat_adds() {
        for (full, short) in [
            ("chat/rebuild-the-checkout-page-12231622", "rebuild-the-checkout-page"),
            ("chat/fix-till", "fix-till"),
            ("chat/fix-till-123456", "fix-till"),
            ("fix-till-12345", "fix-till-12345"),
            ("fix-till-12231622b", "fix-till-12231622b"),
            ("feature/chat/hours", "feature/chat/hours"),
            ("chat/12231622", "12231622"),
            ("main", "main"),
        ] {
            assert_eq!(short_branch(full), short);
        }
    }
}
