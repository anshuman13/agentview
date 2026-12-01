# AgentView

Read the doc for the area before searching the code: `docs/architecture.md` (overview), `docs/features.md`,
`docs/design-system.md`, `docs/assistant.md` (Codex hub), `docs/macs.md` (phone, native app, other Macs).
Every change follows the code conventions in `docs/architecture.md`, section Code shape: layers call downward, server
calls go in the feature's API file, logic web and Android share changes on both sides, sizes are hints. A change that
varies by provider follows the Providers section of the same file.

## Map
- `server/src`: Bun/TS server on :7777. HTTP routes in `http/routes.ts`, chat host in `host/`, sessions in `session/`, agent tools in `agent/`.
- `web/src`: React web app (Vite). `app/` shell and store, `chat/`, `sessions/`, `codex/` (tasks, meetings, wiki), `workspace/` (files, git), `ops/`, `ui/` shared components, `styles/tokens.css` design tokens.
- `assistant/src`: Codex hub on :7790 (tasks, meetings, calendar import, jobs). Folders: `core` (db, sync, claude), `slack`, `calendar`, `meetings`, `wiki`, `jobs`, `routes`; `server.ts` is the entry. Tests use `bun test`.
- `shared/`: code used by all three. `protocol.ts` is the wire protocol, `tables.ts` the hub columns (a new column there must also go in `fixtures/tables.json` and in `SYNCED_FIELDS` in the Android `CodexRows.kt`; tests on both sides check them).
- `android/`: native Kotlin/Compose app. Code is in `android/app/src/main/kotlin/no/pradhan/agentview/nativeapp/`, in feature subpackages (`app`, `chat`, `sessions`, `codex` with `meetings`, `wiki`, `jobs`, `autopilot`, `workspace`, `ops`, `net`, `ui`; folder path matches the package). Only `MainActivity` and the manifest receivers stay in the root. Tests mirror the packages under `android/app/src/test/kotlin/...`. `ui/Tokens.kt` and `ui/Codicons.kt` are generated.
- `app/`: the Tauri desktop window app (macOS only). The phone app is `android/`.

## Checks
- Run `bun test` only from the repo root or a package folder (`server/`, `web/`, `shared/`, `assistant/`), e.g. `cd server && bun test src/http/routes.test.ts`. Only those folders have the bunfig that points tests at a temp home; from anywhere else tests delete live state in `~/.agentview`.
- Server, web, shared: `bun run test` from the root (`bun test --parallel`, about 3 s), and `bunx --bun tsc --noEmit -p .` in `server/`, `web/`, `assistant/`. The type checks skip test files.
- Tests use `bun:test`. Helpers for what its `vi` lacks (`setSystemTime`, `stubGlobal`, `stubEnv`, `waitFor`, `advanceTimersByTimeAsync`) are in `testing.ts`. `vi.mock` is not hoisted: mock first, then `await import` the module under test. A mock must export every name its importers use. Never create `expect(p).rejects` before the code that settles `p`: Bun blocks on it.
- Hub: `cd assistant && bun test`.
- Checks never leave chats on the live server: use the e2e stub or the emulator's readonly mode, and archive any chat a check had to create.
- Web UI: no click-flow tests; logic is unit tested in `bun run test`, and layout at 1280x800 and 390x844 in light and dark is `bun run e2e` (Playwright, system Chrome, Vite on :5199 against the stub in `web/e2e/stub.ts`; `E2E_PORT`/`STUB_PORT` move the ports).
- Android: `ANDROID_HOME=/opt/homebrew/share/android-commandlinetools android/build.sh` runs the unit tests and builds the minified release APK. Test the release build: R8 can strip classes the debug build keeps. `build.sh --fast` builds the debug APK in seconds for iterating; R8 is about 30 s of the release build. With a device serial, `build.sh <serial>` also installs and compiles it with speed-profile.
- Android screenshots: the unit tests check the chat screen against the PNGs in `android/app/src/test/screenshots`. After a deliberate UI change, re-record them with `cd android && JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home ./gradlew recordRoborazziDebug -Proborazzi.test.verify=false --tests '*ChatScreenshotTest'`, look at the images and commit them.
- Build tasks run only the checks their change touches: `bun run test` and the type checks always; `bun run e2e` only when web layout, CSS or components change; Android unit tests (`./gradlew testDebugUnitTest --tests ...` for the touched classes) only when `android/` changes, and the full `build.sh` only in a task that asks for it or the final all-checks task.

## Restarts
- Server: `curl -XPOST http://127.0.0.1:7777/api/restart`. When the host code changed, the host restarts only once no chat is busy (your own turn counts until it ends), so do it last; the answer's `waitingOn` lists what it waits for, it is cancelled after 30 min (`?timeout=<minutes>`), `DELETE` cancels it and `?force` restarts at once and ends running turns.
- Hub, after `assistant/` or `shared/` changes: `launchctl kickstart -k gui/$(id -u)/no.pradhan.assistant`.
- Web: Vite reloads on its own.

## Shell (zsh)
- Quote glob options: `grep -rn foo --include='*.ts'`. Unquoted, zsh fails with `no matches found` and the search looks empty.
- Call adb through a function, not a string variable:
  `a(){ /opt/homebrew/share/android-commandlinetools/platform-tools/adb -s emulator-5554 "$@"; }`.
- macOS `sed -i ''` has no GNU `a`/`i` one-liners; use the Edit tool or a python heredoc.

## Emulator checks
The emulator is off by default. Start it with `/opt/homebrew/share/android-commandlinetools/emulator/emulator -avd avn -no-window -no-audio &` and wait for `a wait-for-device`; stop it with `a emu kill` when the check is done.
`a reverse tcp:7777 tcp:7777`, then launch with
`a shell am start -n no.pradhan.agentview.native/no.pradhan.agentview.nativeapp.MainActivity --ez readonly true --es origin http://localhost:7777`.
`readonly` blocks every write to the live server. Screenshots: `a exec-out screencap -p > /tmp/x.png`, and check the file is not empty before reading it.
Reset any `wm size` or `wm density` change when done.

## Subagents
- Before starting any subagent, ask `curl -s 'http://127.0.0.1:7777/api/helpers?agents=<N>'`, where N is this chat plus the helpers it already has running; on Codex add `&provider=codex` (or `&chat=<session id>`) so the count uses that provider's limits. Start at most `helpers` more; 0 means work alone.
- The count comes from the last 15 minutes of measured 5-hour burn per agent on the asking provider, projected to the reset with a 90% target, and is 0 at the 95% weekly cap. With an hour and 30% left at a light burn it allows 2; early in a window at a heavy burn it allows none.
- Ask again before each new batch. Build runs get the same count in their round brief.
