use crate::protocol::{
    BuildAct, BuildDecision, BuildDesign, BuildFlow, BuildPlan, BuildTranscript, BuildView, CardSketch, ChangedSince,
    ChatDay, ClientMessage, DesignAct, Earlier, FindHit, LinkableSketch, PlanAct, RewindPreview, SketchAct,
    SpawnedBuild, WorkPage, WorkRow,
};
use std::error::Error;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use serde_json::Value;

const SERVER: &str = if cfg!(test) {
    // Nothing answers here, so no test reads the live server.
    "http://127.0.0.1:9"
} else {
    "http://127.0.0.1:7777"
};

// This Mac's server. A test copy sets AGENTVIEW_SERVER, so nothing in it reaches the live one.
pub fn local() -> &'static str {
    static LOCAL: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    LOCAL.get_or_init(|| local_from(std::env::var("AGENTVIEW_SERVER").ok()))
}

fn local_from(set: Option<String>) -> String {
    set.map(|s| s.trim_end_matches('/').to_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| SERVER.to_owned())
}

// The server of the saved Mac; this Mac's when none is saved.
pub fn server_of(mac: &str) -> &str {
    if mac.is_empty() {
        local()
    } else {
        mac.trim_end_matches('/')
    }
}

// What a command says that got no answer, as on Android.
pub const NOT_CONNECTED: &str = "Not connected, that did not reach the server";
pub const NO_SERVER: &str = "Not connected to the server";
pub const NO_ANSWER: &str = "The server did not answer in time";
const NO_HUB: &str = "Mordin is not answering";
// Events per page, as ROW_WINDOW in shared/protocol.ts.
pub const ROW_WINDOW: usize = 150;

// How long an answer to a design, a plan or a build may take.
const ACT_WAIT: Duration = Duration::from_secs(30);

pub type NetResult<T> = Result<T, Box<dyn Error + Send + Sync>>;

// Requests on their way, for the test bridge's `settle`; the event stream has its own agent and is not one of them.
static IN_FLIGHT: AtomicUsize = AtomicUsize::new(0);

pub fn in_flight() -> usize {
    IN_FLIGHT.load(Ordering::Relaxed)
}

fn counted(
    request: ureq::http::Request<ureq::SendBody>,
    next: ureq::middleware::MiddlewareNext,
) -> Result<ureq::http::Response<ureq::Body>, ureq::Error> {
    IN_FLIGHT.fetch_add(1, Ordering::Relaxed);
    let reply = next.handle(request);
    IN_FLIGHT.fetch_sub(1, Ordering::Relaxed);
    reply
}

#[derive(Clone, Copy)]
pub enum Part {
    Around,
    After,
}

// The server's HTTP API. No Origin header is sent, as on Android, so the access check passes as for the phone.
#[derive(Clone)]
pub struct Api {
    base: String,
    pub(super) agent: ureq::Agent,
}

impl Api {
    pub fn new(base: &str) -> Self {
        let agent = ureq::Agent::config_builder()
            .timeout_connect(Some(Duration::from_secs(5)))
            .timeout_global(Some(Duration::from_secs(60)))
            .middleware(counted)
            .build()
            .new_agent();
        Self {
            base: base.trim_end_matches('/').to_owned(),
            agent,
        }
    }

    pub fn base(&self) -> &str {
        &self.base
    }

    pub fn url(&self, path: &str, query: &[(&str, &str)]) -> String {
        let mut url = format!("{}{}", self.base, path);
        let mut sep = if path.contains('?') { '&' } else { '?' };
        for (k, v) in query.iter().filter(|(_, v)| !v.is_empty()) {
            url.push(sep);
            url.push_str(k);
            url.push('=');
            url.push_str(&enc(v));
            sep = '&';
        }
        url
    }

    // POST /api/cmd for the chat; `cid` names the event stream the reply goes to.
    // The error is one line for the user.
    pub fn cmd(&self, cid: &str, chat: &str, msg: &ClientMessage) -> Result<(), String> {
        let url = self.url("/api/cmd", &[("cid", cid), ("chat", chat)]);
        let body = serde_json::to_string(msg).map_err(|e| e.to_string())?;
        let reply = self
            .agent
            .post(&url)
            .config()
            .http_status_as_error(false)
            .build()
            .header("content-type", "application/json")
            .send(body);
        wrote(reply).and_then(reply_text).map(drop).map_err(|e| e.to_string())
    }

