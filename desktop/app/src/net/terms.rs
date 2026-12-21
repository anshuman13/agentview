// A chat's terminals: list, create and close through `/api/terms`, and the pty's WebSocket (`/ws?term=<id>`), which
// sends output as text frames and takes `{t:'i',d}` input, `{t:'r',c,r}` resize and `{t:'c'}` clear.
use std::io::ErrorKind;
use std::net::TcpStream;
use std::time::Duration;

use serde::Deserialize;
use serde_json::json;
use tungstenite::stream::MaybeTlsStream;
use tungstenite::{Message, WebSocket};

use super::{Api, NetResult};

// The close code the server sends when the terminal no longer exists.
const TERM_GONE: u16 = 4404;
// Reconnect delays, as web's termReconnect.ts.
const DELAYS_MS: [u64; 5] = [1000, 2000, 4000, 8000, 10000];

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct TermInfo {
    pub id: String,
    pub name: String,
}

impl Api {
    pub fn terms(&self, chat: &str) -> NetResult<Vec<TermInfo>> {
        let body = self
            .agent
            .get(&self.url("/api/terms", &[("chat", chat)]))
            .call()?
            .into_body()
            .read_to_string()?;
        Ok(serde_json::from_str(&body)?)
    }

    pub fn create_term(&self, chat: &str) -> NetResult<TermInfo> {
        let body = self
            .agent
            .post(&self.url("/api/terms", &[("chat", chat)]))
            .send_empty()?
            .into_body()
            .read_to_string()?;
        Ok(serde_json::from_str(&body)?)
    }

    pub fn close_term(&self, chat: &str, id: &str) -> NetResult<()> {
        self.agent
            .delete(&self.url("/api/terms", &[("chat", chat), ("id", id)]))
            .call()?;
        Ok(())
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

// One terminal's socket on its own thread, reconnecting with backoff. Dropping it ends the thread.
pub struct TermSocket {
    out: async_channel::Sender<String>,
}

impl TermSocket {
    pub fn start(url: String) -> (Self, async_channel::Receiver<TermEvent>) {
        let (out, frames) = async_channel::unbounded::<String>();
        let (events, rx) = async_channel::unbounded();
        std::thread::spawn(move || run(&url, &frames, &events));
        (Self { out }, rx)
    }

    pub fn send(&self, frame: String) {
        let _ = self.out.try_send(frame);
    }
}

impl Drop for TermSocket {
    fn drop(&mut self) {
        self.out.close();
    }
}

enum Ended {
    Gone,
    Lost,
    Closed,
}

fn run(url: &str, frames: &async_channel::Receiver<String>, events: &async_channel::Sender<TermEvent>) {
    let mut retry = false;
    let mut failures = 0;
    while !frames.is_closed() {
        let ended = match tungstenite::connect(url) {
            Ok((mut ws, _)) => {
                failures = 0;
                if let MaybeTlsStream::Plain(s) = ws.get_mut() {
                    let _ = s.set_read_timeout(Some(Duration::from_millis(30)));
                }
                if events.try_send(TermEvent::Open { retry }).is_err() {
                    return;
                }
                pump(&mut ws, frames, events)
            }
            Err(_) => Ended::Lost,
        };
        match ended {
            Ended::Closed => return,
            Ended::Gone => {
                let _ = events.try_send(TermEvent::Gone);
                return;
            }
            Ended::Lost => {
                retry = true;
                std::thread::sleep(Duration::from_millis(DELAYS_MS[failures.min(DELAYS_MS.len() - 1)]));
                failures += 1;
            }
        }
    }
}

fn pump(
    ws: &mut WebSocket<MaybeTlsStream<TcpStream>>,
    frames: &async_channel::Receiver<String>,
    events: &async_channel::Sender<TermEvent>,
) -> Ended {
    loop {
        loop {
            match frames.try_recv() {
                Ok(f) => {
                    if ws.send(Message::text(f)).is_err() {
                        return Ended::Lost;
                    }
                }
                Err(async_channel::TryRecvError::Empty) => break,
                Err(async_channel::TryRecvError::Closed) => {
                    let _ = ws.close(None);
                    return Ended::Closed;
                }
            }
        }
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
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
            Err(_) => return Ended::Lost,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{Api, TermEvent, TermSocket, clear_frame, input_frame, resize_frame};
    use tungstenite::protocol::CloseFrame;
    use tungstenite::{Message, accept};

    #[test]
    fn frames_and_url() {
        assert_eq!(input_frame("ls\r"), r#"{"t":"i","d":"ls\r"}"#);
        assert_eq!(resize_frame(80, 24), r#"{"t":"r","c":80,"r":24}"#);
        assert_eq!(clear_frame(), r#"{"t":"c"}"#);
        let api = Api::new("http://127.0.0.1:7777");
        assert_eq!(api.term_socket_url("3"), "ws://127.0.0.1:7777/ws?term=3");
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
}
