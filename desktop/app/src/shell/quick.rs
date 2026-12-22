// ⇧⌘Space from any app raises the window with the composer focused. When the key cannot be registered (another app
// holds it) the reason is kept for the test bridge's `state`.

use global_hotkey::hotkey::{Code, HotKey, Modifiers};
use global_hotkey::{GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState};

pub struct QuickEntry {
    _manager: Option<GlobalHotKeyManager>,
    pub failure: Option<String>,
}

impl QuickEntry {
    // No global key, for a test window.
    #[cfg(test)]
    pub fn none() -> Self {
        Self {
            _manager: None,
            failure: None,
        }
    }

    // Registers the key on the main thread; each press arrives on the returned channel.
    pub fn register() -> (Self, async_channel::Receiver<()>) {
        let (tx, rx) = async_channel::unbounded();
        GlobalHotKeyEvent::set_event_handler(Some(move |e: GlobalHotKeyEvent| {
            if e.state == HotKeyState::Pressed {
                let _ = tx.try_send(());
            }
        }));
        let key = HotKey::new(Some(Modifiers::SUPER | Modifiers::SHIFT), Code::Space);
        let result = GlobalHotKeyManager::new().and_then(|m| m.register(key).map(|()| m));
        let entry = match result {
            Ok(m) => Self {
                _manager: Some(m),
                failure: None,
            },
            Err(e) => {
                log::warn!("could not register cmd-shift-space: {e}");
                Self {
                    _manager: None,
                    failure: Some(e.to_string()),
                }
            }
        };
        (entry, rx)
    }
}
