// The Deploy page: the open chat's repo's deploy app, a row per environment with what runs there and what waits for it,
// Deploy and a typed branch after the same question, Put back in the row's menu, and the running deploy's log.
use crate::format::plural;
use crate::page_text::PageText;
use crate::theme::kit::Tip as _;
use std::rc::Rc;
use std::time::Duration;

use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use super::data::{DeployChange, DeployEnv, DeployJob, DeployRecord, DeployStatus, DeployVersion};
use super::{chat_id, mono, short};
use crate::finance::view::group;
use crate::hub::wiki::index::small;
use crate::net::{Api, NO_ANSWER, NO_SERVER};
use crate::shell::history::{Spot, Top};
use crate::shell::wake::{self, Scope};
use crate::sidebar::Page;
use crate::store::Store;
use crate::theme::Colors;
use crate::theme::dialog::Dialog;
use crate::theme::menu::{self, Entry};
use crate::theme::{Theme, dialog, keys, kit, tokens};
use crate::time::{clock, day, day_start, now_ms, parse, stamp};
use crate::workspace::editor::gutter::age;

actions!(deploy, [Cancel]);

const CONTEXT: &str = "Deploy";

pub fn init(cx: &mut App) {
    cx.bind_keys([KeyBinding::new("escape", Cancel, Some(CONTEXT))]);
}

const POLL: Duration = Duration::from_secs(3);
// How often the environments are read while one of them is being deployed.
const FOLLOW: Duration = Duration::from_secs(10);
const FINAL: [&str; 4] = ["success", "failure", "error", "inactive"];

// The deploy on its way to an environment.
fn running(env: &DeployEnv) -> Option<&DeployRecord> {
    env.latest
        .as_ref()
        .filter(|l| !l.state.is_empty() && !FINAL.contains(&l.state.as_str()))
}

fn failed(env: &DeployEnv) -> Option<&DeployRecord> {
    env.latest
        .as_ref()
        .filter(|l| matches!(l.state.as_str(), "failure" | "error"))
}

// What a deploy of main would change in an environment.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Waiting {
    Running,
    Nothing,
    // Nothing was deployed there yet.
    First,
    Commits(usize),
    // Another commit runs there, and how far it is from main is not known.
    Unknown,
}

impl Waiting {
    fn can_deploy(self) -> bool {
        !matches!(self, Waiting::Running | Waiting::Nothing)
    }
}

// `head` is the newest commit of main on GitHub.
pub fn waiting(env: &DeployEnv, head: &str) -> Waiting {
    if running(env).is_some() {
        return Waiting::Running;
    }
    match (&env.deployed, env.behind) {
        (None, _) => Waiting::First,
        (Some(d), _) if d.sha == head => Waiting::Nothing,
        (_, Some(0)) => Waiting::Nothing,
        (_, Some(n)) => Waiting::Commits(n),
        (_, None) => Waiting::Unknown,
    }
}

// "main b2b2b2b since 20 Dec 14:05, by grace".
fn deployed_text(env: &DeployEnv) -> String {
    let Some(d) = &env.deployed else {
        return "Nothing deployed".into();
    };
    let reference = Some(d.reference.as_str()).filter(|r| !r.is_empty() && !d.sha.starts_with(*r));
    let at = parse(&d.at).map(|t| format!("since {}", stamp(t, now_ms())));
    let words = [reference.map(str::to_owned), Some(short(&d.sha).to_owned()), at];
    let line = words.into_iter().flatten().collect::<Vec<_>>().join(" ");
    if d.by.is_empty() {
        line
    } else {
        format!("{line}, by {}", d.by)
    }
}

// "Starting the new version, 2 of 3 · 2m".
fn step_text(l: &DeployRecord) -> String {
    let step = if l.description.is_empty() {
        "Deploying"
    } else {
        l.description.as_str()
    };
    let took = parse(&l.at).map(|t| age(t as f64, now_ms() as f64));
    match took.filter(|t| t != "now") {
        Some(took) => format!("{step} · {took}"),
        None => step.to_owned(),
    }
}

fn failed_text(l: &DeployRecord) -> String {
    let at = parse(&l.at).map_or_else(String::new, |t| format!(" {}", stamp(t, now_ms())));
    let why = Some(l.description.as_str()).filter(|d| !d.is_empty());
    format!(
        "The deploy{at} failed{}",
        why.map(|w| format!(": {w}")).unwrap_or_default()
    )
}

