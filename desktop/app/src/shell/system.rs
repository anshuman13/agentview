// The clipboard, links, Finder and the file panel. A normal start uses the Mac's own. A test copy (one started with
// AGENTVIEW_BRIDGE_PORT) gets `Stand`, a layer over the real platform that keeps the clipboard in memory, records opened
// links and answers the file panel with the paths the bridge gave it, so a test never reaches the user's clipboard,
// browser or files. As it sits under gpui, the kit's own inputs and links go through it too. The text system and the
// window get a layer as well, with which the bridge reads what shows (`shell::words`).

use std::cell::RefCell;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::Arc;

use futures_channel::oneshot;
use gpui_kit::*;
use serde_json::{Value, json};

use super::words::{TextLayer, WindowLayer};

#[derive(Default)]
pub struct Desk {
    clipboard: RefCell<Option<ClipboardItem>>,
    find: RefCell<Option<ClipboardItem>>,
    opened: RefCell<Vec<String>>,
    panels: RefCell<Vec<String>>,
    picks: RefCell<Vec<PathBuf>>,
}

thread_local! {
    static DESK: RefCell<Option<Rc<Desk>>> = const { RefCell::new(None) };
}

pub fn application() -> Application {
    let real = gpui_kit::platform::current_platform(false);
    let desk = desk_for(std::env::var_os("AGENTVIEW_BRIDGE_PORT"));
    DESK.set(desk.clone());
    if hidden() {
        real.set_activation_policy(ActivationPolicy::Accessory);
    }
    Application::with_platform(match desk {
        Some(desk) => Rc::new(Stand { real, desk }),
        None => real,
    })
}

// A test copy started with `AGENTVIEW_HIDDEN=1` never shows its window or takes the focus; the bridge draws its frames.
pub fn hidden() -> bool {
    std::env::var_os("AGENTVIEW_BRIDGE_PORT").is_some() && std::env::var_os("AGENTVIEW_HIDDEN").is_some()
}

// None on a normal start, which then runs on the real platform with nothing in between.
fn desk_for(bridge: Option<OsString>) -> Option<Rc<Desk>> {
    bridge.map(|_| Rc::default())
}

// The test copy's stand-in, None on a normal start.
pub fn desk() -> Option<Rc<Desk>> {
    DESK.with_borrow(Clone::clone)
}

