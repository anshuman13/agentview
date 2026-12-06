# AgentView

Read the doc for the area before searching the code: `docs/architecture.md` (overview, Code shape, Providers, tests),
`docs/features.md`, `docs/design-system.md`, `docs/assistant.md` (Codex hub), `docs/macs.md` (phone app, Android checks, other Macs).

## Map
- `server/src`: Bun/TS server on :7777 (`http/routes.ts`, `host/`, `session/`, `agent/`).
- `web/src`: React web app (Vite); shared components in `ui/`, tokens in `styles/tokens.css`.
- `assistant/src`: Codex hub on :7790, entry `server.ts`.
- `shared/`: code all three use; `protocol.ts` is the wire protocol. A new column in `tables.ts` also goes in
  `shared/fixtures/tables.json` and `SYNCED_FIELDS` in Android `CodexRows.kt`.
- `android/`: native Kotlin/Compose app, feature packages under `app/src/main/kotlin/no/pradhan/agentview/nativeapp/`.
- `app/`: the Tauri desktop window app.

## Checks
- Run `bun test` only from the root or `server/`, `web/`, `shared/`, `assistant/`: elsewhere tests delete live state in `~/.agentview`.
- Always: `bun run check` from the root (format, lint against `lint-baseline.json`, type checks, all unit tests). `bun run format` fixes formatting.
- A lint finding above the baseline is fixed in the code; the baseline only shrinks (`bun scripts/lint.ts --update` after a fix). New and changed functions stay at a complexity of 15 or less.
- `bun run e2e` (layout and screenshots, WebKit) only when web layout, CSS or components change; Android tests only when `android/` changes; `bun run check:rust` (format, clippy, tests) only when `app/src-tauri` changes.
- Checks never leave chats on the live server: use the e2e stub or the emulator's readonly mode.

## Time
Time matters as much as quality: never waste it.
- Use the cheapest check that proves the change: a grep, one unit test, one e2e file or one screenshot. The full suites run once before the push, not after every edit.
- A tool call over 2 minutes is a problem to fix, not to wait out: find why it is slow, narrow it or run it in the background and keep working. Regular calls over 2 minutes mean the workflow is wrong; say so and change it.
- Write a test only for a bug the user reported or a rule that breaks silently; a flaky or slow test is fixed at its cause or deleted.
- Check early that a long run does what was asked (helpers started, right account and model, commits landing) instead of finding out at the end.

## Restarts
- Server: `curl -XPOST http://127.0.0.1:7777/api/restart` last; it waits until no chat is busy.
- Hub, after `assistant/` or `shared/` changes: `launchctl kickstart -k gui/$(id -u)/no.pradhan.assistant`.

## Subagents
Before starting any, ask `curl -s 'http://127.0.0.1:7777/api/helpers?agents=<N>'` (N = this chat plus running helpers;
add `&provider=codex` on Codex) and start at most `helpers` more.
