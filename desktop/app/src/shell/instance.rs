// One running copy: the first launch listens on a Unix socket in the data dir, a later launch asks it to raise its
// window and exits.

use std::io::{Read, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};

pub const SOCKET: &str = "gpui.sock";

pub fn data_dir() -> PathBuf {
    let home = std::env::var_os("HOME").unwrap_or_default();
    PathBuf::from(home).join("Library/Application Support/no.pradhan.agentview")
}

// The receiver of raise requests for the first copy, None when another copy took the request.
pub fn claim(dir: &Path) -> Option<async_channel::Receiver<()>> {
    let path = dir.join(SOCKET);
    if let Ok(mut other) = UnixStream::connect(&path) {
        let _ = other.write_all(b"raise\n");
        return None;
    }
    let _ = std::fs::create_dir_all(dir);
    let _ = std::fs::remove_file(&path);
    let (tx, rx) = async_channel::unbounded();
    match UnixListener::bind(&path) {
        Ok(listener) => {
            std::thread::Builder::new()
                .name("instance".into())
                .spawn(move || {
                    for mut conn in listener.incoming().flatten() {
                        let mut buf = [0u8; 16];
                        let _ = conn.read(&mut buf);
                        if tx.send_blocking(()).is_err() {
                            break;
                        }
                    }
                })
                .expect("instance thread");
        }
        Err(e) => log::warn!("single instance socket {}: {e}", path.display()),
    }
    Some(rx)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_second_claim_raises_the_first() {
        let dir = std::env::temp_dir().join(format!("agentview-instance-{}", std::process::id()));
        let first = claim(&dir).expect("first copy");
        assert!(claim(&dir).is_none());
        assert_eq!(first.recv_blocking(), Ok(()));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
