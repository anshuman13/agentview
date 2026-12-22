# AgentView

AgentView runs coding agents (Claude Code, Codex, models through OpenRouter) and a personal assistant hub, with a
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
- `scripts/`: start scripts, lint and git hooks.

## Checks
- `bun run check` from the root: format, lint against `lint-baseline.json`, type checks, all unit tests.
  `bun run format` fixes formatting. Run it once before a push, not after every edit.
- While working, run the cheapest check that proves the change: a grep, one test file, one screenshot.
- Run the unit tests with `bun run test` from the root or `server/`, `assistant/` (`bun test <file>` for one file). It
  adds `--parallel`: a plain `bun test` fails 13 tests in `server/`, because frozen `agent/claude/sessions` and
  `session/build` tests still leak state into later files. A plain run passes in `shared/` and `assistant/`.
  Elsewhere tests would use live state in `~/.agentview`, so any test that loads `shared/node/json.ts` refuses to run.
- A lint finding above the baseline is fixed in the code. The baseline only shrinks: `bun scripts/lint.ts --update`
  after fixing old findings.
- `android/check.sh` (detekt and unit tests) only when `android/` changes. `bun run check:rust` only when `desktop/` changes (the pre-push hook runs it then); it needs `cargo-deny` (`brew install cargo-deny`); `desktop/env.sh` uses `sccache` when installed, so a clean build reuses cached crates.
- Desktop app behaviour is tested in the real app through its test bridge (`bun scripts/desktop.ts`, see
  `docs/macs.md`), not in Chrome.
- Pictures: `bun scripts/shots.ts <screen>... [--steps "..."] [--before <commit>]` gives one sheet in light and dark
  within seconds. Look at one sheet once per change; no own scripts, sleeps or guessed click points. On the phone use the
  Roborazzi pictures, and the emulator only for gestures, the keyboard and system dialogs.
- A check never writes to the live server or hub and never leaves a chat on it: use unit tests, the stub (`scripts/stub/`) or the
  emulator's readonly mode.

## When to write a test
Write one when:
- the user reported a bug: the test fails first, then the fix makes it pass;
- a rule would break silently: parsers, prompts, queue order, limits, protocol shapes, guards;
- logic exists on Android and the desktop app: add a case to its `shared/fixtures/*.json` list, every suite runs it.

Do not write a test for wiring, copy text, markup, or layout one screenshot shows. A spec's acceptance criterion is
met by a test from the list above or by a named check (a command, a grep, a screenshot). A flaky or slow test is fixed
at its cause or deleted.

## When to refactor
- Refactor the code the task touches, in its own commit. Anything wider is its own task.
- Split a file or function when it does two things; size alone is not a reason. A folder over 25 source files fails
  a test: split it by sub-feature, never by kind of file.
- A feature's data, hooks, views and CSS belong in its folder. UI is built from the shared
  pieces and tokens: `desktop/app/src/theme` and Android's `nativeapp/ui`.
- Delete dead code found in touched files. No abstraction with one caller, no new dependency for a few lines.
- Logic that Android and the desktop app both carry changes on both sides, in the same commit.

## Done
A task is done when all of these hold:
1. The change does what was asked, shown by the cheapest check that proves it.
2. `bun run check` passes, and Android or Rust checks pass where their rule above applies.
3. Docs that describe the changed behaviour are updated in the same commit.
4. The work is committed, one change per commit.
5. Outside a build run: `git pull --rebase origin main`, rerun the checks if new commits came in, then push without
   asking. In a build run: commit without pushing.
6. The server or hub is restarted when its code changed (Restarts).

Say what is not done and why instead of calling it done.

## Time
Time matters as much as quality.
- Law: a command that can take more than 10 seconds runs in the background, with a time limit, while you keep working.
  This covers builds, full checks, installs, pushes, waits and work on another Mac. Never hold the chat for it.
- A command that runs for minutes is a problem to look at: find why it is slow, narrow it, or run it in the
  background and keep working. Give anything that can hang a time limit; macOS has no `timeout` command.
- Check early that a long run does what was asked (helpers started, right account and model, commits landing).
- Before starting helper agents, ask `curl -s 'http://127.0.0.1:7777/api/helpers?agents=<N>'` (N = this chat plus
  running helpers; add `&provider=codex` on Codex) and start at most `helpers` more.

## Disk
- Remove what you made once it is merged: worktrees, branches, test copies, build output in temp folders. A build's
  helper worktrees go by themselves after each task (`server/src/session/build/tidy.ts`).
- A helper that does not change `desktop/` does not compile it: one Rust build output is gigabytes per worktree.
- `bun run check:rust` clears `desktop/target` above 15 GB.

## Commits
- Subject only: imperative, 50 characters or fewer, no trailing period, no body, no trailers. The `commit-msg` hook
  checks it, and the pre-push hook runs `bun run check` (`bun install` installs the hooks).
- Both apps show one version (`scripts/version.sh`); its last number rises with every commit. The push that finishes a
  spec raises the middle one in its own commit (`bun run bump minor`) and updates `README.md` where it no longer fits.
- Small commits, one change each. No ticket ids in branches or titles.
- The repo is public: no employer or client names, colleagues, channels, internal systems, private addresses or work
  data in code, fixtures, docs or commits. The pre-commit hook checks added lines against a private list of names.

## Restarts
- Server: `curl -XPOST http://127.0.0.1:7777/api/restart` as the last step; it waits until no chat is busy. Never
  pass `?force`.
- Hub, after `assistant/` or `shared/` changes: `launchctl kickstart -k gui/$(id -u)/no.pradhan.assistant`.

## Docs
- `docs/architecture.md`: processes, folders, Code shape, Providers, tests. Read before a structural change.
- `docs/features.md`: index of `docs/features/<area>.md`, what each feature does.
- `docs/design-system.md` and `docs/design/`: components, patterns, layout, voice. Read before UI work.
- `docs/assistant.md`: the hub. `docs/macs.md`: phone app, Android checks, other Macs.
- `docs/decisions.md`: lasting choices. Add a line when you make one.
- `docs/drift.md`: the weekly docs drift check, for any model.
