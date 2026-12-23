// What a key sends to the pty, which code blocks and composer messages run in the terminal, and the 256 colour
// palette.

// Code blocks in these languages get a Run button.
pub fn runs_in_terminal(lang: &str) -> bool {
    matches!(lang.to_lowercase().as_str(), "sh" | "bash" | "zsh" | "shell")
}

// A composer message starting with `!` runs the rest in the terminal, as on web.
pub fn shell_command(text: &str) -> Option<&str> {
    let cmd = text.trim().strip_prefix('!')?.trim();
    (!cmd.is_empty()).then_some(cmd)
}

#[derive(Debug, Clone, Copy, Default)]
pub struct Mods {
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
}

// The bytes a key sends, as xterm does; `app_cursor` is the DECCKM mode vim and less turn on. `key` is GPUI's key
// name, `typed` the text the key produces.
pub fn key_bytes(key: &str, typed: Option<&str>, m: Mods, app_cursor: bool) -> Option<String> {
    let csi = |s: &str| format!("\x1b[{s}");
    let arrow = |c: char| {
        if m.ctrl || m.shift {
            let n = 1 + u8::from(m.shift) + 4 * u8::from(m.ctrl);
            format!("\x1b[1;{n}{c}")
        } else if app_cursor {
            format!("\x1bO{c}")
        } else {
            format!("\x1b[{c}")
        }
    };
    let named = match key {
        "enter" => Some("\r".to_owned()),
        "backspace" => Some(if m.alt { "\x1b\x7f" } else { "\x7f" }.to_owned()),
        "tab" => Some(if m.shift { csi("Z") } else { "\t".to_owned() }),
        "escape" => Some("\x1b".to_owned()),
        // Option+Left/Right jump a word, as web's wordJump.
        "left" if m.alt => Some("\x1bb".to_owned()),
        "right" if m.alt => Some("\x1bf".to_owned()),
        "up" => Some(arrow('A')),
        "down" => Some(arrow('B')),
        "right" => Some(arrow('C')),
        "left" => Some(arrow('D')),
        "home" => Some(arrow('H')),
        "end" => Some(arrow('F')),
        "pageup" => Some(csi("5~")),
        "pagedown" => Some(csi("6~")),
        "insert" => Some(csi("2~")),
        "delete" => Some(csi("3~")),
        "f1" => Some("\x1bOP".to_owned()),
        "f2" => Some("\x1bOQ".to_owned()),
        "f3" => Some("\x1bOR".to_owned()),
        "f4" => Some("\x1bOS".to_owned()),
        _ => None,
    };
    if named.is_some() {
        return named;
    }
    if let Some(n) = key.strip_prefix('f').and_then(|n| n.parse::<u8>().ok()) {
        let code = match n {
            5 => 15,
            6..=10 => n + 11,
            11 | 12 => n + 12,
            _ => return None,
        };
        return Some(csi(&format!("{code}~")));
    }
    if m.ctrl {
        return ctrl_byte(key).map(|b| char::from(b).to_string());
    }
    if key == "space" {
        return Some(" ".to_owned());
    }
    typed.filter(|t| !t.is_empty()).map(str::to_owned)
}

fn ctrl_byte(key: &str) -> Option<u8> {
    let mut chars = key.chars();
    let (Some(c), None) = (chars.next(), chars.next()) else {
        return (key == "space").then_some(0);
    };
    match c {
        'a'..='z' => Some(c as u8 - b'a' + 1),
        '@' | '2' => Some(0),
        '[' | '3' => Some(0x1b),
        '\\' | '4' => Some(0x1c),
        ']' | '5' => Some(0x1d),
        '^' | '6' => Some(0x1e),
        '_' | '-' | '7' => Some(0x1f),
        '8' | '?' => Some(0x7f),
        _ => None,
    }
}

// The tab to show once `closed` is gone: the one to its right, or to its left when it was the last.
pub fn beside<'a>(ids: &'a [String], closed: &str) -> Option<&'a str> {
    let at = ids.iter().position(|id| id == closed)?;
    let left = at.checked_sub(1).and_then(|i| ids.get(i));
    ids.get(at + 1).or(left).map(String::as_str)
}

