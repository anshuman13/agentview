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
- `scripts/`: start scripts, lint and git hooks.

## Checks
- When a change is done, run `bun run verify` once, and again only after a fix. Take one contact sheet if a screen changed.
  After a merge, run `bun run verify` on the merged result. The full check runs once at the end of a build and before a push.
- `bun run verify` picks the checks from the changed files (`docs/macs.md`, Checking a change). `bun run format` fixes
  formatting. While still working, a grep or one test file is enough.
- The full check is `bun run check` (format, lint against `lint-baseline.json`, type checks, all unit tests), with
  `bun run check:rust` when `desktop/` changed and `android/check.sh` when `android/` changed. The pre-push hook runs the
  first two. `check:rust` needs `cargo-deny` (`brew install cargo-deny`); `desktop/env.sh` uses `sccache` when installed.
- Run the unit tests with `bun run test` from the root or `server/`, `assistant/` (`bun test <file>` for one file). It
  adds `--parallel`: a plain `bun test` fails 13 tests in `server/`, because frozen `agent/claude/sessions` and
  `session/build` tests still leak state into later files. A plain run passes in `shared/` and `assistant/`.
  Elsewhere tests would use live state in `~/.mekk`, so any test that loads `shared/node/json.ts` refuses to run.
- A lint finding above the baseline is fixed in the code. The baseline only shrinks: `bun scripts/lint.ts --update`
  after fixing old findings.
- Desktop app behaviour is tested in the real app through its test bridge (`bun scripts/desktop.ts`, see
  `docs/macs.md`), not in Chrome.
- Desktop pictures come only from `bun scripts/shots.ts <screen>... [--steps "..."] [--before <commit>]`: one contact sheet
  in light and dark within seconds. Look at it once per change; no own scripts, sleeps or guessed click points.
- Phone pictures come from the emulator (`docs/macs.md`, Android checks). No test compares pictures.
- A check never writes to the live server or hub and never leaves a chat on it: use unit tests, the stub (`scripts/stub/`) or the
  emulator's readonly mode.

## When to design first
- A new page, dialog or panel, or a layout with parts moved, added or removed, is shown as a design and approved before
  it is coded, in a build or not. It is done when the user has seen the built screen. When unsure, design first.
  A small change (a label, an icon, a colour, one more row) needs no design.
- Do not fill the page. Before you show a design, take out every part the user would not miss (`docs/design/principles.md`).

## When to write a test
A small visible fix is the change, one `verify` and one picture. Write a test only when:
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
2. `bun run verify` passes; before a push, the full check.
3. Docs that describe the changed behaviour are updated in the same commit.
4. The work is committed, one change per commit.
5. Outside a build run: `git pull --rebase origin main`, rerun the checks if new commits came in, then push without
   asking. In a build run: commit without pushing; the full check is the build's last step.
6. The server or hub is restarted when its code changed (Restarts).

Say what is not done and why instead of calling it done.

## Time
Time matters as much as quality.
- Law: a command that can take more than 10 seconds runs in the background, with a time limit, while you keep working.
  This covers builds, full checks, installs, pushes, waits and work on another Mac. Never hold the chat for it.
- A command that runs for minutes is a problem to look at: find why it is slow, narrow it, or run it in the
  background and keep working. Give anything that can hang a time limit; macOS has no `timeout` command.
- Check early that a long run does what was asked (helpers started, right account and model, commits landing).
- In a build run the brief gives the number of helpers: use it and do not ask. Elsewhere, before starting helper
  agents, ask `curl -s 'http://127.0.0.1:7777/api/helpers?agents=<N>'` (N = this chat plus running helpers; add
  `&provider=codex` on Codex) and start at most `helpers` more.

## Disk
- Remove what you made once it is merged: worktrees, branches, test copies, build output in temp folders. A build's
  helper worktrees go by themselves after each task (`server/src/session/build/tidy.ts`).
- Only the main checkout compiles Rust. In a worktree run no `cargo`, `bun run check:rust` or `scripts/shots.ts`, and no
  `bun run verify` that lists them (`--list`): run its other checks, commit, and check the Rust after the merge.
- Total writes wear an SSD, not the space in use. Do not run `cargo clean`: the next build writes everything again.
- `bun run check:rust` clears `desktop/target` above 15 GB, or above 8 GB when it is in memory (`docs/macs.md`, Macs).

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
- Other Macs update only on a signal: `curl -XPOST 'http://127.0.0.1:7777/api/update?all=1'`, sent when the user asks.
- Hub, after `assistant/` or `shared/` changes: `launchctl kickstart -k gui/$(id -u)/no.pradhan.assistant`.

## Docs
- `docs/architecture.md`: processes, folders, Code shape, Providers, tests. Read before a structural change.
- `docs/features.md`: index of `docs/features/<area>.md`, what each feature does.
- `docs/design-system.md` and `docs/design/`: components, patterns, layout, voice. Read before UI work.
- `docs/assistant.md`: the hub. `docs/macs.md`: phone app, Android checks, other Macs.
- `docs/decisions.md`: lasting choices. Add a line when you make one.
- `docs/drift.md`: the weekly docs drift check, for any model.
