// The recent searches and opened rows, kept in one file that Search and Tasks share.
use std::path::{Path, PathBuf};

use gpui_kit::Context;

use super::rules::{Recent, parse_recent, remember, render_recent};

const FILE: &str = "gpui-search.json";

pub struct Recents {
    path: PathBuf,
    pub list: Recent,
}

impl Recents {
    pub fn open(dir: &Path) -> Self {
        let path = dir.join(FILE);
        let list = parse_recent(&std::fs::read_to_string(&path).unwrap_or_default());
        Self { path, list }
    }

    fn change(&mut self, f: impl FnOnce(&mut Recent), cx: &mut Context<Self>) {
        f(&mut self.list);
        let tmp = self.path.with_extension("tmp");
        if std::fs::write(&tmp, render_recent(&self.list)).is_ok() {
            let _ = std::fs::rename(&tmp, &self.path);
        }
        cx.notify();
    }

    pub fn searched(&mut self, query: &str, cx: &mut Context<Self>) {
        self.change(|r| r.queries = remember(&r.queries, query), cx);
    }

    // `key` is "<kind>:<profile>:<id>".
    pub fn opened(&mut self, query: &str, key: &str, cx: &mut Context<Self>) {
        self.change(
            |r| {
                r.queries = remember(&r.queries, query);
                r.opened = remember(&r.opened, key);
            },
            cx,
        );
    }

    pub fn clear(&mut self, queries: bool, cx: &mut Context<Self>) {
        self.change(
            |r| {
                if queries {
                    r.queries.clear();
                } else {
                    r.opened.clear();
                }
            },
            cx,
        );
    }
}
