// Opening Mekk also starts the menu bar app, which runs the server, since that one stays closed after Quit in its menu.
// The launchd job is written by scripts/start.sh. A Mac without it, or where it runs already, is left as it is.

use std::process::{Command, Stdio};

use super::update::restart::bundle;

const START: &str = "exec /bin/launchctl kickstart gui/$(/usr/bin/id -u)/no.pradhan.agentview.bar";

// Only the installed app: a test copy has a server of its own, and a build outside a bundle is one too.
fn installed() -> bool {
    let test = ["AGENTVIEW_SERVER", "AGENTVIEW_BRIDGE_PORT", "AGENTVIEW_DATA_DIR"];
    bundle().is_some() && test.iter().all(|name| std::env::var_os(name).is_none())
}

pub fn start() {
    if !installed() {
        return;
    }
    std::thread::spawn(|| {
        let done = Command::new("/bin/sh")
            .args(["-c", START])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        if let Err(e) = done {
            log::warn!("menu bar app not started: {e}");
        }
    });
}
