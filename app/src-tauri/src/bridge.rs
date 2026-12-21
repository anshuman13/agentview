// A local test bridge for agents: run JS in the window, type with native key events, snapshot the page.
// Listens on 127.0.0.1:7778 only.
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use std::time::Duration;

use objc2::rc::Retained;
use objc2_app_kit::{
    NSBitmapImageFileType, NSBitmapImageRep, NSEvent, NSEventModifierFlags, NSEventType, NSImage, NSWindow,
};
use objc2_foundation::{NSDictionary, NSError, NSPoint, NSString};
use objc2_web_kit::WKWebView;
use tauri::{Manager, State, WebviewWindow};

#[derive(Default)]
pub struct Pending(Mutex<HashMap<u64, Sender<String>>>);

#[tauri::command]
pub fn bridge_result(pending: State<Pending>, id: u64, value: String) {
    if let Some(tx) = pending.0.lock().ok().and_then(|mut m| m.remove(&id)) {
        let _ = tx.send(value);
    }
}

pub const PORT: u16 = 7778;

pub fn start(app: tauri::AppHandle) {
    let Ok(listener) = TcpListener::bind(("127.0.0.1", PORT)) else {
        eprintln!("test bridge: port {PORT} is taken");
        return;
    };
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let app = app.clone();
            std::thread::spawn(move || serve(stream, &app));
        }
    });
}

fn serve(mut stream: TcpStream, app: &tauri::AppHandle) {
    let mut reader = BufReader::new(stream.try_clone().expect("stream"));
    let mut line = String::new();
    if reader.read_line(&mut line).is_err() {
        return;
    }
    let path = line.split_whitespace().nth(1).unwrap_or("").to_string();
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
    let _ = reader.read_exact(&mut body);
    let body = String::from_utf8_lossy(&body).to_string();
    let (status, out) = match app.get_webview_window("main") {
        None => (500, "no window".to_string()),
        Some(w) => match path.as_str() {
            "/eval" => eval(app, &w, &body),
            "/keys" => keys(&w, &body),
            "/shot" => shot(&w, &body),
            _ => (404, "use /eval, /keys or /shot".to_string()),
        },
    };
    let _ = write!(
        stream,
        "HTTP/1.1 {status} X\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{out}",
        out.len()
    );
}

fn eval(app: &tauri::AppHandle, w: &WebviewWindow, js: &str) -> (u16, String) {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let id = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let (tx, rx) = channel();
    if let Ok(mut m) = app.state::<Pending>().0.lock() {
        m.insert(id, tx);
    }
    let script = format!(
        "(async()=>{{let r;try{{const v=await (async()=>{{{js}\n}})();r=JSON.stringify({{ok:true,value:v===undefined?null:v}})}}catch(e){{r=JSON.stringify({{ok:false,error:String(e&&e.stack||e)}})}}window.__TAURI_INTERNALS__.invoke('bridge_result',{{id:{id},value:r}})}})()"
    );
    if let Err(e) = w.eval(&script) {
        return (500, e.to_string());
    }
    match rx.recv_timeout(Duration::from_secs(20)) {
        Ok(v) => (200, v),
        Err(_) => {
            if let Ok(mut m) = app.state::<Pending>().0.lock() {
                m.remove(&id);
            }
            (504, "no answer in 20s".to_string())
        }
    }
}