// "6 Jan", with the time where the version that runs now is of the same day.
fn version_day(to: i64, runs: Option<i64>, now: i64) -> String {
    let same = runs.is_some_and(|r| day_start(r) == day_start(to));
    let day = day(to, now);
    if same { format!("{day} {}", clock(to)) } else { day }
}

// "Put back 6 Jan"; none when no earlier version is left.
pub fn put_back(env: &DeployEnv, now: i64) -> Option<String> {
    let runs = parse(&env.deployed.as_ref()?.at);
    let to = parse(&env.rollback_to.as_ref()?.at)?;
    Some(format!("Put back {}", version_day(to, runs, now)))
}

// Which versions are left out, for the question.
pub fn left_out(env: &DeployEnv, now: i64) -> Option<String> {
    match env.skipped.as_slice() {
        [] => None,
        [one] => Some(format!(
            "The version of {} was taken back once, so it is left out.",
            day(parse(one)?, now)
        )),
        more => Some(format!(
            "{} versions were taken back once, so they are left out.",
            more.len()
        )),
    }
}

pub fn warning(env: &DeployEnv) -> Option<&'static str> {
    if env.production {
        Some("This is a production environment.")
    } else if env.default_branch_only {
        Some("Only the default branch deploys here.")
    } else {
        None
    }
}

#[derive(Clone)]
pub enum Ask {
    // What the server says would go out.
    Deploy(DeployEnv, DeployVersion),
    Rollback(DeployEnv),
}

pub struct Deploy {
    api: Api,
    store: Entity<Store>,
    pub focus: FocusHandle,
    chat: String,
    pub app: String,
    pub status: Option<DeployStatus>,
    pub error: Option<String>,
    pub loading: bool,
    // The environment whose waiting changes show, and whether all of them do.
    open: Option<String>,
    all: bool,
    follow: Option<Task<()>>,
    // Reads what would go out, before the question. Dropping it ends that.
    look: Option<Task<()>>,
    // A deploy or rollback is on its way to the server, and why the last one was refused.
    sending: bool,
    refused: Option<String>,
    // Why the running job could not be polled.
    lost: Option<String>,
    // The deploy started here, with the name of its environment.
    pub job: Option<DeployJob>,
    job_env: String,
    pub ask: Option<Ask>,
    // The environment a branch or commit is typed for.
    typing: Option<DeployEnv>,
    reference: Entity<InputState>,
    scroll: ScrollHandle,
    _subs: Vec<Subscription>,
}

impl Deploy {
    pub fn new(api: Api, store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let reference = cx.new(|cx| InputState::new(window, cx).placeholder("Branch or commit"));
        let subs = vec![cx.subscribe(&reference, |d, _, ev: &InputEvent, cx| match ev {
            InputEvent::Change => cx.notify(),
            InputEvent::PressEnter { .. } => d.look_typed(cx),
            _ => {}
        })];
        Self {
            api,
            store,
            focus: cx.focus_handle(),
            chat: String::new(),
            app: String::new(),
            status: None,
            error: None,
            loading: false,
            open: None,
            all: false,
            follow: None,
            look: None,
            job: None,
            job_env: String::new(),
            ask: None,
            typing: None,
            sending: false,
            refused: None,
            lost: None,
            reference,
            scroll: ScrollHandle::new(),
            _subs: subs,
        }
    }

    pub fn load(&mut self, cx: &mut Context<Self>) {
        let chat = chat_id(&self.store, cx);
        if chat != self.chat {
            self.chat = chat;
            self.app.clear();
            self.status = None;
            self.error = None;
            self.ask = None;
            self.look = None;
            self.typing = None;
            self.open = None;
            self.job = None;
            self.lost = None;
        }
        self.loading = true;
        cx.notify();
        self.read(cx);
    }

