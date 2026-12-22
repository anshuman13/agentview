// The Deploy page: the open chat's repo's deploy app, each environment with what is deployed there, Deploy (HEAD or a
// typed branch or commit) and Roll back after a confirm, and the running deploy's log, polled every 3 s.
use crate::theme::kit::Tip as _;
use std::time::Duration;

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::{Disableable, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use super::data::{DeployEnv, DeployJob, DeployRecord, DeployStatus};
use super::{card_row, chat_id, mono, short, tag};
use crate::finance::view::{error_line, group};
use crate::hub::wiki::index::small;
use crate::net::{Api, NO_ANSWER, NO_SERVER};
use crate::shell::history::{Spot, Top};
use crate::shell::wake::{self, Scope};
use crate::sidebar::Page;
use crate::store::Store;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

actions!(deploy, [Cancel]);

const CONTEXT: &str = "Deploy";

pub fn init(cx: &mut App) {
    cx.bind_keys([KeyBinding::new("escape", Cancel, Some(CONTEXT))]);
}

const POLL: Duration = Duration::from_secs(3);

// The latest deploy when it is not the one in place: running, failed, or done but not yet shown as deployed.
pub fn pending_latest(env: &DeployEnv) -> Option<&DeployRecord> {
    let l = env.latest.as_ref()?;
    let same = env.deployed.as_ref().is_some_and(|d| d.id == l.id) && l.state == "success";
    (!l.state.is_empty() && l.state != "inactive" && !same).then_some(l)
}

pub fn env_meta(env: &DeployEnv, s: &DeployStatus) -> String {
    let Some(d) = &env.deployed else {
        return "Nothing deployed".into();
    };
    let at = jiff::Timestamp::strptime("%Y-%m-%dT%H:%M:%S%.fZ", &d.at)
        .or_else(|_| d.at.parse::<jiff::Timestamp>())
        .map(|t| crate::hub::wiki::index::ago(t.as_millisecond()))
        .unwrap_or_default();
    let by = if d.by.is_empty() {
        String::new()
    } else {
        format!(" by {}", d.by)
    };
    let head = if d.sha == s.head.sha { " · HEAD" } else { "" };
    let reference = if d.reference.is_empty() {
        &s.head.branch
    } else {
        &d.reference
    };
    format!("{reference} · {at}{by}{head}")
}

pub fn warning(env: &DeployEnv) -> Option<&'static str> {
    if env.name.contains("prod") {
        Some("This is a production environment.")
    } else if env.default_branch_only {
        Some("Only the default branch deploys here.")
    } else {
        None
    }
}

#[derive(Clone)]
pub enum Ask {
    // Deploys `Some(sha)`, or the branch or commit typed in the field.
    Deploy { env: DeployEnv, reference: Option<String> },
    Rollback { env: DeployEnv },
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
    // A deploy or rollback is on its way to the server, and why the last one was refused.
    sending: bool,
    refused: Option<String>,
    // Why the running job could not be polled.
    lost: Option<String>,
    pub job: Option<DeployJob>,
    pub ask: Option<Ask>,
    reference: Entity<InputState>,
    scroll: ScrollHandle,
    _subs: Vec<Subscription>,
}