// One key per line: a single character, a name (Enter, Backspace, Tab, Escape, Left, Right, Up, Down) or
// modifiers joined with + (shift+Enter, cmd+a). A line starting with "text " types the rest character by character.
fn keys(w: &WebviewWindow, body: &str) -> (u16, String) {
    let mut strokes = Vec::new();
    for line in body.lines() {
        if let Some(text) = line.strip_prefix("text ") {
            strokes.extend(
                text.chars()
                    .map(|c| (NSEventModifierFlags::empty(), c.to_string(), 0u16)),
            );
        } else if !line.is_empty() {
            match stroke(line) {
                Some(s) => strokes.push(s),
                None => return (400, format!("unknown key {line}")),
            }
        }
    }
    let (tx, rx) = channel();
    let win = w.clone();
    let sent = w.run_on_main_thread(move || {
        let Ok(ptr) = win.ns_window() else {
            let _ = tx.send(false);
            return;
        };
        let ns: &NSWindow = unsafe { &*(ptr as *const NSWindow) };
        ns.makeKeyAndOrderFront(None);
        let number = ns.windowNumber();
        for (flags, chars, code) in &strokes {
            let s = NSString::from_str(chars);
            for kind in [NSEventType::KeyDown, NSEventType::KeyUp] {
                let ev = NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(
                    kind, NSPoint::new(0.0, 0.0), *flags, 0.0, number, None, &s, &s, false, *code,
                );
                if let Some(ev) = ev {
                    ns.sendEvent(&ev);
                }
            }
        }
        let _ = tx.send(true);
    });
    if sent.is_err() {
        return (500, "main thread busy".to_string());
    }
    match rx.recv_timeout(Duration::from_secs(20)) {
        Ok(true) => (200, format!("sent {} keys", body.lines().count())),
        _ => (500, "could not send keys".to_string()),
    }
}

fn stroke(spec: &str) -> Option<(NSEventModifierFlags, String, u16)> {
    let mut flags = NSEventModifierFlags::empty();
    let parts: Vec<&str> = spec.split('+').collect();
    let (key, mods) = parts.split_last()?;
    for m in mods {
        flags |= match m.to_ascii_lowercase().as_str() {
            "shift" => NSEventModifierFlags::Shift,
            "cmd" => NSEventModifierFlags::Command,
            "alt" | "option" => NSEventModifierFlags::Option,
            "ctrl" => NSEventModifierFlags::Control,
            _ => return None,
        };
    }
    let (chars, code): (String, u16) = match *key {
        "Enter" => ("\r".into(), 36),
        "Backspace" => ("\u{7f}".into(), 51),
        "Tab" => ("\t".into(), 48),
        "Escape" => ("\u{1b}".into(), 53),
        "Left" => ("\u{f702}".into(), 123),
        "Right" => ("\u{f703}".into(), 124),
        "Down" => ("\u{f701}".into(), 125),
        "Up" => ("\u{f700}".into(), 126),
        k if k.chars().count() == 1 => (k.into(), 0),
        _ => return None,
    };
    Some((flags, chars, code))
}

fn shot(w: &WebviewWindow, path: &str) -> (u16, String) {
    let path = path.trim().to_string();
    if !path.starts_with('/') {
        return (400, "body must be an absolute .png path".to_string());
    }
    let (tx, rx) = channel::<Result<(), String>>();
    let res = w.with_webview(move |wv| {
        let web: &WKWebView = unsafe { &*(wv.inner() as *const WKWebView) };
        let tx = tx.clone();
        let path = path.clone();
        let done = block2::RcBlock::new(move |img: *mut NSImage, err: *mut NSError| {
            let r = if img.is_null() {
                Err(if err.is_null() {
                    "no image".to_string()
                } else {
                    unsafe { (*err).localizedDescription() }.to_string()
                })
            } else {
                png(unsafe { &*img }).and_then(|bytes| std::fs::write(&path, bytes).map_err(|e| e.to_string()))
            };
            let _ = tx.send(r);
        });
        unsafe { web.takeSnapshotWithConfiguration_completionHandler(None, &done) };
    });
    if let Err(e) = res {
        return (500, e.to_string());
    }
    match rx.recv_timeout(Duration::from_secs(20)) {
        Ok(Ok(())) => (200, "saved".to_string()),
        Ok(Err(e)) => (500, e),
        Err(_) => (504, "no snapshot in 20s".to_string()),
    }
}

fn png(img: &NSImage) -> Result<Vec<u8>, String> {
    let tiff = img.TIFFRepresentation().ok_or("no TIFF")?;
    let rep: Retained<NSBitmapImageRep> = NSBitmapImageRep::imageRepWithData(&tiff).ok_or("no bitmap")?;
    let data = unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }
        .ok_or("no PNG")?;
    Ok(data.to_vec())
}