    fn read(&mut self, cx: &mut Context<Self>) {
        let (api, chat, app) = (self.api.clone(), self.chat.clone(), self.app.clone());
        let asked = (chat.clone(), app.clone());
        cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move { api.deploy_status(&chat, &app) }).await;
            let _ = this.update(cx, |d, cx| {
                // A late reply for another app or chat would put its environments under this one.
                if (&d.chat, &d.app) != (&asked.0, &asked.1) {
                    return;
                }
                d.loading = false;
                match got {
                    Ok(s) => {
                        d.status = Some(s);
                        d.error = None;
                    }
                    Err(e) => {
                        // The environments shown stay, unless the folder has none.
                        if no_app(&e) {
                            d.status = None;
                        }
                        d.error = Some(e);
                    }
                }
                d.follow(cx);
                cx.notify();
            });
        })
        .detach();
    }

    // While an environment is being deployed its step changes, so the page reads again.
    fn follow(&mut self, cx: &mut Context<Self>) {
        let runs = self
            .status
            .as_ref()
            .is_some_and(|s| s.envs.iter().any(|e| running(e).is_some()));
        self.follow = runs.then(|| {
            cx.spawn(async move |this, cx| {
                wake::wait(FOLLOW, Scope::Page(Page::Deploy), cx).await;
                let _ = this.update(cx, |d, cx| d.read(cx));
            })
        });
    }

    fn pick_app(&mut self, app: String, cx: &mut Context<Self>) {
        self.app = app;
        self.ask = None;
        self.look = None;
        self.typing = None;
        self.open = None;
        self.load(cx);
    }

    fn waiting(&self, env: &DeployEnv) -> Waiting {
        waiting(env, self.status.as_ref().map_or("", |s| &s.head.sha))
    }

    fn type_branch(&mut self, env: DeployEnv, window: &mut Window, cx: &mut Context<Self>) {
        let branch = self.status.as_ref().map(|s| s.head.branch.clone()).unwrap_or_default();
        self.reference.update(cx, |i, cx| i.set_value(branch, window, cx));
        self.reference.read(cx).focus_handle(cx).focus(window, cx);
        self.typing = Some(env);
        self.look = None;
        self.refused = None;
        cx.notify();
    }

    fn cancel(&mut self, _: &Cancel, window: &mut Window, cx: &mut Context<Self>) {
        if self.typing.take().is_none() {
            cx.propagate();
            return;
        }
        self.look = None;
        self.focus.focus(window, cx);
        cx.notify();
    }

    fn typed(&self, cx: &App) -> String {
        self.reference.read(cx).value().trim().to_string()
    }

    fn look_typed(&mut self, cx: &mut Context<Self>) {
        let typed = self.typed(cx);
        if let Some(env) = self.typing.clone().filter(|_| !typed.is_empty()) {
            self.look(env, typed, cx);
        }
    }

    // Asks the server what would go out, main when `reference` is empty, and then the user.
    fn look(&mut self, env: DeployEnv, reference: String, cx: &mut Context<Self>) {
        let Some(app) = self.status.as_ref().map(|s| s.app.clone()) else {
            return;
        };
        if self.sending || self.look.is_some() || self.ask.is_some() {
            return;
        }
        self.refused = None;
        let (api, chat, name) = (self.api.clone(), self.chat.clone(), env.name.clone());
        self.look = Some(cx.spawn(async move |this, cx| {
            let got = cx
                .background_spawn(async move { api.deploy_version(&chat, &app, &name, &reference) })
                .await;
            let _ = this.update(cx, |d, cx| {
                d.look = None;
                match got {
                    Ok(v) => d.ask = Some(Ask::Deploy(env, v)),
                    Err(e) => d.refused = Some(e),
                }
                cx.notify();
            });
        }));
        cx.notify();
    }

    // The question was answered with yes.
    fn send_asked(&mut self, cx: &mut Context<Self>) {
        if let Some(ask) = self.ask.take() {
            self.send(ask, cx);
        }
        cx.notify();
    }

    fn send(&mut self, ask: Ask, cx: &mut Context<Self>) {
        let Some(app) = self.status.as_ref().map(|s| s.app.clone()).filter(|_| !self.sending) else {
            return;
        };
        self.sending = true;
        self.refused = None;
        let (api, chat) = (self.api.clone(), self.chat.clone());
        let (Ask::Deploy(env, _) | Ask::Rollback(env)) = &ask;
        let (name, label) = (env.name.clone(), env.label.clone());
        cx.spawn(async move |this, cx| {
            let got = cx
                .background_spawn(async move {
                    match ask {
                        Ask::Deploy(env, v) => api.deploy_run(&chat, &app, &env.name, &v),
                        Ask::Rollback(env) => {
                            let sha = env.rollback_to.map(|r| r.sha).unwrap_or_default();
                            api.deploy_rollback(&chat, &app, &env.name, &sha)
                        }
                    }
                })
                .await;
            let _ = this.update(cx, |d, cx| {
                d.sending = false;
                match got {
                    Ok(job) => {
                        d.typing = None;
                        d.job_env = label;
                        d.read(cx);
                        d.track(job, cx);
                    }
                    // The typed branch stays, to send again. The page shows what is new since the question.
                    Err(e) => {
                        d.refused = Some(e);
                        d.open = Some(name);
                        d.read(cx);
                    }
                }
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }

    // Shows the job and polls it until it is done; a finished deploy reloads the environments.
    fn track(&mut self, job: DeployJob, cx: &mut Context<Self>) {
        let done = job.done;
        let id = job.id.clone();
        self.job = Some(job);
        cx.notify();
        if done {
            self.load(cx);
            return;
        }
        let (api, chat) = (self.api.clone(), self.chat.clone());
        cx.spawn(async move |this, cx| {
            wake::wait(POLL, Scope::Page(Page::Deploy), cx).await;
            let job_id = id.clone();
            let got = cx.background_spawn(async move { api.deploy_job(&chat, &job_id) }).await;
            let _ = this.update(cx, |d, cx| {
                let Some(held) = d.job.clone().filter(|j| j.id == id) else {
                    return;
                };
                let (next, lost) = polled(held, got);
                d.lost = lost;
                d.track(next, cx);
            });
        })
        .detach();
    }

    // Where it is scrolled to, for Back and Forward.
    pub fn place(&self) -> Spot {
        Spot::new(&[], Top::of(&self.scroll))
    }

    pub fn go_to(&mut self, spot: &Spot, _: &mut Window, cx: &mut Context<Self>) -> bool {
        spot.top.put(&self.scroll);
        cx.notify();
        true
    }

    // What a chat reads of it.
    pub fn page_text(&self) -> PageText {
        let page = PageText::new("Deploy");
        let Some(s) = &self.status else { return page };
        let env = |e: &DeployEnv| {
            let on = |d: &DeployRecord| format!("{} {} by {} at {}", d.sha, d.state, d.by, d.at);
            let on = e.deployed.as_ref().map_or("nothing deployed".to_owned(), on);
            format!("{}: {on}", e.name)
        };
        let page = page.on(&s.app).list("Environments", s.envs.iter().map(env));
        match &self.job {
            Some(j) => page.list(
                &format!("Deploy to {}", self.job_env),
                j.lines.iter().rev().take(20).rev().cloned(),
            ),
            None => page,
        }
    }

    pub fn bridge_state(&self) -> Value {
        json!({
            "app": self.status.as_ref().map(|s| &s.app),
            "envs": self.status.as_ref().map(|s| s.envs.iter().map(|e| &e.name).collect::<Vec<_>>()),
            "job": self.job.as_ref().map(|j| json!({ "done": j.done, "ok": j.ok, "lines": j.lines.len() })),
            "asking": self.ask.is_some() || self.typing.is_some(),
            "refused": self.refused,
            "lost": self.lost,
            "loading": self.loading,
            "error": self.error,
        })
    }

    fn toggle_commits(&mut self, name: String, cx: &mut Context<Self>) {
        self.open = if self.open.as_ref() == Some(&name) {
            None
        } else {
            Some(name)
        };
        self.all = false;
        cx.notify();
    }

    // What the row's Deploy does not do.
    fn env_menu(env: &DeployEnv, cx: &mut Context<Self>) -> Rc<Vec<Entry>> {
        let (me, typed) = (cx.entity().downgrade(), env.clone());
        let mut entries = vec![Entry::new(
            "Deploy a branch or commit…",
            "git-branch",
            move |window, cx| {
                let _ = me.update(cx, |d, cx| d.type_branch(typed.clone(), window, cx));
            },
        )];
        if let Some(label) = put_back(env, now_ms()) {
            let (me, back) = (cx.entity().downgrade(), env.clone());
            entries.push(Entry::new(label, "history", move |_, cx| {
                let _ = me.update(cx, |d, cx| {
                    d.ask = Some(Ask::Rollback(back.clone()));
                    cx.notify();
                });
            }));
        }
        Rc::new(entries)
    }

    // An environment, the first or last of the card by `ends`, and under it the commits that wait or the field for a
    // branch when one of them is open.
    fn env_el(&self, env: &DeployEnv, ends: (bool, bool), c: &Colors, cx: &mut Context<Self>) -> Div {
        let name = &env.name;
        let waits = self.waiting(env);
        let commits = matches!(waits, Waiting::Commits(_)).then_some(&env.changes);
        let open = commits.is_some() && self.open.as_ref() == Some(name);
        let news = match (running(env), failed(env)) {
            (Some(l), _) => Some((step_text(l), c.fg_muted)),
            (_, Some(l)) => Some((failed_text(l), c.err)),
            _ => None,
        };
        let news = news.map(|(text, color)| {
            div()
                .text_size(tokens::TEXT_SMALL)
                .text_color(color)
                .child(kit::cut(text))
        });
        let behind = match waits {
            Waiting::Commits(n) => Some(
                div()
                    .flex()
                    .flex_none()
                    .items_center()
                    .gap(tokens::SPACE_4)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg)
                    .child(format!("{} behind", plural(n, "change")))
                    .child(kit::icon(
                        if open { "chevron-down" } else { "chevron-right" },
                        tokens::ICON_SMALL,
                        c.fg_muted,
                    )),
            ),
            Waiting::Nothing => Some(kit::meta("Up to date", c.fg_muted)),
            _ => None,
        };
        let deploy = waits.can_deploy().then(|| {
            let env = env.clone();
            kit::button(SharedString::from(format!("dp-deploy-{name}")), "Deploy", c)
                .when(self.sending || self.look.is_some(), |b| b.opacity(tokens::OFF))
                .on_click(cx.listener(move |d, _, _, cx| {
                    // The row under it shows the commits.
                    cx.stop_propagation();
                    d.look(env.clone(), String::new(), cx);
                }))
        });
        let id = SharedString::from(format!("dp-env-{name}"));
        let row = if commits.is_some() {
            let name = name.clone();
            kit::stop(kit::row(id, c), c, cx)
                .on_click(cx.listener(move |d, _, _, cx| d.toggle_commits(name.clone(), cx)))
        } else {
            kit::still_row(id).into()
        };
        let lines = kit::lines(env.label.clone(), Some(deployed_text(env)), c).children(news);
        // What waits stands under the text where it would leave that too little room.
        let said = div()
            .flex()
            .flex_1()
            .min_w_0()
            .flex_wrap()
            .items_center()
            .gap_x(tokens::SPACE_12)
            .gap_y(tokens::SPACE_2)
            .child(lines.min_w(px(240.)))
            .children(behind);
        let row = row
            .child(said)
            .children(deploy)
            .child(menu::button(&format!("dp-{name}"), Self::env_menu(env, cx)));
        let typing = self.typing.as_ref().is_some_and(|t| t.name == *name);
        let (first, last) = ends;
        let row = kit::round_ends(row, first, last && !open && !typing);
        div()
            .flex()
            .flex_col()
            .child(row)
            .children(commits.filter(|_| open).map(|list| self.commits_el(list, c, cx)))
            .children(typing.then(|| self.branch_el(env, c, cx)))
    }

    fn commits_el(&self, commits: &[DeployChange], c: &Colors, cx: &mut Context<Self>) -> Div {
        let now = now_ms();
        let shown = if self.all { commits.len() } else { kit::FOLD };
        let rows = commits.iter().take(shown).enumerate().map(|(i, k)| {
            div()
                .id(("dp-commit", i))
                .flex()
                .items_center()
                .gap(tokens::SPACE_12)
                .min_h(tokens::H_NAV)
                .pl(tokens::SPACE_24)
                .pr(kit::ROW_PAD)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg)
                .child(div().flex_1().min_w_0().child(kit::cut(k.title.clone())))
                .children(parse(&k.at).map(|at| kit::end(stamp(at, now), c.fg_muted)))
        });
        let more = (shown < commits.len()).then(|| {
            kit::show_all("dp-all-commits", commits.len(), c)
                .pl(tokens::SPACE_24)
                .on_click(cx.listener(|d, _, _, cx| {
                    d.all = true;
                    cx.notify();
                }))
        });
        div()
            .flex()
            .flex_col()
            .pb(tokens::SPACE_8)
            .children(rows)
            .children(more)
    }

    // The field for another branch or commit. Enter and its button open the question.
    fn branch_el(&self, env: &DeployEnv, c: &Colors, cx: &mut Context<Self>) -> Div {
        let label = if self.sending {
            "Sending".to_string()
        } else if self.look.is_some() {
            "Reading".to_string()
        } else {
            format!("Deploy to {}", env.label)
        };
        let send = if self.sending || self.look.is_some() || self.typed(cx).is_empty() {
            kit::primary_off("dp-send", label, "rocket", c)
        } else {
            kit::primary("dp-send", label, "rocket", c).on_click(cx.listener(|d, _, _, cx| d.look_typed(cx)))
        };
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .px(kit::ROW_PAD)
            .pb(tokens::SPACE_12)
            .child(Input::new(&self.reference))
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .child(
                        div()
                            .flex_1()
                            .min_w(px(160.))
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.warn)
                            .children(warning(env)),
                    )
                    .child(
                        kit::button("dp-cancel", "Cancel", c)
                            .on_click(cx.listener(|d, _, window, cx| d.cancel(&Cancel, window, cx))),
                    )
                    .child(send),
            )
    }

    fn question(&self, cx: &mut Context<Self>) -> Option<Dialog> {
        let (title, text, act) = match self.ask.as_ref()? {
            Ask::Deploy(env, v) => (v.question.clone(), v.detail.clone(), format!("Deploy to {}", env.label)),
            Ask::Rollback(env) => {
                let now = now_ms();
                let text = [
                    Some("It replaces the version that runs there now.".to_owned()),
                    left_out(env, now),
                    warning(env).map(str::to_owned),
                ];
                let title = format!("{} on {}?", put_back(env, now)?, env.label);
                let text = text.into_iter().flatten().collect::<Vec<_>>().join(" ");
                (title, text, "Put it back".to_owned())
            }
        };
        Some(
            dialog::dialog(
                "dp-ask",
                title,
                text,
                act,
                cx.listener(|d, _, _, cx| d.send_asked(cx)),
                cx.listener(|d, _, _, cx| {
                    d.ask = None;
                    cx.notify();
                }),
            )
            .careful(),
        )
    }

    fn job_el(&self, job: &DeployJob, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let env = &self.job_env;
        let (text, color) = match (job.done, job.ok) {
            (false, _) => (format!("Deploying to {env}"), c.fg_muted),
            (true, true) => (format!("Deployed to {env}"), c.ok),
            (true, false) => (format!("The deploy to {env} did not succeed"), c.err),
        };
        let url = job.url.clone();
        let mut meta: Vec<AnyElement> = vec![];
        if !url.is_empty() {
            meta.push(
                small("dp-job-open", "Open")
                    .on_click(move |_, _, cx| cx.open_url(&url))
                    .into_any_element(),
            );
        }
        if job.done {
            meta.push(
                small("dp-job-close", "Close")
                    .on_click(cx.listener(|d, _, _, cx| {
                        d.job = None;
                        cx.notify();
                    }))
                    .into_any_element(),
            );
        }
        let head = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_4)
            .px(tokens::SPACE_8)
            .h(tokens::H_HEADER)
            .child(div().flex_1().text_color(color).child(text))
            .children(meta);
        let lost = self
            .lost
            .clone()
            .map(|e| kit::error_line(format!("{e}, asking again"), &c));
        group([head].into_iter().chain(lost)).child(mono(job.lines.join("\n"), &c).whitespace_normal())
    }
}