// "text <s>" (the rest of the body, line breaks included) or "image <absolute path>".
pub fn clip(body: &str) -> Result<ClipboardItem, String> {
    if let Some(text) = body.strip_prefix("text ") {
        return Ok(ClipboardItem::new_string(text.to_string()));
    }
    let path = body
        .strip_prefix("image ")
        .map(|p| PathBuf::from(p.trim()))
        .filter(|p| p.is_absolute())
        .ok_or("body: text <s> or image <absolute path>")?;
    let format = match path.extension().and_then(|e| e.to_str()) {
        Some("png") => ImageFormat::Png,
        Some("jpg" | "jpeg") => ImageFormat::Jpeg,
        _ => return Err("image must be a .png or .jpg".to_string()),
    };
    let bytes = std::fs::read(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(ClipboardItem::new_image(&Image::from_bytes(format, bytes)))
}

// One absolute path per line; no line makes the next panel answer as cancelled.
pub fn picks(body: &str) -> Result<Vec<PathBuf>, String> {
    body.lines()
        .filter(|l| !l.is_empty())
        .map(|l| {
            let path = PathBuf::from(l);
            if path.is_absolute() && path.exists() {
                Ok(path)
            } else {
                Err(format!("not an absolute path to something that exists: {l}"))
            }
        })
        .collect()
}

impl Desk {
    pub fn set_clipboard(&self, item: ClipboardItem) {
        self.clipboard.replace(Some(item));
    }

    // Answers the next file panel; the one after that is cancelled again.
    pub fn set_picks(&self, paths: Vec<PathBuf>) {
        self.picks.replace(paths);
    }

    pub fn state(&self) -> Value {
        let clipboard = self.clipboard.borrow().as_ref().map(|item| {
            let image = item.entries().iter().find_map(|e| match e {
                ClipboardEntry::Image(i) => Some(format!("{} {} bytes", i.format().mime_type(), i.bytes().len())),
                _ => None,
            });
            json!({ "text": item.text(), "image": image })
        });
        json!({ "clipboard": clipboard, "opened": *self.opened.borrow(), "panels": *self.panels.borrow() })
    }

    fn open(&self, what: String) {
        self.opened.borrow_mut().push(what);
    }

    fn panel(&self, what: String) -> Option<Vec<PathBuf>> {
        self.panels.borrow_mut().push(what);
        Some(self.picks.take()).filter(|p| !p.is_empty())
    }
}

struct Stand {
    real: Rc<dyn Platform>,
    desk: Rc<Desk>,
}

// What a file panel asked for, such as "Attach: files, several".
fn asked(options: &PathPromptOptions) -> String {
    let kinds: Vec<&str> = [
        (options.files, "files"),
        (options.directories, "folders"),
        (options.multiple, "several"),
    ]
    .into_iter()
    .filter_map(|(on, kind)| on.then_some(kind))
    .collect();
    let title = options.prompt.clone().unwrap_or_default();
    format!("{title}: {}", kinds.join(", "))
}

fn answered<T>(value: T) -> oneshot::Receiver<Result<T>> {
    let (tx, rx) = oneshot::channel();
    let _ = tx.send(Ok(value));
    rx
}

// The calls handed on unchanged: every method without a default, and those the Mac's platform overrides.
macro_rules! hand_on {
    ($(fn $name:ident($($arg:ident: $ty:ty),*) $(-> $ret:ty)?;)*) => {
        $(fn $name(&self, $($arg: $ty),*) $(-> $ret)? { self.real.$name($($arg),*) })*
    };
}

impl Platform for Stand {
    fn text_system(&self) -> Arc<dyn PlatformTextSystem> {
        Arc::new(TextLayer::over(self.real.text_system()))
    }

    fn open_window(&self, handle: AnyWindowHandle, options: WindowParams) -> Result<Box<dyn PlatformWindow>> {
        let real = self.real.open_window(handle, options)?;
        Ok(WindowLayer::over(real, self.real.text_system()))
    }

    fn read_from_clipboard(&self) -> Option<ClipboardItem> {
        self.desk.clipboard.borrow().clone()
    }

    fn write_to_clipboard(&self, item: ClipboardItem) {
        self.desk.set_clipboard(item);
    }

    fn read_from_find_pasteboard(&self) -> Option<ClipboardItem> {
        self.desk.find.borrow().clone()
    }

    fn write_to_find_pasteboard(&self, item: ClipboardItem) {
        self.desk.find.replace(Some(item));
    }

    fn open_url(&self, url: &str) {
        self.desk.open(url.to_string());
    }

    fn reveal_path(&self, path: &Path) {
        self.desk.open(format!("reveal {}", path.display()));
    }

    fn open_with_system(&self, path: &Path) {
        self.desk.open(path.display().to_string());
    }

    fn prompt_for_paths(&self, options: PathPromptOptions) -> oneshot::Receiver<Result<Option<Vec<PathBuf>>>> {
        answered(self.desk.panel(asked(&options)))
    }

    fn prompt_for_new_path(&self, _: &Path, name: Option<&str>) -> oneshot::Receiver<Result<Option<PathBuf>>> {
        let picked = self.desk.panel(format!("save {}", name.unwrap_or_default()));
        answered(picked.and_then(|p| p.into_iter().next()))
    }

    hand_on! {
        fn platform_info() -> PlatformInfo;
        fn background_executor() -> BackgroundExecutor;
        fn foreground_executor() -> ForegroundExecutor;
        fn run(launched: Box<dyn 'static + FnOnce()>);
        fn quit();
        fn set_initial_windowing(request: WindowingRequest);
        fn request_windowing(request: WindowingRequest) -> Task<Result<()>>;
        fn graphical_environment() -> Option<GraphicalEnvironment>;
        fn restart(binary: Option<PathBuf>, arguments: Vec<OsString>);
        fn activate(ignoring_other_apps: bool);
        fn set_activation_policy(policy: ActivationPolicy);
        fn hide();
        fn hide_other_apps();
        fn unhide_other_apps();
        fn displays() -> Vec<Rc<dyn PlatformDisplay>>;
        fn primary_display() -> Option<Rc<dyn PlatformDisplay>>;
        fn on_displays_changed(callback: Box<dyn FnMut()>);
        fn active_window() -> Option<AnyWindowHandle>;
        fn window_stack() -> Option<Vec<AnyWindowHandle>>;
        fn is_screen_capture_supported() -> bool;
        fn screen_capture_sources() -> oneshot::Receiver<Result<Vec<Rc<dyn ScreenCaptureSource>>>>;
        fn window_appearance() -> WindowAppearance;
        fn set_window_appearance(appearance: Option<WindowAppearance>);
        fn on_open_urls(callback: Box<dyn FnMut(Vec<String>)>);
        fn register_url_scheme(scheme: &str) -> Task<Result<()>>;
        fn can_select_mixed_files_and_dirs() -> bool;
        fn on_quit(callback: Box<dyn FnMut() -> bool>);
        fn on_reopen(callback: Box<dyn FnMut()>);
        fn on_system_sleep(callback: Box<dyn FnMut()>);
        fn on_system_wake(callback: Box<dyn FnMut()>);
        fn set_menus(menus: Vec<Menu>, keymap: &Keymap);
        fn get_menus() -> Option<Vec<OwnedMenu>>;
        fn set_dock_menu(menu: Vec<MenuItem>, keymap: &Keymap);
        fn add_recent_document(path: &Path);
        fn on_app_menu_action(callback: Box<dyn FnMut(&dyn Action)>);
        fn on_will_open_app_menu(callback: Box<dyn FnMut()>);
        fn on_validate_app_menu_command(callback: Box<dyn FnMut(&dyn Action) -> bool>);
        fn debug_state() -> Value;
        fn thermal_state() -> ThermalState;
        fn on_thermal_state_change(callback: Box<dyn FnMut()>);
        fn prevent_idle_sleep(reason: &str) -> Task<Result<ActivityGuard>>;
        fn power_mode() -> PowerMode;
        fn on_power_mode_change(callback: Box<dyn FnMut()>);
        fn show_system_notification(notification: SystemNotification);
        fn dismiss_system_notification(tag: &str) -> Task<()>;
        fn on_system_notification_response(callback: Box<dyn FnMut(SystemNotificationResponse)>);
        fn app_path() -> Result<PathBuf>;
        fn path_for_auxiliary_executable(name: &str) -> Result<PathBuf>;
        fn set_cursor_style(style: CursorStyle);
        fn hide_cursor_until_mouse_moves();
        fn is_cursor_visible() -> bool;
        fn should_auto_hide_scrollbars() -> bool;
        fn write_credentials(url: &str, username: &str, password: &[u8]) -> Task<Result<()>>;
        fn write_credentials_if_not_exists(url: &str, username: &str, password: &[u8]) -> Task<Result<bool>>;
        fn read_credentials(url: &str) -> Task<Result<Option<(String, Vec<u8>)>>>;
        fn delete_credentials(url: &str) -> Task<Result<()>>;
        fn keyboard_layout() -> Box<dyn PlatformKeyboardLayout>;
        fn keyboard_mapper() -> Rc<dyn PlatformKeyboardMapper>;
        fn on_keyboard_layout_change(callback: Box<dyn FnMut()>);
    }
}

#[cfg(test)]
mod tests {
    // By name: a glob would also bring gpui's own `test` macro.
    use super::{PathBuf, asked, clip, desk, desk_for, json, picks};
    use gpui_kit::{ClipboardItem, PathPromptOptions};

    #[test]
    fn a_normal_start_uses_the_real_platform() {
        assert!(desk_for(None).is_none());
        assert!(desk().is_none());
        assert!(desk_for(Some("7801".into())).is_some());
    }

    #[test]
    fn a_test_copy_keeps_clipboard_links_and_panels_to_itself() {
        let desk = desk_for(Some("7801".into())).unwrap();
        desk.set_clipboard(ClipboardItem::new_string("copied".into()));
        desk.open("https://example.com/a".into());
        let options = PathPromptOptions {
            files: true,
            directories: false,
            multiple: true,
            prompt: Some("Attach".into()),
        };
        desk.set_picks(vec![PathBuf::from("/tmp")]);
        assert_eq!(desk.panel(asked(&options)), Some(vec![PathBuf::from("/tmp")]));
        assert_eq!(desk.panel("again".into()), None);
        assert_eq!(
            desk.state(),
            json!({
                "clipboard": { "text": "copied", "image": null },
                "opened": ["https://example.com/a"],
                "panels": ["Attach: files, several", "again"],
            })
        );
    }

    #[test]
    fn clip_and_picks_parse() {
        assert_eq!(clip("text a\nb").unwrap().text().as_deref(), Some("a\nb"));
        assert!(clip("a").is_err());
        assert!(clip("image shot.png").is_err());
        assert!(clip("image /tmp/none.gif").is_err());
        assert_eq!(picks("/tmp\n").unwrap(), [PathBuf::from("/tmp")]);
        assert_eq!(picks("").unwrap(), Vec::<PathBuf>::new());
        assert!(picks("tmp").is_err());
        assert!(picks("/no/such/folder").is_err());
    }
}
