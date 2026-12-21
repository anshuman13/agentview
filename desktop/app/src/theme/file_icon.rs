// Coloured file and folder icons as in the web app's FileIcon: the file-icons palette, its brand glyphs
// (`fileicons/`) and the matching codicon elsewhere.
use gpui_kit::*;

const BLUE: u32 = 0x6a9fb5;
const LIGHT_BLUE: u32 = 0x9dc0ce;
const DARK_BLUE: u32 = 0x46788d;
const YELLOW: u32 = 0xf4bf75;
const DARK_YELLOW: u32 = 0xee9e2e;
const ORANGE: u32 = 0xd28445;
const LIGHT_ORANGE: u32 = 0xe1ad83;
const DARK_ORANGE: u32 = 0xa35f27;
const RED: u32 = 0xac4142;
const LIGHT_RED: u32 = 0xc97071;
const GREEN: u32 = 0x90a959;
const LIGHT_GREEN: u32 = 0xb2c38b;
const CYAN: u32 = 0x75b5aa;
const DARK_CYAN: u32 = 0x4d9085;
const PURPLE: u32 = 0xaa759f;
const DARK_PURPLE: u32 = 0x825078;
const MAROON: u32 = 0x8f5536;
const PINK: u32 = 0xff4ddb;
const GREY: u32 = 0x9da5b4;

// A glyph under fileicons/ or a codicon name, and its colour.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Glyph(&'static str, u32),
    Icon(&'static str, u32),
}

const BY_NAME: &[(&str, Kind)] = &[
    ("package.json", Kind::Glyph("npm", RED)),
    ("package-lock.json", Kind::Glyph("npm", RED)),
    ("yarn.lock", Kind::Glyph("yarn", BLUE)),
    ("pnpm-lock.yaml", Kind::Icon("lock", ORANGE)),
    ("bun.lock", Kind::Icon("lock", ORANGE)),
    ("bun.lockb", Kind::Icon("lock", ORANGE)),
    ("cargo.toml", Kind::Icon("package", LIGHT_ORANGE)),
    ("cargo.lock", Kind::Icon("package", DARK_ORANGE)),
    ("poetry.lock", Kind::Icon("lock", BLUE)),
    ("uv.lock", Kind::Icon("lock", BLUE)),
    ("go.sum", Kind::Icon("lock", BLUE)),
    ("go.mod", Kind::Glyph("go", DARK_BLUE)),
    ("dockerfile", Kind::Icon("package", DARK_BLUE)),
    ("makefile", Kind::Icon("checklist", YELLOW)),
    ("license", Kind::Icon("law", BLUE)),
    ("gradlew", Kind::Glyph("gradle", DARK_PURPLE)),
    (".gitignore", Kind::Icon("git-commit", RED)),
    (".gitattributes", Kind::Icon("git-commit", RED)),
    (".gitmodules", Kind::Icon("git-commit", RED)),
    (".editorconfig", Kind::Glyph("editorconfig", GREY)),
    (".npmrc", Kind::Glyph("npm", RED)),
    (".nvmrc", Kind::Glyph("config", GREEN)),
    (".prettierrc", Kind::Glyph("config", PURPLE)),
    (".eslintrc", Kind::Glyph("config", PURPLE)),
    ("vite.config", Kind::Glyph("vite", YELLOW)),
    ("vitest.config", Kind::Glyph("vite", GREEN)),
];

// Name suffixes in the web app's order; the first match wins.
const BY_EXT: &[(&[&str], Kind)] = &[
    (
        &[".test.ts", ".spec.ts", ".test.tsx", ".spec.tsx"],
        Kind::Glyph("test-ts", BLUE),
    ),
    (&[".tsx"], Kind::Glyph("tsx", LIGHT_BLUE)),
    (&[".ts"], Kind::Glyph("ts", BLUE)),
    (&[".jsx"], Kind::Glyph("jsx", BLUE)),
    (&[".js", ".mjs", ".cjs"], Kind::Glyph("js", YELLOW)),
    (&[".json", ".jsonc", ".json5", ".jsonl"], Kind::Glyph("json", CYAN)),
    (&[".css"], Kind::Glyph("css", BLUE)),
    (&[".scss", ".sass", ".less"], Kind::Glyph("css", PINK)),
    (&[".html", ".htm"], Kind::Glyph("html", ORANGE)),
    (&[".vue", ".svelte", ".astro"], Kind::Icon("code", LIGHT_GREEN)),
    (&[".py"], Kind::Glyph("python", DARK_BLUE)),
    (&[".go"], Kind::Glyph("go", BLUE)),
    (&[".rs"], Kind::Icon("file-code", MAROON)),
    (&[".swift"], Kind::Icon("file-code", ORANGE)),
    (&[".kts"], Kind::Glyph("kotlin", ORANGE)),
    (&[".kt"], Kind::Glyph("kotlin", DARK_BLUE)),
    (&[".java"], Kind::Glyph("java", PURPLE)),
    (&[".c", ".h"], Kind::Glyph("c", BLUE)),
    (&[".cs"], Kind::Glyph("csharp", BLUE)),
    (&[".cc", ".cpp", ".hpp", ".rb"], Kind::Icon("file-code", RED)),
    (&[".sh", ".bash", ".zsh", ".fish"], Kind::Glyph("terminal", PURPLE)),
    (&[".bat", ".ps1"], Kind::Glyph("terminal", BLUE)),
    (&[".yaml", ".yml"], Kind::Glyph("yaml", RED)),
    (&[".toml"], Kind::Glyph("toml", GREEN)),
    (&[".ini", ".cfg", ".conf"], Kind::Glyph("config", YELLOW)),
    (&[".properties"], Kind::Glyph("config", PURPLE)),
    (&[".gradle"], Kind::Glyph("gradle", BLUE)),
    (&[".sql"], Kind::Glyph("sql", ORANGE)),
    (&[".db", ".sqlite", ".sqlite3"], Kind::Glyph("sqlite", PURPLE)),
    (&[".svg"], Kind::Glyph("svg", DARK_YELLOW)),
    (
        &[".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp", ".avif"],
        Kind::Icon("file-media", ORANGE),
    ),
    (&[".mp4", ".mov", ".webm"], Kind::Icon("device-camera-video", DARK_BLUE)),
    (&[".woff", ".woff2", ".ttf", ".otf"], Kind::Glyph("font", DARK_BLUE)),
    (&[".pdf"], Kind::Icon("file-pdf", RED)),
    (
        &[".zip", ".tar", ".gz", ".tgz", ".bz2", ".7z", ".rar", ".apk"],
        Kind::Icon("file-zip", DARK_BLUE),
    ),
    (&[".lock", ".lockb"], Kind::Icon("lock", ORANGE)),
    (&[".patch"], Kind::Glyph("patch", GREEN)),
    (&[".diff"], Kind::Glyph("diff", ORANGE)),
    (&[".txt", ".log"], Kind::Icon("file", BLUE)),
    (&[".csv"], Kind::Icon("graph", LIGHT_RED)),
    (
        &[".xml", ".plist", ".graphql", ".gql", ".prisma", ".proto"],
        Kind::Icon("code", DARK_CYAN),
    ),
];