impl Deploy {
    pub fn new(api: Api, store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let reference = cx.new(|cx| InputState::new(window, cx).placeholder("Branch or commit"));
        let subs = vec![cx.subscribe(&reference, |d, _, ev: &InputEvent, cx| match ev {
            InputEvent::Change => cx.notify(),
            InputEvent::PressEnter { .. } => d.run(cx),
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
            job: None,
            ask: None,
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
            self.chat = chat.clone();
            self.app.clear();
            self.status = None;
            self.error = None;
            self.ask = None;
            self.job = None;
            self.lost = None;
        }
        self.loading = true;
        cx.notify();
        let (api, app) = (self.api.clone(), self.app.clone());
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
                cx.notify();
            });
        })
        .detach();
    }

    fn pick_app(&mut self, app: String, cx: &mut Context<Self>) {
        self.app = app;
        self.ask = None;
        self.load(cx);
    }

    fn open_ask(&mut self, ask: Ask, window: &mut Window, cx: &mut Context<Self>) {
        if let (Ask::Deploy { reference: None, .. }, Some(s)) = (&ask, &self.status) {
            let branch = s.head.branch.clone();
            self.reference.update(cx, |i, cx| i.set_value(branch, window, cx));
            self.reference.read(cx).focus_handle(cx).focus(window, cx);
        } else {
            self.focus.focus(window, cx);
        }
        self.ask = Some(ask);
        self.refused = None;
        cx.notify();
    }

    fn cancel(&mut self, _: &Cancel, window: &mut Window, cx: &mut Context<Self>) {
        if self.ask.take().is_none() {
            cx.propagate();
            return;
        }
        self.focus.focus(window, cx);
        cx.notify();
    }

    // A deploy of a typed branch or commit waits until one is typed.
    fn ready(&self, cx: &App) -> bool {
        !matches!(self.ask, Some(Ask::Deploy { reference: None, .. }))
            || !self.reference.read(cx).value().trim().is_empty()
    }

    fn run(&mut self, cx: &mut Context<Self>) {
        if self.sending || !self.ready(cx) {
            return;
        }
        let (Some(ask), Some(s)) = (self.ask.clone(), self.status.clone()) else {
            return;
        };
        self.sending = true;
        self.refused = None;
        let typed = self.reference.read(cx).value().trim().to_string();
        let (api, chat) = (self.api.clone(), self.chat.clone());
        cx.spawn(async move |this, cx| {
            let got = cx
                .background_spawn(async move {
                    match ask {
                        Ask::Deploy { env, reference } => {
                            api.deploy_run(&chat, &s.app, &env.name, &reference.unwrap_or(typed))
                        }
                        Ask::Rollback { env } => {
                            let sha = env.rollback_to.map(|r| r.sha).unwrap_or_default();
                            api.deploy_rollback(&chat, &s.app, &env.name, &sha)
                        }
                    }
                })
                .await;
            let _ = this.update(cx, |d, cx| {
                d.sending = false;
                match got {
                    Ok(job) => {
                        d.ask = None;
                        d.track(job, cx);
                    }
                    // The question and the typed branch stay, to send again.
                    Err(e) => d.refused = Some(format!("Not started: {e}")),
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

    pub fn bridge_state(&self) -> Value {
        json!({
            "app": self.status.as_ref().map(|s| &s.app),
            "envs": self.status.as_ref().map(|s| s.envs.iter().map(|e| &e.name).collect::<Vec<_>>()),
            "job": self.job.as_ref().map(|j| json!({ "done": j.done, "ok": j.ok, "lines": j.lines.len() })),
            "asking": self.ask.is_some(),
            "refused": self.refused,
            "lost": self.lost,
            "loading": self.loading,
            "error": self.error,
        })
    }

    fn env_row(&self, env: &DeployEnv, s: &DeployStatus, c: &Colors, cx: &mut Context<Self>) -> Stateful<Div> {
        let mut trailing = vec![];
        if let Some(l) = pending_latest(env) {
            let (text, color) = match l.state.as_str() {
                "success" => ("Deployed".to_string(), c.ok),
                "failure" | "error" => (
                    if l.description.is_empty() {
                        "Failed".into()
                    } else {
                        l.description.clone()
                    },
                    c.err,
                ),
                _ => (
                    if l.description.is_empty() {
                        "Deploying".into()
                    } else {
                        l.description.clone()
                    },
                    c.warn,
                ),
            };
            trailing.push(tag(text, color));
        }
        let name = &env.name;
        let (e1, e2, e3) = (env.clone(), env.clone(), env.clone());
        let head = s.head.sha.clone();
        trailing.push(
            kit::button(SharedString::from(format!("dp-deploy-{name}")), "Deploy", c)
                .tip(format!("Deploy {}", short(&head)))
                .on_click(cx.listener(move |d, _, window, cx| {
                    d.open_ask(
                        Ask::Deploy {
                            env: e1.clone(),
                            reference: Some(head.clone()),
                        },
                        window,
                        cx,
                    );
                }))
                .into_any_element(),
        );
        trailing.push(
            kit::button(SharedString::from(format!("dp-ref-{name}")), "Branch…", c)
                .on_click(cx.listener(move |d, _, window, cx| {
                    d.open_ask(
                        Ask::Deploy {
                            env: e2.clone(),
                            reference: None,
                        },
                        window,
                        cx,
                    );
                }))
                .into_any_element(),
        );
        if env.rollback_to.is_some() && env.deployed.is_some() {
            trailing.push(
                kit::button(SharedString::from(format!("dp-rollback-{name}")), "Roll back", c)
                    .on_click(
                        cx.listener(move |d, _, window, cx| d.open_ask(Ask::Rollback { env: e3.clone() }, window, cx)),
                    )
                    .into_any_element(),
            );
        }
        card_row(
            SharedString::from(format!("dp-env-{name}")),
            env.label.clone(),
            env_meta(env, s),
            trailing,
            c,
        )
    }

    fn ask_el(&self, ask: &Ask, s: &DeployStatus, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let (title, detail, env, action, field) = match ask {
            Ask::Deploy {
                env,
                reference: Some(r),
            } => (
                format!("Deploy to {}?", env.label),
                format!(
                    "Deploys {} (HEAD of {}) of {} to {} through the deploy service.",
                    short(r),
                    s.head.branch,
                    s.app,
                    env.label
                ),
                env,
                "Deploy",
                false,
            ),
            Ask::Deploy { env, reference: None } => (
                format!("Deploy to {}?", env.label),
                format!(
                    "Branch or commit of {} to deploy to {} through the deploy service.",
                    s.app, env.label
                ),
                env,
                "Deploy",
                true,
            ),
            Ask::Rollback { env } => {
                let (to, from) = (
                    env.rollback_to.clone().unwrap_or_default(),
                    env.deployed.clone().unwrap_or_default(),
                );
                (
                    format!("Roll back {}?", env.label),
                    format!("Redeploys {} in place of {}.", short(&to.sha), short(&from.sha)),
                    env,
                    "Roll back",
                    false,
                )
            }
        };
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .p(tokens::SPACE_12)
            .rounded(tokens::R_DIALOG)
            .border_1()
            .border_color(c.border)
            .bg(c.surf_panel)
            .child(div().text_color(c.fg_strong).child(title))
            .child(div().text_size(tokens::TEXT_SMALL).text_color(c.fg).child(detail))
            .children(warning(env).map(|w| div().text_size(tokens::TEXT_SMALL).text_color(c.warn).child(w)))
            .when(field, |d| d.child(Input::new(&self.reference)))
            .children(
                self.refused
                    .clone()
                    .map(|e| div().text_size(tokens::TEXT_SMALL).text_color(c.err).child(e)),
            )
            .child(
                div()
                    .flex()
                    .justify_end()
                    .gap(tokens::SPACE_4)
                    .child(
                        small("dp-ask-cancel", "Cancel").on_click(cx.listener(|d, _, window, cx| {
                            d.cancel(&Cancel, window, cx);
                        })),
                    )
                    .child(
                        Button::new("dp-ask-run")
                            .label(if self.sending { "Sending" } else { action })
                            .primary()
                            .xsmall()
                            .disabled(self.sending || !self.ready(cx))
                            .on_click(cx.listener(|d, _, _, cx| d.run(cx))),
                    ),
            )
    }

    fn job_el(&self, job: &DeployJob, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let (text, color) = match (job.done, job.ok) {
            (false, _) => ("Deploying…", c.warn),
            (true, true) => ("Deployed", c.ok),
            (true, false) => ("Deploy did not succeed", c.err),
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
        let lost = self.lost.clone().map(|e| error_line(format!("{e}, asking again"), &c));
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
            kit::icon_button("dp-refresh", refresh, &c)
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
        if let (Some(ask), Some(st)) = (self.ask.clone(), &s) {
            body = body.child(self.ask_el(&ask, st, cx));
        }
        if let Some(st) = &s {
            let rows: Vec<_> = st
                .envs
                .iter()
                .map(|e| self.env_row(e, st, &c, cx).into_any_element())
                .collect();
            let url = st.service_url.clone();
            let service = kit::row("dp-service", &c)
                .child(kit::lines("Open in the deploy service", None, &c))
                .child(kit::icon("link-external", px(14.), c.fg_muted))
                .on_click(move |_, _, cx| cx.open_url(&url));
            body = body
                .child(kit::group(
                    kit::section("Environments", &c).child(kit::pill(rows.len().to_string(), c.fg_muted)),
                    kit::list(rows, kit::ROW_PAD, &c),
                ))
                .child(kit::list(vec![service.into_any_element()], kit::ROW_PAD, &c));
        } else if self.error.is_none() {
            body = body.child(kit::empty("Loading…", &c));
        }
        if let Some(job) = self.job.clone() {
            body = body.child(self.job_el(&job, cx));
        }
        div()
            .id("deploy-page")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::cancel))
            .size_full()
            .child(kit::held(
                head,
                kit::page("deploy-scroll", body).track_scroll(&self.scroll),
            ))
    }
}

#[cfg(test)]
mod tests {
    use super::{DeployJob, NO_SERVER, polled};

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
