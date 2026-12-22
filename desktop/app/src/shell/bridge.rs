// A local test bridge for agents on 127.0.0.1:7778 (localhost only, no token): `state` describes the window,
// `keys` types with GPUI key events, `click`, `hover`, `scroll` and `drag` act at a point, `window` minimises, hides or
// shows it, `shot` saves the window as a PNG, `frames` counts the draws since the last call and what asked for them.
// In a test copy only, `clipboard` fills its clipboard and `pick` answers its next file panel (`shell::system`).
// `open` goes to a page or chat, `click` and `hover` also take a label that shows (`shell::words`), `theme` sets light or
// dark without saving it, `settle` answers once the window is at rest (`shell::settle`) and `sheet` puts pictures on one.
// Labels, `settle` and `sheet` work in a test copy only. `scripts/desktop.ts` calls it. Requests are answered on the foreground thread by the shell.

use super::system;
use super::words::sheet::{self, Sheet};
use gpui_kit::{ClipboardItem, Keystroke, Modifiers};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::mpsc::{Sender, channel};
use std::time::Duration;

pub const PORT: u16 = 7778;

// AGENTVIEW_BRIDGE_PORT lets a second test copy run beside the first.
pub fn port() -> u16 {
    std::env::var("AGENTVIEW_BRIDGE_PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(PORT)
}

pub enum Route {
    State,
    Keys(Vec<Keystroke>),
    Open(String),
    Click(Click),
    Label(Label),
    Theme(&'static str),
    Settle,
    Sheet(Sheet),
    Hover(f32, f32),
    Scroll(f32, f32, f32),
    Drag([f32; 4]),
    Window(WindowTo),
    Shot(String),
    Frames,
    Clipboard(ClipboardItem),
    Pick(Vec<PathBuf>),
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum WindowTo {
    Minimise,
    Hide,
    Show,
    Size(f32, f32),
}

fn window_to(body: &str) -> Option<WindowTo> {
    match body.trim() {
        "minimise" => Some(WindowTo::Minimise),
        "hide" => Some(WindowTo::Hide),
        "show" => Some(WindowTo::Show),
        size => numbers(size.strip_prefix("size ")?).map(|[w, h]| WindowTo::Size(w, h)),
    }
}

// A click at x, y in window points (a 2x shot's pixels halved), "right" for the secondary button, "double" for two.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Click {
    pub x: f32,
    pub y: f32,
    pub right: bool,
    pub count: usize,
}

// A click, or with `hover` only the mouse, on what shows this text, tooltip or icon.
#[derive(Debug, Clone, PartialEq)]
pub struct Label {
    pub text: String,
    pub hover: bool,
    pub right: bool,
    pub count: usize,
}

// Text in double quotes, then [right] [double] as for a point; without quotes the whole body is the text.
fn label(body: &str, hover: bool) -> Option<Label> {
    let body = body.trim();
    let (text, flags) = body
        .strip_prefix('"')
        .and_then(|b| b.rsplit_once('"'))
        .unwrap_or((body, ""));
    let flags: Vec<&str> = flags.split_whitespace().collect();
    (!text.trim().is_empty()).then(|| Label {
        text: text.to_owned(),
        hover,
        right: flags.contains(&"right"),
        count: if flags.contains(&"double") { 2 } else { 1 },
    })
}

pub fn click(body: &str) -> Result<Click, String> {
    let mut words = body.split_whitespace();
    let mut num = || words.next().and_then(|w| w.parse::<f32>().ok());
    let (Some(x), Some(y)) = (num(), num()) else {
        return Err("body: x y [right] [double]".to_string());
    };
    let rest: Vec<&str> = body.split_whitespace().skip(2).collect();
    Ok(Click {
        x,
        y,
        right: rest.contains(&"right"),
        count: if rest.contains(&"double") { 2 } else { 1 },
    })
}

// Exactly `N` finite numbers: `hover x y`, and `scroll x y dy`, where a positive dy shows what is further down.
pub fn numbers<const N: usize>(body: &str) -> Option<[f32; N]> {
    let all: Option<Vec<f32>> = body
        .split_whitespace()
        .map(|w| w.parse().ok().filter(|n: &f32| n.is_finite()))
        .collect();
    all?.try_into().ok()
}

pub struct Request {
    pub route: Route,
    pub reply: Sender<(u16, String)>,
}

pub fn start() -> async_channel::Receiver<Request> {
    let (tx, rx) = async_channel::unbounded();
    let port = port();
    match TcpListener::bind(("127.0.0.1", port)) {
        Ok(listener) => {
            std::thread::Builder::new()
                .name("bridge".into())
                .spawn(move || {
                    for stream in listener.incoming().flatten() {
                        let tx = tx.clone();
                        std::thread::spawn(move || serve(stream, &tx));
                    }
                })
                .expect("bridge thread");
        }
        Err(e) => log::warn!("test bridge: port {port}: {e}"),
    }
    rx
}

fn serve(mut stream: TcpStream, tx: &async_channel::Sender<Request>) {
    let (status, out) = match read(&stream) {
        Some((path, body)) => answer(&path, &body, tx),
        None => (400, "bad request".to_string()),
    };
    let _ = write!(
        stream,
        "HTTP/1.1 {status} X\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{out}",
        out.len()
    );
}

fn read(stream: &TcpStream) -> Option<(String, String)> {
    let mut reader = BufReader::new(stream.try_clone().ok()?);
    let mut line = String::new();
    reader.read_line(&mut line).ok()?;
    let path = line.split_whitespace().nth(1)?.to_string();
    let mut len = 0usize;
    loop {
        let mut h = String::new();
        if reader.read_line(&mut h).is_err() || h.trim().is_empty() {
            break;
        }
        let (k, v) = h.split_once(':').unwrap_or(("", ""));
        if k.trim().eq_ignore_ascii_case("content-length") {
            len = v.trim().parse().unwrap_or(0);
        }
    }
    let mut body = vec![0u8; len];
    reader.read_exact(&mut body).ok()?;
    Some((path, String::from_utf8_lossy(&body).into_owned()))
}

fn answer(path: &str, body: &str, tx: &async_channel::Sender<Request>) -> (u16, String) {
    let route = match path {
        "/state" => Route::State,
        "/frames" => Route::Frames,
        "/keys" => match keystrokes(body) {
            Ok(keys) => Route::Keys(keys),
            Err(e) => return (400, e),
        },
        "/open" => Route::Open(body.trim().to_owned()),
        "/theme" => match body.trim() {
            "light" => Route::Theme("light"),
            "dark" => Route::Theme("dark"),
            _ => return (400, "body: light or dark".to_string()),
        },
        "/settle" => Route::Settle,
        "/sheet" => match sheet::parse(body) {
            Some(s) => Route::Sheet(s),
            None => {
                return (
                    400,
                    "body: an absolute path, columns and width, then label<tab>path lines".to_string(),
                );
            }
        },
        "/click" => match (click(body), label(body, false)) {
            (Ok(c), _) => Route::Click(c),
            (_, Some(l)) => Route::Label(l),
            (Err(e), None) => return (400, e),
        },
        "/hover" => match (numbers(body), label(body, true)) {
            (Some([x, y]), _) => Route::Hover(x, y),
            (None, Some(l)) => Route::Label(l),
            (None, None) => return (400, "body: x y, or a label".to_string()),
        },
        "/scroll" => match numbers(body) {
            Some([x, y, dy]) => Route::Scroll(x, y, dy),
            None => return (400, "body: x y dy".to_string()),
        },
        "/drag" => match numbers(body) {
            Some(points) => Route::Drag(points),
            None => return (400, "body: x1 y1 x2 y2".to_string()),
        },
        "/window" => match window_to(body) {
            Some(to) => Route::Window(to),
            None => return (400, "body: minimise, hide or show".to_string()),
        },
        "/shot" => {
            let path = body.trim();
            if !path.starts_with('/') {
                return (400, "body must be an absolute .png path".to_string());
            }
            Route::Shot(path.to_string())
        }
        "/clipboard" => match system::clip(body) {
            Ok(item) => Route::Clipboard(item),
            Err(e) => return (400, e),
        },
        "/pick" => match system::picks(body) {
            Ok(paths) => Route::Pick(paths),
            Err(e) => return (400, e),
        },
        _ => {
            return (
                404,
                "use /state, /open, /keys, /click, /hover, /scroll, /drag, /theme, /settle, /window, /shot, /sheet, /frames, /clipboard or /pick"
                    .to_string(),
            );
        }
    };
    let (reply, rx) = channel();
    if tx.send_blocking(Request { route, reply }).is_err() {
        return (500, "window closed".to_string());
    }
    rx.recv_timeout(Duration::from_secs(20))
        .unwrap_or((504, "no answer in 20s".to_string()))
}

// One key per line: a single character, a name (Enter, Backspace, Tab, Escape,
// Space, Delete, Left, Right, Up, Down, PageUp, PageDown, Home, End, F1 to F12) or modifiers joined with + (shift+Enter, cmd+a). "text <s>" types s.
pub fn keystrokes(body: &str) -> Result<Vec<Keystroke>, String> {
    let mut out = Vec::new();
    for line in body.lines() {
        if let Some(text) = line.strip_prefix("text ") {
            out.extend(text.chars().map(|c| key(Modifiers::default(), c.to_string())));
        } else if !line.is_empty() {
            out.push(stroke(line).ok_or_else(|| format!("unknown key {line}"))?);
        }
    }
    Ok(out)
}

fn key(modifiers: Modifiers, ch: String) -> Keystroke {
    let plain = !(modifiers.platform || modifiers.control);
    Keystroke {
        modifiers,
        key: ch.to_lowercase(),
        key_char: plain.then_some(ch),
    }
}

fn stroke(spec: &str) -> Option<Keystroke> {
    let mut mods = Modifiers::default();
    let parts: Vec<&str> = spec.split('+').collect();
    let (name, held) = parts.split_last()?;
    for m in held {
        match m.to_ascii_lowercase().as_str() {
            "shift" => mods.shift = true,
            "cmd" => mods.platform = true,
            "alt" | "option" => mods.alt = true,
            "ctrl" => mods.control = true,
            _ => return None,
        }
    }
    let named = match *name {
        "Enter" => "enter",
        "Backspace" => "backspace",
        "Tab" => "tab",
        "Escape" => "escape",
        "Space" => "space",
        "Left" => "left",
        "Right" => "right",
        "Up" => "up",
        "Down" => "down",
        "PageUp" => "pageup",
        "PageDown" => "pagedown",
        "Home" => "home",
        "End" => "end",
        "Delete" => "delete",
        "F1" => "f1",
        "F2" => "f2",
        "F3" => "f3",
        "F4" => "f4",
        "F5" => "f5",
        "F6" => "f6",
        "F7" => "f7",
        "F8" => "f8",
        "F9" => "f9",
        "F10" => "f10",
        "F11" => "f11",
        "F12" => "f12",
        k if k.chars().count() == 1 => return Some(key(mods, k.to_string())),
        _ => return None,
    };
    Some(Keystroke {
        modifiers: mods,
        key: named.to_string(),
        key_char: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn click_parses_point_and_flags() {
        assert_eq!(
            click("10 20.5").unwrap(),
            Click {
                x: 10.,
                y: 20.5,
                right: false,
                count: 1
            }
        );
        assert_eq!(
            click("1 2 right double").unwrap(),
            Click {
                x: 1.,
                y: 2.,
                right: true,
                count: 2
            }
        );
        assert!(click("10").is_err());
    }

    #[test]
    fn a_label_is_quoted_when_flags_follow() {
        let of = |body: &str| label(body, false).map(|l| (l.text, l.right, l.count));
        assert_eq!(of("Stop helper"), Some(("Stop helper".into(), false, 1)));
        assert_eq!(of("\"Fix the bug\" right"), Some(("Fix the bug".into(), true, 1)));
        assert_eq!(of("\"a.rs\" double"), Some(("a.rs".into(), false, 2)));
        assert_eq!(of("\"\""), None);
        assert_eq!(of(" "), None);
    }

    #[test]
    fn keys_parse_one_per_line() {
        let keys = keystrokes("text hi\nshift+Enter\ncmd+a\n").unwrap();
        let shown: Vec<(&str, bool, bool)> = keys
            .iter()
            .map(|k| (k.key.as_str(), k.modifiers.shift, k.modifiers.platform))
            .collect();
        assert_eq!(
            shown,
            [
                ("h", false, false),
                ("i", false, false),
                ("enter", true, false),
                ("a", false, true)
            ]
        );
        assert_eq!(keys[0].key_char.as_deref(), Some("h"));
        assert_eq!(keys[3].key_char, None);
        assert!(keystrokes("hyper+x").is_err());
        assert!(keystrokes("Hyper").is_err());
        assert_eq!(keystrokes("PageDown").unwrap()[0].key, "pagedown");
        let named = keystrokes("F1\nshift+F7\nF12\nalt+Delete").unwrap();
        let names: Vec<&str> = named.iter().map(|k| k.key.as_str()).collect();
        assert_eq!(names, ["f1", "f7", "f12", "delete"]);
        assert!(named[1].modifiers.shift && named[3].modifiers.alt);
        assert!(keystrokes("F13").is_err());
    }

    #[test]
    fn hover_and_scroll_take_exact_numbers() {
        assert_eq!(numbers("10 20.5"), Some([10., 20.5]));
        assert_eq!(numbers("10 20 -300"), Some([10., 20., -300.]));
        assert_eq!(numbers::<2>("10"), None);
        assert_eq!(numbers::<2>("10 20 30"), None);
        assert_eq!(numbers::<3>("10 20 down"), None);
        assert_eq!(numbers::<2>("10 NaN"), None);
        assert_eq!(numbers("1 2 3 4"), Some([1., 2., 3., 4.]));
        assert_eq!(numbers::<4>("1 2 3"), None);
    }

    #[test]
    fn window_takes_three_words() {
        assert_eq!(window_to("minimise\n"), Some(WindowTo::Minimise));
        assert_eq!(window_to("hide"), Some(WindowTo::Hide));
        assert_eq!(window_to("show"), Some(WindowTo::Show));
        assert_eq!(window_to("size 800 600"), Some(WindowTo::Size(800., 600.)));
        assert_eq!(window_to("size 800"), None);
        assert_eq!(window_to("close"), None);
    }
}