// Pasted text: newlines become carriage returns, and bracketed when the program asked for it.
pub fn paste_bytes(text: &str, bracketed: bool) -> String {
    let text = text.replace("\r\n", "\r").replace('\n', "\r");
    if bracketed {
        format!("\x1b[200~{}\x1b[201~", text.replace('\x1b', ""))
    } else {
        text
    }
}

// Colours 16 to 255 of the xterm palette: a 6x6x6 cube, then 24 greys.
pub fn indexed_rgb(i: u8) -> u32 {
    if i >= 232 {
        let v = 8 + 10 * u32::from(i - 232);
        return (v << 16) | (v << 8) | v;
    }
    let i = u32::from(i.max(16) - 16);
    let step = |n: u32| if n == 0 { 0 } else { 55 + 40 * n };
    (step(i / 36) << 16) | (step(i / 6 % 6) << 8) | step(i % 6)
}

#[cfg(test)]
mod tests {
    use super::{Mods, beside, indexed_rgb, key_bytes, paste_bytes, runs_in_terminal, shell_command};

    #[derive(serde::Deserialize)]
    struct Case {
        name: String,
        lang: String,
        run: bool,
    }

    #[test]
    fn run_in_terminal_fixture() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../shared/fixtures/run-in-terminal.json"
        );
        let cases: Vec<Case> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        assert!(!cases.is_empty());
        for c in cases {
            assert_eq!(runs_in_terminal(&c.lang), c.run, "{}", c.name);
        }
    }

    #[test]
    fn shell_commands() {
        assert_eq!(shell_command("!ls -la"), Some("ls -la"));
        assert_eq!(shell_command("  ! git status "), Some("git status"));
        assert_eq!(shell_command("!"), None);
        assert_eq!(shell_command("ls"), None);
    }

    #[test]
    fn keys() {
        let none = Mods::default();
        let ctrl = Mods { ctrl: true, ..none };
        let alt = Mods { alt: true, ..none };
        assert_eq!(key_bytes("enter", None, none, false).as_deref(), Some("\r"));
        assert_eq!(key_bytes("up", None, none, false).as_deref(), Some("\x1b[A"));
        assert_eq!(key_bytes("up", None, none, true).as_deref(), Some("\x1bOA"));
        assert_eq!(key_bytes("left", None, ctrl, true).as_deref(), Some("\x1b[1;5D"));
        assert_eq!(key_bytes("left", None, alt, false).as_deref(), Some("\x1bb"));
        assert_eq!(key_bytes("c", Some("c"), ctrl, false).as_deref(), Some("\x03"));
        assert_eq!(key_bytes("[", None, ctrl, false).as_deref(), Some("\x1b"));
        assert_eq!(key_bytes("f5", None, none, false).as_deref(), Some("\x1b[15~"));
        assert_eq!(key_bytes("f12", None, none, false).as_deref(), Some("\x1b[24~"));
        assert_eq!(key_bytes("a", Some("A"), none, false).as_deref(), Some("A"));
        assert_eq!(key_bytes("e", Some("é"), alt, false).as_deref(), Some("é"));
        assert_eq!(key_bytes("shift", None, none, false), None);
    }

    #[test]
    fn closing_a_tab_shows_its_neighbour() {
        let ids = ["1", "2", "3"].map(str::to_owned);
        assert_eq!(beside(&ids, "1"), Some("2"));
        assert_eq!(beside(&ids, "2"), Some("3"));
        assert_eq!(beside(&ids, "3"), Some("2"));
        assert_eq!(beside(&ids[..1], "1"), None);
    }

    #[test]
    fn paste_and_palette() {
        assert_eq!(paste_bytes("a\nb", false), "a\rb");
        assert_eq!(paste_bytes("a\x1b[201~", true), "\x1b[200~a[201~\x1b[201~");
        assert_eq!(indexed_rgb(16), 0x000000);
        assert_eq!(indexed_rgb(21), 0x0000ff);
        assert_eq!(indexed_rgb(196), 0xff0000);
        assert_eq!(indexed_rgb(232), 0x080808);
        assert_eq!(indexed_rgb(255), 0xeeeeee);
    }
}
