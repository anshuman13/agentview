// A plain sentence for a command the agent gave no description, as the phone words it (`CommandLabel.kt`). Both run the
// command cases of `shared/fixtures/step-label.json`.
const SETUP: [&str; 7] = ["cd", "export", "set", "source", ".", "true", "sleep"];
const READERS: [&str; 7] = ["cat", "head", "tail", "less", "sed", "wc", "jq"];
const RUNNERS: [&str; 6] = ["bun", "npm", "yarn", "pnpm", "bunx", "npx"];

fn git(sub: &str) -> String {
    match sub {
        "status" => "Checked git status",
        "diff" => "Looked at the changes",
        "log" => "Looked at the git history",
        "show" => "Looked at a commit",
        "add" => "Staged changes",
        "commit" => "Committed changes",
        "push" => "Pushed to the remote",
        "pull" => "Pulled from the remote",
        "fetch" => "Fetched from the remote",
        "checkout" | "switch" => "Switched branch",
        "branch" => "Listed branches",
        "stash" => "Stashed changes",
        "rebase" => "Rebased the branch",
        "worktree" => "Managed worktrees",
        _ => return format!("Ran git {sub}").trim_end().to_owned(),
    }
    .to_owned()
}

fn base(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

fn unquote(s: &str) -> &str {
    let s = s.strip_prefix('"').unwrap_or(s);
    let s = s.strip_prefix('\'').unwrap_or(s);
    let s = s.strip_suffix('"').unwrap_or(s);
    s.strip_suffix('\'').unwrap_or(s)
}

fn or<'a>(s: &'a str, empty: &'a str) -> &'a str {
    if s.is_empty() { empty } else { s }
}

// `A=1` before a command, or alone.
fn assigns(word: &str) -> bool {
    word.split_once('=')
        .is_some_and(|(name, _)| !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'))
}

// The words of the first command that says what the step does: setup steps are skipped, and `date` when more follows.
fn first_command(cmd: &str) -> Vec<&str> {
    let parts: Vec<Vec<&str>> = cmd
        .split("&&")
        .flat_map(|part| part.split([';', '|', '\n']))
        .map(|part| part.split_whitespace().skip_while(|w| assigns(w)).collect::<Vec<_>>())
        .filter(|words| words.first().is_some_and(|w| !SETUP.contains(w)))
        .collect();
    let at = parts.iter().position(|words| words[0] != "date").unwrap_or(0);
    parts.into_iter().nth(at).unwrap_or_default()
}

fn run(args: &[&str]) -> String {
    match args {
        ["test", ..] | ["run", "test", ..] => "Ran the tests".into(),
        ["run", script, ..] => format!("Ran {script}"),
        ["install" | "i" | "add", ..] => "Installed packages".into(),
        _ => format!("Ran {}", or(base(args.first().unwrap_or(&"")), "a script")),
    }
}

fn curl(rest: &[&str]) -> String {
    let url = rest
        .iter()
        .find_map(|w| {
            let w = unquote(w);
            w.strip_prefix("http://").or_else(|| w.strip_prefix("https://"))
        })
        .unwrap_or_default();
    format!("Called {}", or(url.split('?').next().unwrap_or_default(), "a URL"))
}

pub fn command_label(cmd: &str) -> String {
    let words = first_command(cmd);
    let (first, rest) = words.split_first().unwrap_or((&"", &[]));
    let args: Vec<&str> = rest.iter().copied().filter(|w| !w.starts_with('-')).collect();
    let sub = args.first().copied().unwrap_or_default();
    match base(first) {
        "ls" | "find" => "Listed files".into(),
        "mkdir" => "Made a folder".into(),
        "rm" => {
            let names: Vec<&str> = args.iter().map(|a| base(a)).collect();
            format!("Deleted {}", or(&names.join(", "), "files"))
        }
        "mv" => format!("Moved {}", if args.is_empty() { "files" } else { base(sub) }),
        "cp" => format!("Copied {}", if args.is_empty() { "files" } else { base(sub) }),
        "git" => git(sub),
        name if READERS.contains(&name) && !args.is_empty() => {
            format!("Read {}", base(unquote(args[args.len() - 1])))
        }
        "grep" | "rg" => format!("Searched for \"{}\"", unquote(sub)),
        "curl" => curl(rest),
        name if RUNNERS.contains(&name) => run(&args),
        name => format!("Ran {}", or(name, "a command")),
    }
}

#[cfg(test)]
mod tests {
    use super::super::step_label;
    use serde_json::Value;

    #[test]
    fn command_cases() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/step-label.json");
        let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in cases.iter().filter(|c| c["tool"] == "Read") {
            let got = step_label("Read", &c["input"], "", c["cwd"].as_str().unwrap()).1;
            assert_eq!(got, c["object"].as_str().unwrap(), "{}", c["name"]);
        }
        let commands: Vec<&Value> = cases.iter().filter(|c| c["tool"] == "Bash").collect();
        assert!(!commands.is_empty());
        let mut wrong = Vec::new();
        for c in commands {
            let s = |k: &str| c[k].as_str().unwrap();
            let want = ("Bash".to_owned(), format!("{} {}", s("verb"), s("object")));
            let got = step_label("Bash", &c["input"], "", s("cwd"));
            if got != want {
                wrong.push(format!("{}: {:?}, want {:?}", s("name"), got.1, want.1));
            }
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }
}
