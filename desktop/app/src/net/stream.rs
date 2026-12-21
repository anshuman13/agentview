use super::api::{Api, NetResult};
use super::sse::{SseItem, SseParser, backoff_ms};
use crate::protocol::{ServerMessage, parse_message};
use std::io::{BufRead, BufReader};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

// The server pings every 20 s, so a read that waits longer means a dead link.
const READ_TIMEOUT: Duration = Duration::from_secs(45);

#[derive(Debug)]
pub enum StreamEvent {
    Link(bool),
    Message(Box<ServerMessage>),
}

// GET /api/events on its own thread, with Android's 1, 2, 4, 8, 15 s backoff after a drop and a resume from the
// last event id. Stops when stopped or when the receiver is dropped.
pub struct EventStream {
    stop: Arc<AtomicBool>,
    chat: Arc<Mutex<String>>,
    pub cid: String,
}

impl EventStream {
    pub fn start(api: &Api, chat: &str) -> (Self, async_channel::Receiver<StreamEvent>) {
        let (tx, rx) = async_channel::unbounded();
        let stream = Self {
            stop: Arc::default(),
            chat: Arc::new(Mutex::new(chat.to_owned())),
            cid: uuid::Uuid::new_v4().to_string(),
        };
        let run = Run {
            base: api.base().to_owned(),
            cid: stream.cid.clone(),
            chat: stream.chat.clone(),
            stop: stream.stop.clone(),
            tx,
        };
        std::thread::Builder::new()
            .name("events".into())
            .spawn(move || run.run())
            .expect("event stream thread");
        (stream, rx)
    }

    // The chat a reconnect asks for; switching chats on a live stream goes through the `view` command.
    pub fn set_chat(&self, chat: &str) {
        *self.chat.lock().unwrap_or_else(|e| e.into_inner()) = chat.to_owned();
    }

    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

impl Drop for EventStream {
    fn drop(&mut self) {
        self.stop();
    }
}

struct Run {
    base: String,
    cid: String,
    chat: Arc<Mutex<String>>,
    stop: Arc<AtomicBool>,
    tx: async_channel::Sender<StreamEvent>,
}

impl Run {
    fn live(&self) -> bool {
        !self.stop.load(Ordering::Relaxed) && !self.tx.is_closed()
    }

    fn run(self) {
        let agent = ureq::Agent::config_builder()
            .timeout_connect(Some(Duration::from_secs(5)))
            .timeout_per_read(Some(READ_TIMEOUT))
            .build()
            .new_agent();
        let api = Api::new(&self.base);
        let mut last = String::new();
        let mut attempt = 0;
        while self.live() {
            if let Err(e) = self.connect(&agent, &api, &mut last, &mut attempt) {
                log::info!("event stream dropped: {e}");
            }
            let _ = self.tx.try_send(StreamEvent::Link(false));
            if !self.live() {
                break;
            }
            std::thread::sleep(Duration::from_millis(backoff_ms(attempt, random())));
            attempt += 1;
        }
    }

    fn connect(&self, agent: &ureq::Agent, api: &Api, last: &mut String, attempt: &mut usize) -> NetResult<()> {
        let chat = self.chat.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let url = api.url("/api/events", &[("cid", &self.cid), ("chat", &chat)]);
        let mut req = agent.get(&url).header("accept", "text/event-stream");
        if !last.is_empty() {
            req = req.header("last-event-id", last.as_str());
        }
        let body = req.call()?.into_body();
        *attempt = 0;
        let _ = self.tx.try_send(StreamEvent::Link(true));
        let mut reader = BufReader::new(body.into_reader());
        let mut parser = SseParser::default();
        let mut items = Vec::new();
        let mut line = String::new();
        while self.live() {
            line.clear();
            if reader.read_line(&mut line)? == 0 {
                return Ok(());
            }
            parser.line(line.trim_end_matches(['\n', '\r']), &mut items);
            for item in items.drain(..) {
                match item {
                    SseItem::Data(d) => {
                        if let Some(m) = parse_message(&d) {
                            self.tx.try_send(StreamEvent::Message(Box::new(m)))?;
                        }
                    }
                    SseItem::Id(id) => *last = id,
                }
            }
        }
        Ok(())
    }
}

fn random() -> f64 {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.subsec_nanos())
        .unwrap_or(0);
    f64::from(nanos % 1_000_000) / 1_000_000.0
}
