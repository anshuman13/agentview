mod assistant;
mod frame;

use assistant::Store;
use serde_json::{Map, Value};
use std::net::Ipv4Addr;
use tauri::{Manager, State};
#[cfg(desktop)]
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

// System-wide key that raises the window with the composer focused. Not Ctrl+Option+Space (macOS Input Sources).
#[cfg(desktop)]
const QUICK_ENTRY_KEY: &str = "Super+Shift+Space";

// The WebView gets a JavaScript bridge (clipboard, files, intents), so it may only show AgentView itself.
fn trusted(url: &tauri::Url) -> bool {
    match url.host_str() {
        Some(h) => {
            h == "tauri.localhost"
                || h == "localhost"
                || h == "127.0.0.1"
                || h.ends_with(".netbird.cloud")
                || h.parse::<Ipv4Addr>()
                    .is_ok_and(|ip| ip.octets()[0] == 100 && (64..128).contains(&ip.octets()[1]))
        }
        None => matches!(url.scheme(), "tauri" | "about"),
    }
}

// Opens a link in the app macOS registers for its scheme (browser, mail, VS Code).
#[cfg(desktop)]
fn open_external(url: &tauri::Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto" | "vscode") {
        let _ = std::process::Command::new("open").arg(url.as_str()).spawn();
    }
}

fn navigate(_webview: &tauri::Webview, url: &tauri::Url) -> bool {
    if trusted(url) {
        return true;
    }
    #[cfg(desktop)]
    if url.scheme() != "http" && url.scheme() != "https" {
        open_external(url);
    }
    false
}

// The chat a link from the menu bar app asks for (`app/menubar/Open.swift`): `http://localhost:7777/?chat=<id>` from a
// notification. Only AgentView's own hosts, and only an id made of letters, digits, `-` and `_`, since it goes to the page.
fn chat_target(url: &tauri::Url) -> Option<String> {
    if !matches!(url.scheme(), "http" | "https") || !trusted(url) {
        return None;
    }
    let (_, id) = url.query_pairs().find(|(k, _)| k == "chat")?;
    let ok = !id.is_empty() && id.len() <= 100 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    ok.then(|| id.into_owned())
}

/// A chat a link asked for that the page has not taken yet (it may still be loading on a cold start).
#[derive(Default)]
struct OpenedChat(std::sync::Mutex<Option<String>>);

/// The chat the menu bar app's link asked for, once: the page calls it on load and on `agentview:opened`.
#[tauri::command]
fn opened_chat(opened: State<OpenedChat>) -> Option<String> {
    opened.0.lock().ok()?.take()
}

/// Why the quick entry key could not be registered, if it could not (DESK-11). The window shows it once and marks the
/// shortcut unavailable in the keyboard help, since stderr goes nowhere a user looks.
#[derive(Default)]
struct QuickEntry(std::sync::Mutex<Option<String>>);

impl QuickEntry {
    fn record<E: std::fmt::Display>(&self, result: Result<(), E>) {
        if let Ok(mut held) = self.0.lock() {
            *held = result.err().map(|e| e.to_string());
        }
    }

    fn failure(&self) -> Option<String> {
        self.0.lock().ok()?.clone()
    }
}

/// The error from registering the quick entry key, or nothing when it is registered.
#[tauri::command]
fn quick_entry_failure(quick: State<QuickEntry>) -> Option<String> {
    quick.failure()
}

#[cfg(desktop)]
fn raise(app: &tauri::AppHandle) -> Option<tauri::WebviewWindow> {
    let window = app.get_webview_window("main")?;
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    Some(window)
}

/// The window's frame and zoom as last saved (`frame.rs`), kept current by its move, resize and close events.
#[derive(Default)]
struct WindowFrame(std::sync::Mutex<frame::Saved>);

// Cmd (Ctrl off macOS) with `-`, `=`/`+`, `0` or a pinch zooms the page. Rust holds the level, so a reload keeps it.
const ZOOM_SCRIPT: &str = r#"(() => {
  const held = (e) => (/Mac/.test(navigator.platform) ? e.metaKey : e.ctrlKey);
  const zoom = (step) => window.__TAURI_INTERNALS__.invoke('window_zoom', { step });
  window.addEventListener('keydown', (e) => {
    if (!held(e)) return;
    if (e.key === '-') zoom('out');
    else if (e.key === '=' || e.key === '+') zoom('in');
    else if (e.key === '0') zoom('reset');
  });
  window.addEventListener('mousewheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    zoom(e.deltaY < 0 ? 'in' : 'out');
  });
})();"#;

fn save_frame(app: &tauri::AppHandle, saved: &frame::Saved) {
    let Ok(dir) = data_dir(app) else {
        return;
    };
    let tmp = dir.join(format!("{}.tmp", frame::FILE));
    if std::fs::write(&tmp, frame::render(saved)).is_ok() {
        let _ = std::fs::rename(&tmp, dir.join(frame::FILE));
    }
}

