// The restart that finishes an update: what was open is kept in a file for the new copy, which is opened once this one
// has ended.
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use gpui_kit::Global;
use serde::{Deserialize, Serialize};

const FILE: &str = "gpui-return.json";

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Return {
    // The build this restart was for. A copy that still is another one does not restart by itself again.
    pub built: String,
    pub page: String,
    pub chat: String,
    // It came by itself, so the window opens behind the others.
    pub quiet: bool,
}

impl Global for Return {}

// What the copy before this one left, once.
pub fn take(dir: &Path) -> Option<Return> {
    let path = dir.join(FILE);
    let text = std::fs::read_to_string(&path).ok()?;
    let _ = std::fs::remove_file(&path);
    serde_json::from_str(&text).ok()
}

pub fn leave(dir: &Path, back: &Return) -> std::io::Result<()> {
    std::fs::write(dir.join(FILE), serde_json::to_string(back)?)
}

// The app this copy runs from, None for a build outside a bundle.
pub fn bundle() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    exe.ancestors()
        .find(|p| p.extension().is_some_and(|e| e == "app"))
        .map(Path::to_path_buf)
}

// Opens the app as soon as this process is gone, since a second copy only raises the first.
pub fn reopen_after(app: &Path, quiet: bool) -> std::io::Result<()> {
    let wait = r#"while kill -0 "$0" 2>/dev/null; do sleep 0.2; done; exec open "$@""#;
    let mut cmd = Command::new("/bin/sh");
    cmd.arg("-c").arg(wait).arg(std::process::id().to_string());
    if quiet {
        cmd.arg("-g");
    }
    cmd.arg(app)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()
        .map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_was_open_is_read_once() {
        let dir = std::env::temp_dir().join(format!("mekk-return-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("folder");
        let back = Return {
            built: "abc".into(),
            page: "board".into(),
            chat: "c1".into(),
            quiet: true,
        };
        leave(&dir, &back).expect("written");
        assert_eq!(take(&dir), Some(back));
        assert_eq!(take(&dir), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
