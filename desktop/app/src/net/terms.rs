// A chat's terminals: list, create and close through `/api/terms`, and the pty's WebSocket (`/ws?term=<id>`), which
// sends output as text frames and takes `{t:'i',d}` input, `{t:'r',c,r}` resize and `{t:'c'}` clear.
use std::collections::VecDeque;
use std::io::{Read, Write};
use std::net::{Shutdown, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use serde::Deserialize;
use serde_json::json;
use tungstenite::protocol::Role;
use tungstenite::{Message, WebSocket};

use super::api::{reply_text, wrote};
use super::{Api, NetResult};

// The close code the server sends when the terminal no longer exists.
const TERM_GONE: u16 = 4404;
// Reconnect delays.
const DELAYS_MS: [u64; 5] = [1000, 2000, 4000, 8000, 10000];

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct TermInfo {
    pub id: String,
    pub name: String,
}

impl Api {
    pub fn terms(&self, chat: &str) -> NetResult<Vec<TermInfo>> {
        Ok(serde_json::from_str(
            &self.get_text(&self.url("/api/terms", &[("chat", chat)]))?,
        )?)
    }

    pub fn create_term(&self, chat: &str) -> NetResult<TermInfo> {
        let sent = self
            .agent
            .post(&self.url("/api/terms", &[("chat", chat)]))
            .config()
            .http_status_as_error(false)
            .build()
            .send_empty();
        Ok(serde_json::from_str(&reply_text(wrote(sent)?)?)?)
    }

    pub fn close_term(&self, chat: &str, id: &str) -> NetResult<()> {
        let sent = self
            .agent
            .delete(&self.url("/api/terms", &[("chat", chat), ("id", id)]))
            .config()
            .http_status_as_error(false)
            .build()
            .call();
        reply_text(wrote(sent)?).map(drop)
    }

    pub fn term_socket_url(&self, id: &str) -> String {
        let base = self.url("/ws", &[("term", id)]);
        base.replacen("http", "ws", 1)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum TermEvent {
    // Connected; `retry` is set after a reconnect, when the screen should start over from the server's snapshot.
    Open { retry: bool },
    Output(String),
    // The terminal is gone (its shell exited or the server restarted without it).
    Gone,
}

pub fn input_frame(d: &str) -> String {
    json!({ "t": "i", "d": d }).to_string()
}

pub fn resize_frame(cols: usize, rows: usize) -> String {
    json!({ "t": "r", "c": cols, "r": rows }).to_string()
}

pub fn clear_frame() -> String {
    json!({ "t": "c" }).to_string()
}

// The one TCP connection the thread that reads and the thread that writes share. Each write goes out whole under the
// lock, so a reply to a ping never lands inside a typed frame.
#[derive(Clone)]
struct Wire {
    tcp: Arc<TcpStream>,
    lock: Arc<Mutex<()>>,
}

impl Read for Wire {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        (&*self.tcp).read(buf)
    }
}

impl Write for Wire {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let _one = self.lock.lock().unwrap_or_else(PoisonError::into_inner);
        (&*self.tcp).write_all(buf)?;
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

enum Out {
    Frame(String),
    // A new connection to write to.
    Up(Wire),
    Down,
    Close,
}

// One terminal's socket: a thread blocked on reading it, reconnecting with backoff, and one blocked on the frames to
// send, so a quiet terminal wakes neither. Dropping it ends both.
pub struct TermSocket {
    out: Sender<Out>,
    closed: Arc<AtomicBool>,
}

impl TermSocket {
    pub fn start(url: String) -> (Self, async_channel::Receiver<TermEvent>) {
        let (out, frames) = channel();
        let (events, rx) = async_channel::unbounded();
        let closed = Arc::new(AtomicBool::new(false));
        let (up, ended) = (out.clone(), closed.clone());
        std::thread::spawn(move || write(&frames));
        std::thread::spawn(move || {
            run(&url, &up, &ended, &events);
            let _ = up.send(Out::Close);
        });
        (Self { out, closed }, rx)
    }

    pub fn send(&self, frame: String) {
        let _ = self.out.send(Out::Frame(frame));
    }
}

impl Drop for TermSocket {
    fn drop(&mut self) {
        self.closed.store(true, Ordering::Relaxed);
        let _ = self.out.send(Out::Close);
    }
}

// Sends the frames; those that come while there is no connection wait for the next one.
fn write(frames: &Receiver<Out>) {
    let mut held = VecDeque::new();
    let mut to: Option<(WebSocket<Wire>, Wire)> = None;
    while let Ok(out) = frames.recv() {
        match out {
            Out::Frame(f) => held.push_back(f),
            Out::Up(wire) => to = Some((WebSocket::from_raw_socket(wire.clone(), Role::Client, None), wire)),
            Out::Down => to = None,
            Out::Close => {
                if let Some((mut ws, wire)) = to {
                    let _ = ws.close(None);
                    let _ = wire.tcp.shutdown(Shutdown::Both);
                }
                return;
            }
        }
        while let Some((ws, _)) = &mut to
            && let Some(f) = held.pop_front()
        {
            if ws.send(Message::text(f)).is_err() {
                to = None;
            }
        }
    }
}

enum Ended {
    Gone,
    Lost,
    Closed,
}

fn connect(url: &str) -> Option<(WebSocket<Wire>, Wire)> {
    let at = url::Url::parse(url).ok()?;
    let tcp = TcpStream::connect((at.host_str()?, at.port_or_known_default()?)).ok()?;
    tcp.set_nodelay(true).ok()?;
    let wire = Wire {
        tcp: Arc::new(tcp),
        lock: Arc::default(),
    };
    let (ws, _) = tungstenite::client(url, wire.clone()).ok()?;
    Some((ws, wire))
}

fn run(url: &str, out: &Sender<Out>, closed: &AtomicBool, events: &async_channel::Sender<TermEvent>) {
    let mut retry = false;
    let mut failures = 0;
    while !closed.load(Ordering::Relaxed) {
        let ended = match connect(url) {
            Some((mut ws, wire)) => {
                failures = 0;
                if events.try_send(TermEvent::Open { retry }).is_err() || out.send(Out::Up(wire)).is_err() {
                    return;
                }
                let ended = pump(&mut ws, events);
                let _ = out.send(Out::Down);
                ended
            }
            None => Ended::Lost,
        };
        match ended {
            Ended::Closed => return,
            Ended::Gone => {
                let _ = events.try_send(TermEvent::Gone);
                return;
            }
            Ended::Lost if closed.load(Ordering::Relaxed) => return,
            Ended::Lost => {
                retry = true;
                std::thread::sleep(Duration::from_millis(DELAYS_MS[failures.min(DELAYS_MS.len() - 1)]));
                failures += 1;
            }
        }
    }
}

fn pump(ws: &mut WebSocket<Wire>, events: &async_channel::Sender<TermEvent>) -> Ended {
    loop {
        match ws.read() {
            Ok(Message::Text(t)) => {
                if events.try_send(TermEvent::Output(t.to_string())).is_err() {
                    return Ended::Closed;
                }
            }
            Ok(Message::Close(frame)) => {
                return if frame.is_some_and(|f| u16::from(f.code) == TERM_GONE) {
                    Ended::Gone
                } else {
                    Ended::Lost
                };
            }
            Ok(_) => {}
            Err(_) => return Ended::Lost,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{Api, TermEvent, TermSocket, clear_frame, input_frame, resize_frame};
    use std::io::{Read, Write};
    use tungstenite::protocol::CloseFrame;
    use tungstenite::{Message, accept};

    #[test]
    fn frames_are_what_the_server_reads() {
        assert_eq!(input_frame("ls\r"), r#"{"t":"i","d":"ls\r"}"#);
        assert_eq!(resize_frame(80, 24), r#"{"t":"r","c":80,"r":24}"#);
        assert_eq!(clear_frame(), r#"{"t":"c"}"#);
    }

    #[test]
    fn a_refusal_gives_the_servers_reason() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let api = Api::new(&format!("http://{}", listener.local_addr().unwrap()));
        let server = std::thread::spawn(move || {
            for _ in 0..5 {
                let (mut s, _) = listener.accept().unwrap();
                let _ = s.read(&mut [0; 4096]).unwrap();
                let body = r#"{"error":"no shell at /bin/zsh"}"#;
                let len = body.len();
                write!(
                    s,
                    "HTTP/1.1 500 X\r\nconnection: close\r\ncontent-length: {len}\r\n\r\n{body}"
                )
                .unwrap();
                // A close with part of the request unread resets the connection, and the reply is lost.
                s.shutdown(std::net::Shutdown::Write).unwrap();
                let _ = std::io::copy(&mut s, &mut std::io::sink());
            }
        });
        let said = [
            api.terms("a").unwrap_err(),
            api.create_term("a").unwrap_err(),
            api.close_term("a", "1").unwrap_err(),
            api.image_bytes("a", "a.png").unwrap_err(),
            api.format("a", "a.ts", "").unwrap_err(),
        ];
        assert!(said.iter().all(|e| e.to_string() == "no shell at /bin/zsh"), "{said:?}");
        server.join().unwrap();
    }

    // Output arrives as events, input goes out as frames, and the 4404 close ends the socket as Gone.
    #[test]
    fn socket_round_trip() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let mut ws = accept(listener.accept().unwrap().0).unwrap();
            ws.send(Message::text("$ ")).unwrap();
            let got = ws.read().unwrap().into_text().unwrap().to_string();
            ws.close(Some(CloseFrame {
                code: 4404.into(),
                reason: "".into(),
            }))
            .unwrap();
            while ws.read().is_ok() {}
            got
        });
        let (socket, events) = TermSocket::start(format!("ws://127.0.0.1:{port}/ws?term=1"));
        let next = || events.recv_blocking().unwrap();
        assert_eq!(next(), TermEvent::Open { retry: false });
        assert_eq!(next(), TermEvent::Output("$ ".to_owned()));
        socket.send(input_frame("ls\r"));
        assert_eq!(next(), TermEvent::Gone);
        assert_eq!(server.join().unwrap(), input_frame("ls\r"));
    }

    // A key typed while the connection is down goes out on the next one, and dropping the socket ends a quiet one.
    #[test]
    fn keeps_keys_over_a_reconnect_and_closes_when_dropped() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            drop(accept(listener.accept().unwrap().0).unwrap());
            let mut ws = accept(listener.accept().unwrap().0).unwrap();
            let got = ws.read().unwrap().into_text().unwrap().to_string();
            while ws.read().is_ok() {}
            got
        });
        let (socket, events) = TermSocket::start(format!("ws://127.0.0.1:{port}/ws?term=1"));
        assert_eq!(events.recv_blocking().unwrap(), TermEvent::Open { retry: false });
        std::thread::sleep(std::time::Duration::from_millis(200));
        socket.send(input_frame("ls\r"));
        assert_eq!(events.recv_blocking().unwrap(), TermEvent::Open { retry: true });
        std::thread::sleep(std::time::Duration::from_millis(200));
        drop(socket);
        assert_eq!(server.join().unwrap(), input_frame("ls\r"));
        assert!(events.recv_blocking().is_err());
    }
}