pub fn kind_of(name: &str) -> Kind {
    let base = name.rsplit('/').next().unwrap_or(name).to_lowercase();
    let stem = base.rsplit_once('.').map_or(base.as_str(), |(s, _)| s);
    let named = |n: &str| BY_NAME.iter().find(|(k, _)| *k == n).map(|(_, kind)| *kind);
    if let Some(k) = named(&base).or_else(|| named(stem)) {
        return k;
    }
    if base == "readme.md" || base == "readme.mdx" {
        return Kind::Icon("book", BLUE);
    }
    if base.ends_with(".md") || base.ends_with(".mdx") {
        return Kind::Icon("markdown", BLUE);
    }
    if base == ".env" || base.starts_with(".env.") || base.contains(".env.") || base.ends_with(".env") {
        return Kind::Glyph("config", YELLOW);
    }
    BY_EXT
        .iter()
        .find(|(exts, _)| exts.iter().any(|e| base.ends_with(e)))
        .map_or(Kind::Icon("file", GREY), |(_, k)| *k)
}

pub fn folder_color(name: &str) -> u32 {
    let n = name.to_lowercase();
    let any = |list: &[&str]| list.contains(&n.as_str());
    if any(&[".git", ".github", ".husky"]) {
        RED
    } else if n == "node_modules" {
        GREEN
    } else if any(&["doc", "docs", "wiki"]) {
        YELLOW
    } else if any(&["test", "tests", "__tests__", "e2e", "spec", "specs", "fixtures"]) {
        LIGHT_RED
    } else if any(&["script", "scripts", "bin", "tools"]) {
        PURPLE
    } else if any(&[
        "assets", "image", "images", "icon", "icons", "img", "public", "static", "media", "res",
    ]) {
        ORANGE
    } else if any(&["style", "styles", "css", "theme", "themes"]) {
        PINK
    } else if any(&["dist", "build", "out", "target", "coverage", "gen", "generated"]) {
        MAROON
    } else if n.starts_with('.') || any(&["config", "settings"]) {
        DARK_CYAN
    } else if any(&["android", "ios", "app"]) {
        GREEN
    } else if any(&["server", "api", "http", "host"]) {
        PURPLE
    } else if any(&["shared", "lib", "common", "packages", "data", "db", "migrations"]) {
        CYAN
    } else {
        BLUE
    }
}

// The 16px icon for a file, or a folder (open or shut).
pub fn icon(name: &str, dir: bool, open: bool) -> Svg {
    let (path, color): (SharedString, u32) = if dir {
        let f = if open { "folder-open" } else { "folder" };
        (format!("fileicons/{f}.svg").into(), folder_color(name))
    } else {
        match kind_of(name) {
            Kind::Glyph(g, c) => (format!("fileicons/{g}.svg").into(), c),
            Kind::Icon(i, c) => (super::icons::path(i), c),
        }
    };
    svg().path(path).size(px(16.)).flex_none().text_color(rgb(color))
}

#[cfg(test)]
mod tests {
    use super::{BLUE, DARK_CYAN, GREY, Kind, MAROON, RED, YELLOW, folder_color, kind_of};

    #[test]
    fn picks_by_name_then_suffix() {
        assert_eq!(kind_of("web/package.json"), Kind::Glyph("npm", RED));
        assert_eq!(kind_of("a/b.test.ts"), Kind::Glyph("test-ts", BLUE));
        assert_eq!(kind_of("README.md"), Kind::Icon("book", BLUE));
        assert_eq!(kind_of("vite.config.ts"), Kind::Glyph("vite", YELLOW));
        assert_eq!(kind_of("main.rs"), Kind::Icon("file-code", MAROON));
        assert_eq!(kind_of("noext"), Kind::Icon("file", GREY));
        assert_eq!(folder_color("docs"), YELLOW);
        assert_eq!(folder_color(".claude"), DARK_CYAN);
        assert_eq!(folder_color("web"), BLUE);
    }
}