fn remember_frame(window: &tauri::WebviewWindow) {
    if window.is_minimized().unwrap_or(true) || window.is_fullscreen().unwrap_or(true) {
        return;
    }
    let (Ok(scale), Ok(pos), Ok(size)) = (window.scale_factor(), window.outer_position(), window.inner_size()) else {
        return;
    };
    let app = window.app_handle();
    let state = app.state::<WindowFrame>();
    let Ok(mut saved) = state.0.lock() else {
        return;
    };
    saved.frame = Some(frame::Rect {
        x: pos.x as f64 / scale,
        y: pos.y as f64 / scale,
        w: size.width as f64 / scale,
        h: size.height as f64 / scale,
    });
    save_frame(app, &saved);
}

fn displays(app: &tauri::AppHandle) -> Vec<frame::Rect> {
    let primary = app.primary_monitor().ok().flatten().map(|m| *m.position());
    let mut monitors = app.available_monitors().unwrap_or_default();
    monitors.sort_by_key(|m| Some(*m.position()) != primary);
    monitors
        .iter()
        .map(|m| {
            let (s, a) = (m.scale_factor(), m.work_area());
            frame::Rect {
                x: a.position.x as f64 / s,
                y: a.position.y as f64 / s,
                w: a.size.width as f64 / s,
                h: a.size.height as f64 / s,
            }
        })
        .collect()
}

/// A zoom hotkey from `ZOOM_SCRIPT`: applies the next level and saves it.
#[tauri::command]
fn window_zoom(window: tauri::WebviewWindow, frames: State<WindowFrame>, step: String) -> Result<f64, String> {
    let mut saved = frames.0.lock().map_err(|e| e.to_string())?;
    let zoom = frame::step(saved.zoom, &step);
    window.set_zoom(zoom).map_err(|e| e.to_string())?;
    saved.zoom = zoom;
    save_frame(window.app_handle(), &saved);
    Ok(zoom)
}

fn data_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

// The launchd job `scripts/start.sh` installs for the menu bar app, which runs the server.
#[cfg(target_os = "macos")]
const BAR_LABEL: &str = "no.pradhan.agentview.bar";

/// Starts the menu bar app (and so the server) through its launchd job: `true` when the job
/// exists, `false` when it is not loaded and `scripts/start.sh` has to install it first.
#[tauri::command]
async fn server_start() -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(|| {
            let uid = std::process::Command::new("id")
                .arg("-u")
                .output()
                .map_err(|e| e.to_string())?;
            let uid = String::from_utf8_lossy(&uid.stdout).trim().to_string();
            let job = format!("gui/{uid}/{BAR_LABEL}");
            let status = std::process::Command::new("launchctl")
                .args(["kickstart", &job])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                .map_err(|e| e.to_string())?;
            Ok(status.success())
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    Ok(false)
}

/// Opens the local hub copy; answers the name an unreadable old copy was kept under, if any.
#[tauri::command]
fn assistant_open(app: tauri::AppHandle, store: State<Store>, key: String) -> Result<Option<String>, String> {
    store.open_or_set_aside(&data_dir(&app)?.join("assistant.db"), &key, &stamp())
}

fn stamp() -> String {
    std::process::Command::new("date")
        .arg("+%Y%m%d-%H%M%S")
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            let secs = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            secs.to_string()
        })
}

#[tauri::command]
fn assistant_close(store: State<Store>) {
    store.close();
}

