mod assistant;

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

// A blocked link that is not http opens in its Mac app.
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

/// The local time as YYYYMMDD-HHMMSS, from `date` so no time zone crate is needed.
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

pub fn run() {
    let builder = tauri::Builder::default();
    // A second copy (`open -n`, the binary run directly, a bundle elsewhere) would open the same assistant.db with its
    // own Store and share the sync cursor; it raises the first window and exits instead. Registered before any other.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }));
    builder
        .manage(Store::new())
        .invoke_handler(tauri::generate_handler![
            assistant_open,
            assistant_close,
            assistant_dev_key,
            assistant_batch,
            assistant_exec,
            assistant_exec_many,
            assistant_query,
            server_start
        ])
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("agentview-nav")
                .on_navigation(navigate)
                .build(),
        )
        .setup(|app| {
            let builder = tauri::WebviewWindowBuilder::from_config(app.handle(), &app.config().app.windows[0])?;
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
            builder.build()?;
            #[cfg(desktop)]
            {
                let plugin = tauri_plugin_global_shortcut::Builder::new()
                    .with_handler(|app, _, event| {
                        if event.state() != ShortcutState::Pressed {
                            return;
                        }
                        let Some(window) = app.get_webview_window("main") else {
                            return;
                        };
                        let _ = window.unminimize();
                        let _ = window.show();
                        let _ = window.set_focus();
                        let _ = window.eval(
                            "window.dispatchEvent(new CustomEvent('agentview:command',{detail:{id:'tab:chat'}}))",
                        );
                    })
                    .build();
                match app.handle().plugin(plugin) {
                    Ok(()) => {
                        if let Err(e) = app.global_shortcut().register(QUICK_ENTRY_KEY) {
                            eprintln!("could not register {QUICK_ENTRY_KEY}: {e}");
                        }
                    }
                    Err(e) => eprintln!("could not register {QUICK_ENTRY_KEY}: {e}"),
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running AgentView");
}
