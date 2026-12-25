# Mekk

Mekk runs coding agents (Claude Code, Codex, models through OpenRouter) and a personal assistant hub, with a
desktop app and an Android app. This file is the rule set for every agent working in this repo, whatever the
model. Read the doc for the area before searching the code (Docs, at the end).

## Map
- `server/src`: Bun/TS server on :7777. `http/` routes, `host/` the agent host, `session/` chat sessions and build
  runs, `agent/` one folder per provider plus `tools/`.
- `assistant/src`: the hub on :7790, entry `server.ts`.
- `shared/`: code all three use; `protocol.ts` is the wire protocol. A new column in `tables.ts` also goes in
  `shared/fixtures/tables.json` and `SYNCED_FIELDS` in Android `CodexRows.kt`.
- `android/`: native Kotlin/Compose app, feature packages under `app/src/main/kotlin/no/pradhan/agentview/nativeapp/`.
- `desktop/`: the native GPUI desktop app (Rust); `app/menubar` the menu bar app that runs the server.
- `scripts/`: start scripts, lint and git hooks. `scripts/apps.ts` opens, drives, retests,
  inspects and compares both apps (`docs/macs.md`).

## Checks
- **In a build:** Each finished piece of a task is checked with `bun run verify` and committed. In a Claude build Mekk
  does both, else the task does. It starts no app, emulator or test server and takes no pictures. The review tests a
  finished feature in the real apps and takes all its pictures in that run. What it finds is fixed and tested again,
  until nothing is wrong.
- **Outside a build:** run `bun run verify` once when the change is done. Take one picture if a screen changed.
- **While working:** a grep or one test file (`bun test <file>`) is enough. `bun run format` fixes formatting.
- **Before a push:** the full check, `bun run check`, with `bun run check:rust` when `desktop/` changed and
  `android/check.sh` when `android/` changed. The pre-push hook runs the first two.
- Run a test suite with `bun run test`, never a plain `bun test`: its tests need `--parallel`.
- Fix a new lint finding in the code. `lint-baseline.json` only shrinks (`bun scripts/lint.ts --update`).
- Take desktop pictures only with `bun scripts/shots.ts <screen>...`, and phone pictures on the emulator (`docs/macs.md`).
- A check never writes to the live server or hub: use unit tests, the stub (`scripts/stub/`) or the emulator's readonly
  mode.

## When to design first
- A new page, dialog or panel, or a layout with parts moved, added or removed, is shown as a design and approved before
  it is coded, in a build or not. It is done when the user has seen the built screen. When unsure, design first.
  A small change (a label, an icon, a colour, one more row) needs no design.
- Do not fill the page. Before you show a design, take out every part the user would not miss (`docs/design/principles.md`).

## When to write a test
Basic things get no test. Write one only when:
- the user reported a bug: the test fails first, then the fix makes it pass;
- a rule would break silently: parsers, prompts, queue order, limits, protocol shapes, guards;
- logic exists on Android and the desktop app: add a case to its `shared/fixtures/*.json` list, every suite runs it.

Wiring, copy text, markup and layout get none. Fix a flaky or slow test at its cause, or delete it.

## When to refactor
- Refactor the code the task touches. Anything wider is its own task.
- Split a file or function when it does two things; size alone is not a reason. A folder over 25 source files fails
  a test: split it by sub-feature, never by kind of file.
- A feature's data, hooks, views and CSS belong in its folder. UI is built from the shared
  pieces and tokens: `desktop/app/src/theme` and Android's `nativeapp/ui`.
- Delete dead code found in touched files. No abstraction with one caller, no new dependency for a few lines.
- Logic that Android and the desktop app both carry changes on both sides, in the same commit.

## Done
1. The change does what was asked, and its checks pass (Checks).
2. Docs that describe the changed behaviour are updated in the same commit.
3. In a build, it is committed and not pushed. Outside one: `git pull --rebase origin main`, rerun the checks if new
   commits came in, then push without asking.
4. The server or hub is restarted when its code changed (Restarts).

Say what is not done and why instead of calling it done.

## Time
Time matters as much as quality.
- A command that can take more than 10 seconds runs in the background, with a time limit, while you keep working. macOS
  has no `timeout` command. When it runs for minutes, find out why it is slow.
- Check early that a long run does what was asked (helpers started, right account and model, commits landing).
- In a build run the brief gives the number of helpers: use it and do not ask. Elsewhere, before starting helper
  agents, ask `curl -s 'http://127.0.0.1:7777/api/helpers?agents=<N>'` (N = this chat plus running helpers; add
  `&provider=codex` on Codex) and start at most `helpers` more.

## Disk
- Remove what you made once it is merged: worktrees, branches, test copies, build output in temp folders. A build's
  helper worktrees go by themselves after each task (`server/src/session/build/tidy.ts`).
- A worktree compiles Rust too, always through `./env.sh cargo` from `desktop/`: it shares `desktop/target` with the main
  checkout, so only the app itself is compiled again, and one compile runs at a time.
- Total writes wear an SSD, not the space in use. Do not run `cargo clean`: the next build writes everything again.
- `bun run check:rust` clears `desktop/target` above 15 GB, or above 8 GB when it is in memory (`docs/macs.md`, Macs).

## Commits
- Subject only: imperative, 50 characters or fewer, no trailing period, no body, no trailers. The `commit-msg` hook
  checks it, and the pre-push hook runs `bun run check` (`bun install` installs the hooks).
- Both apps show one version (`scripts/version.sh`); its last number rises with every commit. The push that finishes a
  spec raises the middle one in its own commit (`bun run bump minor`) and updates `README.md` where it no longer fits.
- No ticket ids in branches or titles.
- The repo is public: no employer or client names, colleagues, channels, internal systems, private addresses or work
  data in code, fixtures, docs or commits. The pre-commit hook checks added lines against a private list of names.

## Restarts
- Server: `curl -XPOST http://127.0.0.1:7777/api/restart` as the last step; it waits until no chat is busy. Never
  pass `?force`.
- Other Macs update only on a signal: `curl -XPOST 'http://127.0.0.1:7777/api/update?all=1'`, sent when the user asks.
- Hub, after `assistant/` or `shared/` changes: `launchctl kickstart -k gui/$(id -u)/no.pradhan.assistant`.

## Docs
- `docs/architecture.md`: processes, folders, Code shape, Providers, tests. Read before a structural change.
- `docs/features.md`: index of `docs/features/<area>.md`, what each feature does.
- `docs/design-system.md` and `docs/design/`: components, patterns, layout, voice. Read before UI work.
- `docs/assistant.md`: the hub. `docs/macs.md`: phone app, Android checks, other Macs.
- `docs/decisions.md`: lasting choices. Add a line when you make one.
- `docs/drift.md`: the weekly docs drift check, for any model.