/// The hub key from the Keychain (moving an old `dev-key` file there). Async and off the main
/// thread. A Keychain call that waits on a prompt gives up after 3 s, so the locked page shows
/// the reason and Retry instead of "Unlocking" while the prompt is open.
#[tauri::command]
async fn assistant_dev_key(app: tauri::AppHandle) -> Result<String, String> {
    let dir = data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        assistant::hub_key(
            std::sync::Arc::new(assistant::Keychain),
            &dir,
            std::time::Duration::from_secs(3),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn assistant_batch(store: State<Store>, sql: String) -> Result<(), String> {
    store.batch(&sql)
}

#[tauri::command]
fn assistant_exec(store: State<Store>, sql: String, params: Vec<Value>) -> Result<usize, String> {
    store.exec(&sql, &params)
}

#[tauri::command]
fn assistant_exec_many(store: State<Store>, statements: Vec<(String, Vec<Value>)>) -> Result<Vec<usize>, String> {
    store.exec_many(&statements)
}

#[tauri::command]
fn assistant_query(store: State<Store>, sql: String, params: Vec<Value>) -> Result<Vec<Map<String, Value>>, String> {
    store.query(&sql, &params)
}

#[cfg(target_os = "macos")]
mod bridge;
#[cfg(target_os = "macos")]
fn bridge_state() -> bridge::Pending {
    bridge::Pending::default()
}
#[cfg(not(target_os = "macos"))]
fn bridge_state() {}

pub fn run() {
    let builder = tauri::Builder::default();
    // A second copy (`open -n`, the binary run directly, a bundle elsewhere) would open the same assistant.db with its
    // own Store and share the sync cursor; it raises the first window and exits instead. Registered before any other.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        raise(app);
    }));
    builder
        .manage(Store::new())
        .manage(OpenedChat::default())
        .manage(WindowFrame::default())
        .manage(QuickEntry::default())
        .manage(bridge_state())
        .invoke_handler(tauri::generate_handler![
            assistant_open,
            assistant_close,
            assistant_dev_key,
            assistant_batch,
            assistant_exec,
            assistant_exec_many,
            assistant_query,
            server_start,
            opened_chat,
            quick_entry_failure,
            window_zoom,
            #[cfg(target_os = "macos")]
            bridge::bridge_result
        ])
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("agentview-nav")
                .on_navigation(navigate)
                .build(),
        )
        .setup(|app| {
            // The last frame, moved onto a display that still exists, and the last zoom (DESK-09).
            let saved = data_dir(app.handle())
                .ok()
                .and_then(|d| std::fs::read_to_string(d.join(frame::FILE)).ok())
                .map(|t| frame::parse(&t))
                .unwrap_or_default();
            if let Ok(mut held) = app.state::<WindowFrame>().0.lock() {
                *held = saved;
            }
            let mut builder = tauri::WebviewWindowBuilder::from_config(app.handle(), &app.config().app.windows[0])?
                .initialization_script(ZOOM_SCRIPT);
            if let Some(f) = frame::place(saved.frame, &displays(app.handle())) {
                builder = builder.inner_size(f.w, f.h).position(f.x, f.y);
            }
            // The traffic lights sit inside the web app's 35px title bar (web/src/app/shell/TitleBar.tsx).
            #[cfg(target_os = "macos")]
            let builder = builder
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                .traffic_light_position(tauri::LogicalPosition::new(13.0, 17.0));
            // Links that open a new window (window.open, target="_blank") go to the default browser.
            #[cfg(desktop)]
            let builder = builder.on_new_window(|url, _| {
                open_external(&url);
                tauri::webview::NewWindowResponse::Deny
            });
            let window = builder.build()?;
            if saved.zoom != 1.0 {
                let _ = window.set_zoom(saved.zoom);
            }
            #[cfg(target_os = "macos")]
            bridge::start(app.handle().clone());
            let watched = window.clone();
            window.on_window_event(move |event| {
                if matches!(
                    event,
                    tauri::WindowEvent::Moved(_)
                        | tauri::WindowEvent::Resized(_)
                        | tauri::WindowEvent::CloseRequested { .. }
                ) {
                    remember_frame(&watched);
                }
            });
            #[cfg(desktop)]
            {
                let plugin = tauri_plugin_global_shortcut::Builder::new()
                    .with_handler(|app, _, event| {
                        if event.state() != ShortcutState::Pressed {
                            return;
                        }
                        let Some(window) = raise(app) else {
                            return;
                        };
                        let _ = window.eval(
                            "window.dispatchEvent(new CustomEvent('agentview:command',{detail:{id:'tab:chat'}}))",
                        );
                    })
                    .build();
                let result = match app.handle().plugin(plugin) {
                    Ok(()) => app
                        .global_shortcut()
                        .register(QUICK_ENTRY_KEY)
                        .map_err(|e| e.to_string()),
                    Err(e) => Err(e.to_string()),
                };
                if let Err(e) = &result {
                    eprintln!("could not register {QUICK_ENTRY_KEY}: {e}");
                }
                app.state::<QuickEntry>().record(result);
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building AgentView")
        .run(|app, event| {
            // A notification click or "Open AgentView" in the menu bar app hands its link here.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = event {
                let Some(chat) = urls.iter().find_map(chat_target) else {
                    raise(app);
                    return;
                };
                if let Ok(mut pending) = app.state::<OpenedChat>().0.lock() {
                    *pending = Some(chat);
                }
                if let Some(window) = raise(app) {
                    let _ = window.eval("window.dispatchEvent(new Event('agentview:opened'))");
                }
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}

#[cfg(test)]
mod tests {
    use super::{chat_target, QuickEntry};

    #[test]
    fn quick_entry_keeps_the_last_registration_error() {
        let quick = QuickEntry::default();
        assert_eq!(quick.failure(), None);
        quick.record(Err::<(), _>("HotKey already registered"));
        assert_eq!(quick.failure(), Some("HotKey already registered".into()));
        quick.record(Ok::<(), String>(()));
        assert_eq!(quick.failure(), None);
    }

    fn target(s: &str) -> Option<String> {
        chat_target(&tauri::Url::parse(s).unwrap())
    }

    #[test]
    fn chat_target_takes_only_a_plain_id_from_agentview() {
        assert_eq!(target("http://localhost:7777/?chat=abc-1_2"), Some("abc-1_2".into()));
        assert_eq!(target("http://127.0.0.1:7777/?x=1&chat=abc"), Some("abc".into()));
        assert_eq!(target("http://localhost:7777/"), None);
        assert_eq!(target("http://localhost:7777/?chat="), None);
        assert_eq!(target("http://localhost:7777/?chat=a%27);alert(1)//"), None);
        assert_eq!(target("https://example.com/?chat=abc"), None);
        assert_eq!(target("file:///tmp/?chat=abc"), None);
    }
}