fn no_app(e: &str) -> bool {
    e.contains("no deploy app")
}

// The job after a poll, and why the server could not be asked. Only a server that is away is asked again: one that
// answers with an error no longer knows the job.
fn polled(held: DeployJob, got: Result<DeployJob, String>) -> (DeployJob, Option<String>) {
    let e = match got {
        Ok(DeployJob { error: Some(e), .. }) => e,
        Ok(j) => return (j, None),
        Err(e) if e == NO_SERVER || e == NO_ANSWER => return (held, Some(e)),
        Err(e) => e,
    };
    let lines = [held.lines, vec![e]].concat();
    let done = DeployJob {
        done: true,
        lines,
        ..held
    };
    (done, None)
}

impl Render for Deploy {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let s = self.status.clone();
        let title = s.as_ref().map_or("Deploy".to_string(), |s| s.app.clone());
        let mut head = kit::title_bar(title, None, &c);
        if let Some(s) = s.as_ref().filter(|s| s.apps.len() > 1) {
            let items = s.apps.iter().map(|a| {
                let app = a.clone();
                kit::seg_item(SharedString::from(format!("dp-app-{a}")), a.clone(), *a == s.app, &c)
                    .on_click(cx.listener(move |d, _, _, cx| d.pick_app(app.clone(), cx)))
            });
            head = head.child(kit::segmented(items, &c));
        }
        let refresh = if self.loading { "loading" } else { "refresh" };
        let head = head.child(
            kit::icon_button("dp-refresh", "Refresh", refresh, &c)
                .tip("Refresh")
                .on_click(cx.listener(|d, _, _, cx| d.load(cx))),
        );
        let mut body = kit::body();
        if let Some(e) = &self.error {
            body = body.child(if no_app(e) {
                kit::empty("No deploy app here. This repo has no .deploy/app.yaml", &c)
            } else {
                let retry = kit::button("dp-retry", "Retry", &c).on_click(cx.listener(|d, _, _, cx| d.load(cx)));
                kit::failed(format!("Could not load the environments: {e}"), Some(retry), &c)
            });
        }
        if let Some(st) = &s {
            let rows: Vec<_> = st
                .envs
                .iter()
                .enumerate()
                .map(|(i, e)| {
                    let ends = (i == 0, i + 1 == st.envs.len());
                    self.env_el(e, ends, &c, cx).into_any_element()
                })
                .collect();
            let url = st.service_url.clone();
            let service = kit::stop(kit::row("dp-service", &c), &c, cx)
                .child(kit::lines("Open in the deploy service", None, &c))
                .child(kit::icon("link-external", tokens::ICON, c.fg_muted))
                .on_click(move |_, _, cx| cx.open_url(&url));
            body = body
                .child(kit::group(
                    kit::section("Environments", &c),
                    kit::list(rows, kit::ROW_PAD, &c),
                ))
                .child(kit::list(vec![service.into_any_element()], kit::ROW_PAD, &c));
        } else if self.error.is_none() {
            body = body.child(kit::loading("dp-loading", 4));
        }
        if let Some(job) = self.job.clone() {
            body = body.child(self.job_el(&job, cx));
        }
        let note = self.refused.clone().map(|e| {
            let close = kit::icon_button("dp-note-close", "Close", "close", &c)
                .tip("Close")
                .on_click(cx.listener(|d, _, _, cx| {
                    d.refused = None;
                    cx.notify();
                }));
            kit::note(e, c.err, vec![close], &c)
        });
        let page = kit::held(head, kit::page("deploy-scroll", body).track_scroll(&self.scroll));
        keys::over(div().id("deploy-page"), CONTEXT, Some(&self.scroll))
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::cancel))
            .size_full()
            .child(kit::noted(page, note))
            .children(self.question(cx))
    }
}