    // GET /api/chat/events: up to `limit` events before the event `before`.
    pub fn earlier(&self, chat: &str, before: &str, limit: usize) -> NetResult<Earlier> {
        let limit = limit.to_string();
        let url = self.url(
            "/api/chat/events",
            &[("chat", chat), ("before", before), ("limit", &limit)],
        );
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    // GET /api/chat/events: the event `id` with those around it, or those after it.
    pub fn part(&self, chat: &str, which: Part, id: &str) -> NetResult<Earlier> {
        let which = match which {
            Part::Around => "around",
            Part::After => "after",
        };
        let url = self.url("/api/chat/events", &[("chat", chat), (which, id)]);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    // GET /api/rewind/preview: the files that change when the chat goes back to before this prompt.
    pub fn rewind_preview(&self, chat: &str, prompt: &str) -> NetResult<RewindPreview> {
        let url = self.url("/api/rewind/preview", &[("chat", chat), ("id", prompt)]);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    // GET /api/review/changed: the files that changed since the changes of this review were undone.
    pub fn changed_since(&self, chat: &str, review: &str) -> NetResult<ChangedSince> {
        let url = self.url("/api/review/changed", &[("chat", chat), ("id", review)]);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    // GET /api/chat/find: the messages of the whole chat with every word of the query, oldest first.
    pub fn find_in_chat(&self, chat: &str, query: &str) -> NetResult<Vec<FindHit>> {
        let url = self.url("/api/chat/find", &[("chat", chat), ("q", query)]);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    // GET /api/chat/days: the first message of each day here, newest day first.
    pub fn chat_days(&self, chat: &str) -> NetResult<Vec<ChatDay>> {
        let zone = jiff::tz::TimeZone::system();
        let zone = zone.iana_name().unwrap_or_default();
        let url = self.url("/api/chat/days", &[("chat", chat), ("zone", zone)]);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    // GET /api/chat/output: all that a step of the chat printed, None when it is gone.
    pub fn output(&self, chat: &str, step: &str) -> NetResult<Option<String>> {
        #[derive(serde::Deserialize)]
        struct Output {
            text: Option<String>,
        }
        let url = self.url("/api/chat/output", &[("chat", chat), ("id", step)]);
        Ok(serde_json::from_str::<Output>(&self.get_text(&url)?)?.text)
    }

    // GET /api/chat/work: every agent, command and side chat of the chat.
    pub fn work(&self, chat: &str) -> NetResult<Vec<WorkRow>> {
        let url = self.url("/api/chat/work", &[("chat", chat)]);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    // GET /api/chat/work/page: one of them. `before` is the first step that is loaded, for the page before it.
    pub fn work_page(&self, chat: &str, id: &str, before: &str) -> NetResult<WorkPage> {
        let url = self.url("/api/chat/work/page", &[("chat", chat), ("id", id), ("before", before)]);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    // GET /api/chat/build-flow: the chat's newest build as lanes, None before it has a spec.
    pub fn build_flow(&self, chat: &str) -> NetResult<Option<BuildFlow>> {
        let url = self.url("/api/chat/build-flow", &[("chat", chat)]);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    // GET /api/build/design: the design of the chat's newest build, None without one.
    pub fn build_design(&self, chat: &str) -> NetResult<Option<BuildDesign>> {
        let url = self.url("/api/build/design", &[("chat", chat)]);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    // GET /api/build/design/file: a version's page or a reference's picture, by the name the design gives.
    pub fn design_file(&self, chat: &str, name: &str) -> NetResult<Vec<u8>> {
        self.build_file("/api/build/design/file", &[("chat", chat), ("name", name)])
    }

    fn build_file(&self, path: &str, query: &[(&str, &str)]) -> NetResult<Vec<u8>> {
        let url = self.url(path, query);
        let sent = self.agent.get(&url).config().http_status_as_error(false).build();
        let mut r = read(sent.call())?;
        if r.status().as_u16() >= 400 {
            return Err(reply_text(r).err().unwrap_or_else(|| NO_ANSWER.into()));
        }
        Ok(r.body_mut().with_config().limit(64 << 20).read_to_vec()?)
    }

    // POST /api/build/design. The error is the server's line for the user.
    pub fn design_act(&self, chat: &str, act: &DesignAct) -> Result<(), String> {
        let body = serde_json::to_value(act).map_err(|e| e.to_string())?;
        self.json_call("POST", "/api/build/design", &[("chat", chat)], &body, ACT_WAIT)
            .map(drop)
    }

    // GET /api/build/plan: the chat's plan with this slug, None when it is gone.
    pub fn build_plan(&self, chat: &str, slug: &str) -> NetResult<Option<BuildPlan>> {
        let url = self.url("/api/build/plan", &[("chat", chat), ("slug", slug)]);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    // GET /api/build/plan/file: a drawing of the plan, or a screen as it is today.
    pub fn plan_file(&self, chat: &str, slug: &str, name: &str) -> NetResult<Vec<u8>> {
        self.build_file(
            "/api/build/plan/file",
            &[("chat", chat), ("slug", slug), ("name", name)],
        )
    }

    // POST /api/build/plan. The error is the server's line for the user.
    pub fn plan_act(&self, chat: &str, slug: &str, act: &PlanAct) -> Result<(), String> {
        let body = serde_json::to_value(act).map_err(|e| e.to_string())?;
        let query = [("chat", chat), ("slug", slug)];
        self.json_call("POST", "/api/build/plan", &query, &body, ACT_WAIT)
            .map(drop)
    }

    // GET /api/board/sketch: a sketch the card links and its versions, None when the card has no such link or the design
    // is gone. The server reads the link itself, so a new one must have reached Mordin first.
    pub fn card_sketch(&self, card: &str, slug: &str, screen: &str) -> NetResult<Option<CardSketch>> {
        let url = self.url(
            "/api/board/sketch",
            &[("card", card), ("slug", slug), ("screen", screen)],
        );
        let sent = self.agent.get(&url).config().http_status_as_error(false).build();
        let r = read(sent.call())?;
        if r.status().as_u16() == 404 {
            return Ok(None);
        }
        Ok(Some(serde_json::from_str(&reply_text(r)?)?))
    }

    // POST /api/board/sketch: has a sketch of the card drawn or an older version made the newest, and answers with the
    // sketch. The error is the server's line for the user.
    pub fn sketch_act(&self, card: &str, act: &SketchAct) -> Result<CardSketch, String> {
        let mut body = serde_json::to_value(act).map_err(|e| e.to_string())?;
        body["card"] = card.into();
        let got = self.json_call("POST", "/api/board/sketch", &[], &body, ACT_WAIT)?;
        serde_json::from_value(got).map_err(|e| e.to_string())
    }

    // GET /api/board/sketch/file: the page of one version of a linked sketch.
    pub fn card_sketch_file(&self, card: &str, slug: &str, screen: &str, version: u32) -> NetResult<Vec<u8>> {
        let version = version.to_string();
        let query = [
            ("card", card),
            ("slug", slug),
            ("screen", screen),
            ("version", version.as_str()),
        ];
        self.build_file("/api/board/sketch/file", &query)
    }

    // GET /api/board/designs: the screens the card can link, newest first. A task that is not made yet has no card and
    // names its project.
    pub fn card_designs(&self, card: &str, project: &str) -> NetResult<Vec<LinkableSketch>> {
        let url = self.url("/api/board/designs", &[("card", card), ("project", project)]);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    // GET /api/board/designs/file: the newest version of a screen the card can link.
    pub fn card_design_file(&self, card: &str, project: &str, slug: &str, screen: &str) -> NetResult<Vec<u8>> {
        let query = [("card", card), ("project", project), ("slug", slug), ("screen", screen)];
        self.build_file("/api/board/designs/file", &query)
    }

    // GET /api/build/run: a build of the chat on the engine; an empty `run` is the one that goes on now, else the
    // newest. None without one.
    pub fn build_view(&self, chat: &str, run: &str) -> NetResult<Option<BuildView>> {
        let url = self.url("/api/build/run", &[("chat", chat), ("run", run)]);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    // GET /api/build/run/history: what the engine did, oldest first.
    pub fn build_history(&self, chat: &str, run: &str) -> NetResult<Vec<BuildDecision>> {
        let url = self.url("/api/build/run/history", &[("chat", chat), ("run", run)]);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    // GET /api/build/run/task: up to `limit` events of a task's agent before the event `before`, the newest when that is
    // empty. Without `attempt` it is the last one.
    pub fn build_transcript(
        &self,
        chat: &str,
        run: &str,
        (task, attempt): (u32, Option<u32>),
        before: &str,
        limit: usize,
    ) -> NetResult<BuildTranscript> {
        let (task, limit) = (task.to_string(), limit.to_string());
        let attempt = attempt.map(|n| n.to_string()).unwrap_or_default();
        let url = self.url(
            "/api/build/run/task",
            &[
                ("chat", chat),
                ("run", run),
                ("task", &task),
                ("try", &attempt),
                ("before", before),
                ("limit", &limit),
            ],
        );
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    // GET /api/build/run/file: a drawing or a real picture of one of its screens.
    pub fn run_file(&self, chat: &str, run: &str, name: &str) -> NetResult<Vec<u8>> {
        self.build_file("/api/build/run/file", &[("chat", chat), ("run", run), ("name", name)])
    }

    // POST /api/build/run. The error is the server's line for the user.
    pub fn build_act(&self, chat: &str, run: &str, act: &BuildAct) -> Result<(), String> {
        let body = serde_json::to_value(act).map_err(|e| e.to_string())?;
        let query = [("chat", chat), ("run", run)];
        self.json_call("POST", "/api/build/run", &query, &body, ACT_WAIT)
            .map(drop)
    }

    // GET /api/chat/spawned: the builds a chat started, oldest first.
    pub fn spawned_builds(&self, session: &str) -> NetResult<Vec<SpawnedBuild>> {
        let url = self.url("/api/chat/spawned", &[("session", session)]);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }
}

impl Api {
    // A JSON route: POST sends `body` (`{}` for null), a reply of 400 or more is an error with the server's text.
    pub(super) fn json_call(
        &self,
        method: &str,
        path: &str,
        query: &[(&str, &str)],
        body: &Value,
        wait: Duration,
    ) -> Result<Value, String> {
        let url = self.url(path, query);
        let sent = match method {
            "POST" => self
                .agent
                .post(&url)
                .config()
                .http_status_as_error(false)
                .timeout_global(Some(wait))
                .build()
                .header("content-type", "application/json")
                .send(if body.is_null() {
                    "{}".to_string()
                } else {
                    body.to_string()
                }),
            "DELETE" => self
                .agent
                .delete(&url)
                .config()
                .http_status_as_error(false)
                .timeout_global(Some(wait))
                .build()
                .call(),
            _ => self
                .agent
                .get(&url)
                .config()
                .http_status_as_error(false)
                .timeout_global(Some(wait))
                .build()
                .call(),
        };
        let r = if method == "GET" { read(sent) } else { wrote(sent) };
        let text = r.and_then(reply_text).map_err(|e| e.to_string())?;
        Ok(serde_json::from_str(&text).unwrap_or_default())
    }
}

type Sent = Result<ureq::http::Response<ureq::Body>, ureq::Error>;

// The answer to a read, or one line for the user when none came.
pub(super) fn read(sent: Sent) -> NetResult<ureq::http::Response<ureq::Body>> {
    sent.map_err(|e| no_reply(&e, NO_SERVER).into())
}

// The answer to a write, or one line for the user when none came.
pub(super) fn wrote(sent: Sent) -> NetResult<ureq::http::Response<ureq::Body>> {
    sent.map_err(|e| no_reply(&e, NOT_CONNECTED).into())
}

fn no_reply(e: &ureq::Error, gone: &str) -> String {
    log::warn!("no reply: {e}");
    match e {
        ureq::Error::Timeout(ureq::Timeout::Connect) => gone.to_owned(),
        // The server may have taken a write it did not answer.
        ureq::Error::Timeout(_) => NO_ANSWER.to_owned(),
        ureq::Error::StatusCode(n) => format!("Server returned HTTP {n}"),
        _ => gone.to_owned(),
    }
}

// The body of a reply, or the server's error text for a status of 400 or more.
pub(super) fn reply_text(mut r: ureq::http::Response<ureq::Body>) -> NetResult<String> {
    let status = r.status().as_u16();
    let text = r.body_mut().with_config().limit(64 << 20).read_to_string()?;
    if status >= 400 {
        return Err(error_text(status, &text).into());
    }
    Ok(text)
}

pub(super) fn error_text(status: u16, body: &str) -> String {
    let said = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v["error"].as_str().map(str::to_owned));
    match said {
        // The server's proxy adds the socket error, which says nothing to the user.
        Some(e) if e.starts_with("Assistant hub unreachable") => {
            log::warn!("{e}");
            NO_HUB.to_owned()
        }
        Some(e) => e,
        None => format!("Server returned HTTP {status}"),
    }
}

// Files and why each failed, as "a.txt, c.txt (too large); b.png (permission denied)".
pub fn by_reason(failed: &[(String, String)]) -> String {
    let mut reasons: Vec<(&str, Vec<&str>)> = Vec::new();
    for (name, why) in failed {
        match reasons.iter_mut().find(|(w, _)| w == why) {
            Some((_, names)) => names.push(name),
            None => reasons.push((why, vec![name])),
        }
    }
    let parts: Vec<String> = reasons
        .iter()
        .map(|(why, names)| format!("{} ({why})", names.join(", ")))
        .collect();
    parts.join("; ")
}

pub fn enc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_test_copy_replaces_the_local_server() {
        assert_eq!(
            local_from(Some("http://127.0.0.1:5000/".into())),
            "http://127.0.0.1:5000"
        );
        assert_eq!(local_from(Some(String::new())), SERVER);
        assert_eq!(local_from(None), SERVER);
    }

    #[test]
    fn a_refusal_reads_as_the_servers_text() {
        assert_eq!(
            error_text(500, r#"{"error":"a.ts already exists"}"#),
            "a.ts already exists"
        );
        assert_eq!(error_text(502, "<html>"), "Server returned HTTP 502");
        assert_eq!(
            error_text(
                502,
                r#"{"error":"Assistant hub unreachable: ECONNREFUSED: Unable to connect."}"#
            ),
            NO_HUB
        );
    }

    #[test]
    fn a_missing_server_reads_as_one_line() {
        assert_eq!(no_reply(&ureq::Error::ConnectionFailed, NO_SERVER), NO_SERVER);
        assert_eq!(
            no_reply(&ureq::Error::Timeout(ureq::Timeout::Connect), NOT_CONNECTED),
            NOT_CONNECTED
        );
        assert_eq!(
            no_reply(&ureq::Error::Timeout(ureq::Timeout::Global), NOT_CONNECTED),
            NO_ANSWER
        );
    }

    #[test]
    fn a_refused_answer_says_why() {
        let answer = ClientMessage::Answer {
            id: "q1".into(),
            answers: [("Which?".to_owned(), "This".to_owned())].into(),
        };
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let api = Api::new(&format!("http://{}", listener.local_addr().unwrap()));
        let server = std::thread::spawn(move || {
            use std::io::{Read, Write};
            let (mut s, _) = listener.accept().unwrap();
            let mut read = Vec::new();
            while !read.ends_with(b"}}") {
                let mut some = [0; 1024];
                let n = s.read(&mut some).unwrap();
                read.extend_from_slice(&some[..n]);
            }
            let body = r#"{"error":"No stream for this command"}"#;
            write!(s, "HTTP/1.1 409 X\r\ncontent-length: {}\r\n\r\n{body}", body.len()).unwrap();
        });
        assert_eq!(api.cmd("c", "a", &answer).unwrap_err(), "No stream for this command");
        server.join().unwrap();
        // The listener is gone, so nothing answers on that port now.
        assert_eq!(api.cmd("c", "a", &answer).unwrap_err(), NOT_CONNECTED);
    }

    #[test]
    fn url_skips_empty_and_encodes() {
        let api = Api::new("http://h:1/");
        assert_eq!(
            api.url("/api/cmd", &[("cid", "a b"), ("chat", "")]),
            "http://h:1/api/cmd?cid=a%20b"
        );
        assert_eq!(
            api.url("/x?y=1", &[("chat", "c/é")]),
            "http://h:1/x?y=1&chat=c%2F%C3%A9"
        );
    }
}
