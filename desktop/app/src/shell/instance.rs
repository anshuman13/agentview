// One running copy: the first launch listens on a Unix socket in the data dir, a later launch asks it to raise its
// window and exits.

use std::io::{Read, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};

use super::link::Target;

pub const SOCKET: &str = "gpui.sock";

pub fn data_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("AGENTVIEW_DATA_DIR") {
        return PathBuf::from(dir);
    }
    let home = std::env::var_os("HOME").unwrap_or_default();
    PathBuf::from(home).join("Library/Application Support/no.pradhan.agentview")
}

// Raise requests, each with what a link asked for, or none.
pub type Raises = (
    async_channel::Sender<Option<Target>>,
    async_channel::Receiver<Option<Target>>,
);

// The raise channel of the first copy, None when another copy took the request.
pub fn claim(dir: &Path) -> Option<Raises> {
    let path = dir.join(SOCKET);
    if let Ok(mut other) = UnixStream::connect(&path) {
        let _ = other.write_all(b"raise\n");
        return None;
    }
    let _ = std::fs::create_dir_all(dir);
    let _ = std::fs::remove_file(&path);
    let (tx, rx) = async_channel::unbounded();
    let sender = tx.clone();
    match UnixListener::bind(&path) {
        Ok(listener) => {
            std::thread::Builder::new()
                .name("instance".into())
                .spawn(move || {
                    for mut conn in listener.incoming().flatten() {
                        let mut buf = [0u8; 16];
                        let _ = conn.read(&mut buf);
                        if tx.send_blocking(None).is_err() {
                            break;
                        }
                    }
                })
                .expect("instance thread");
        }
        Err(e) => log::warn!("single instance socket {}: {e}", path.display()),
    }
    Some((sender, rx))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_second_claim_raises_the_first() {
        let dir = std::env::temp_dir().join(format!("agentview-instance-{}", std::process::id()));
        let (_, first) = claim(&dir).expect("first copy");
        assert!(claim(&dir).is_none());
        assert_eq!(first.recv_blocking(), Ok(None));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