#[cfg(test)]
#[path = "deploy_tests.rs"]
mod ask_tests;

#[cfg(test)]
mod tests {
    use super::{DeployEnv, DeployJob, DeployRecord, NO_SERVER, Waiting, polled, waiting};

    #[test]
    fn deploy_shows_only_where_something_waits() {
        let record = |sha: &str, state: &str| {
            Some(DeployRecord {
                sha: sha.into(),
                state: state.into(),
                ..Default::default()
            })
        };
        let env = |deployed: Option<DeployRecord>, latest: Option<DeployRecord>| DeployEnv {
            deployed,
            latest,
            ..Default::default()
        };
        let old = || record("old", "success");
        let cases = [
            (env(None, None), None, Waiting::First),
            (env(record("head", "success"), None), None, Waiting::Nothing),
            (env(old(), old()), Some(4), Waiting::Commits(4)),
            // The deployed commit has all of main.
            (env(old(), old()), Some(0), Waiting::Nothing),
            (env(old(), old()), None, Waiting::Unknown),
            (env(old(), record("head", "in_progress")), Some(4), Waiting::Running),
            (env(old(), record("head", "failure")), Some(4), Waiting::Commits(4)),
        ];
        for (env, behind, want) in cases {
            assert_eq!(waiting(&DeployEnv { behind, ..env }, "head"), want);
            let shown = !matches!(want, Waiting::Running | Waiting::Nothing);
            assert_eq!(want.can_deploy(), shown);
        }
    }

    #[test]
    fn a_job_the_server_forgot_ends() {
        let held = DeployJob {
            id: "j1".into(),
            lines: vec!["Started".into()],
            ..Default::default()
        };
        let (job, lost) = polled(held.clone(), Err(NO_SERVER.into()));
        assert_eq!((job.done, lost.as_deref()), (false, Some(NO_SERVER)));
        let (job, lost) = polled(held, Err("No such deploy job".into()));
        assert_eq!((job.done, job.ok, lost), (true, false, None));
        assert_eq!(job.lines, ["Started", "No such deploy job"]);
    }
}
