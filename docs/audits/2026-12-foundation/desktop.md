# Desktop findings

Scope: read end to end, the Tauri window app (`app/src-tauri/src/lib.rs`, `assistant.rs`, `main.rs`, `build.rs`,
`tauri.conf.json`, `capabilities/default.json`, `Info.plist`, `Cargo.toml`, `Cargo.lock`, `app/package.json`,
`app/env.sh`), the menu bar app that runs the server (`app/menubar/AgentViewBar.swift`) with the script that builds and
installs it (`scripts/start.sh`), the desktop update flow (`server/src/integrations/selfUpdate.ts`, its route in
`server/src/http/openRoutes.ts:498`, the status bar item in `web/src/app/shell/statusbar/appUpdate.ts`), and the pieces
of the web app that only the desktop window reaches (`web/src/app/api.ts`, `store/bootLogic.ts`, `store/handlers.ts`,
`store/stream.ts`, `app/runtime/tauri.ts`, `app/shell/TitleBar.tsx`). Read alongside them, for the restart and
shutdown paths the two apps drive: `server/src/index.ts`, `server/src/host/client.ts`, `server/src/host/main.ts`,
`server/src/integrations/notify.ts`, `scripts/serve.sh` and `web/vite.config.ts`. Left out: the hub SQLCipher store in
`assistant.rs`, which has its own unit tests and whose data loss case is covered by the data safety area; the web app's
own layout and components (area 4); the authentication of `POST /api/update` and of the open routes in general (area
8); and the Android app (area 5). Nothing was built, signed, notarised or run: both apps were read, not executed, and
no process on :7777 or :7790 was contacted. Findings that overlap another area reference it by id rather than
repeating it. A research helper wrote the first draft; the lead checked every `confirmed` claim against the code on
main at 8123627f1, corrected line numbers, and ran the read-only measurements below. No build was run: a desktop build
writes `web/dist`, which the live server serves (DESK-05).

Machine: Mac16,8, Apple M4 Pro, 48 GB, macOS 27.0.1, Bun 1.4.5.

## Measurements

Rows marked "not measured" need a real `bun run --cwd app build` or a launched app, which this run does not do on the
live Mac.

| What | Number | Command | Notes |
| --- | --- | --- | --- |
| Desktop app build wall time | not measured | `time (cd app && bun run build)` | sets the window in DESK-01 and DESK-02 |
| How long `web/dist` is incomplete during that build | not measured | `(cd app && bun run build) & while :; do curl -so /dev/null -w '%{http_code}\n' http://127.0.0.1:7777/; sleep 1; done` | DESK-05 |
| Signature of the installed app | `Signature=adhoc`, no Authority, Identifier `agentview-<hash>` | `codesign -dv --verbose=2 /Applications/AgentView.app` | this Mac has no `AgentView Local` identity in use (DESK-16) |
| Notarisation and Gatekeeper verdict | rejected: "code has no resources but signature indicates they must be present" | `spctl -a -vv /Applications/AgentView.app` | nothing notarises the bundle (DESK-16) |
| Menu bar app signature | `Signature=adhoc` | `codesign -dv dist/AgentView.app` | ad hoc by design, `scripts/start.sh:32` (DESK-16) |
| Size of `~/.agentview/logs` on the live Mac | 312 KB (host.log 241 KB, server.log 47 KB, relay.log 1 KB) | `du -sh ~/.agentview/logs && ls -l ~/.agentview/logs` | read only; small today, DESK-15 stays low priority |
| Window size and position across launches | before: 1440 by 900 at 36,58 every launch; after: a saved 1000 by 700 at 200,150 came back exactly, and a saved 2400 by 1400 frame at x 4000 (no display there) opened at 0,33, 1512 by 949, the main display's work area | a temp copy of the build launched with a written `window.json`, the frame read with `CGWindowListCopyWindowInfo` | DESK-09 |

## Findings

### DESK-01: the installed desktop app is deleted before the new one is copied, so a failed copy leaves no app

- Status: `confirmed`, fixed 88e4a9e5d; code read end to end. Not reproduced, because that needs a real build.
- Harm: `wrong result`. The build script is one shell line: `bun run --cwd app build && rm -rf "/Applications/AgentView.app"
  && cp -R app/src-tauri/target/release/bundle/macos/AgentView.app "/Applications/AgentView.app"`. The `rm -rf` runs first
  and unconditionally. If the `cp` then fails (a full disk, the bundle path renamed by a Tauri upgrade, the build child
  killed, see DESK-02), the Mac is left with no desktop app at all. It also cannot be put back from the UI: `state()`
  returns `'none'` as soon as `existsSync(d.app)` is false, `appUpdateItem` renders nothing for `'none'`, so the status
  bar offers no Build and no error. The only notification is "Desktop app build failed, see
  ~/.agentview/app-update.log", which does not say the installed app is gone.
- Frozen: no.
- Where: `server/src/integrations/selfUpdate.ts:118`, against `:99` (`state()` answers `'none'` with no app) and
  `web/src/app/shell/statusbar/appUpdate.ts:12` (no item unless `'ready'` or `'building'`).
- Reproduce: read the three lines. To see it, make the copy fail: run the script body by hand with the bundle path
  changed to one that does not exist, against a throwaway `APP` under `/tmp`, and list the folder after.
- Fix: copy the new bundle to a sibling path first (`/Applications/AgentView.app.new`), then swap with `rm -rf` and
  `mv` only after the copy returns 0, and keep the old bundle under a `.old` name until the swap succeeds.
- Fixed: `88e4a9e5d`, test first in `server/src/integrations/selfUpdate.test.ts`.

### DESK-02: the desktop app build runs in the API server's process group, so a server restart kills it mid-replace

- Status: `confirmed`, fixed cdfe99734 and bed14bf8a; code read end to end for the process group and for every restart path; the kill landing inside
  the `rm -rf`/`cp` window was not reproduced.
- Harm: `wrong result`. `spawnLogged` calls `Bun.spawn` with no `detached`, unlike the agent host, which is spawned
  `detached: true` precisely so a server restart leaves it alone (`server/src/host/client.ts:91`, `:101`). The build
  child therefore sits in the API server's process group, and `kill(-pid, SIGTERM)` from the menu bar app reaches it.
  Three things send that signal: the "Restart server" menu item, the health watchdog after four failed probes, and
  `applicationWillTerminate` on Quit. The watchdog is the one that matters: the build runs `cargo` and `vite` on the
  same Mac, so the server answering `/` slower than 10 s four times in two minutes is exactly what a build provokes,
  and the restart that follows kills the build. If that lands after the `rm -rf` of DESK-01, the installed app is gone.
- Frozen: no.
- Where: `server/src/integrations/selfUpdate.ts:56` (`Bun.spawn`, no `detached`), `app/menubar/AgentViewBar.swift:78`
  (`kill(-pid, SIGTERM)` in `stop`), `:86` (the same in `restart`), `:195` to `:218` (`watch`), `:213`
  (`self.server.restart()`).
- Reproduce: start a build, read the process group of the `nice -n 15 sh -c ...` child with
  `ps -o pid,pgid,command -p <pid>` and compare it with the API server's, then choose "Restart server" in the menu bar.
- Fix: spawn the build `detached: true` like the host, and make the watchdog skip its probe while a build is running
  (or raise its 10 s timeout well above what a loaded Mac needs).
- Fixed: cdfe99734 spawns the build `detached: true` (with DESK-03), so a menu bar restart no longer reaches it.
  bed14bf8a fixes the watchdog half: `nextFailures` in `app/menubar/Health.swift` counts no failure while
  `buildRunning` sees a live pid in `~/.agentview/app-build.pid` (same 30 minute stale rule as the server), with cases
  in `app/menubar/test/main.swift` that failed first (`app/menubar/check.sh`).

### DESK-03: a desktop app build that hangs leaves the status bar on "Building desktop app" with no way out

- Status: `confirmed`, fixed cdfe99734; code read end to end.
- Harm: `wrong result`. `build()` awaits `d.spawn(...)` with no time limit, and `building` is cleared only in the
  `.finally` of that promise. While it is set, `state()` returns `'building'` before it looks at anything else, so
  `GET /api/update` answers `'building'` for as long as the child lives and `request()` refuses to start another. A
  `codesign` call waiting on a Keychain prompt nobody sees is the realistic trigger: `docs/macs.md` tells the user to
  build once in Terminal and choose Always Allow so that later builds started by the server do not wait on it, which is
  an admission that a build started from the status bar can wait on it. A `cargo` fetch against a dead network does the
  same. There is nothing in the UI or the API to cancel; only restarting the server clears it, and that is DESK-04.
- Frozen: no.
- Where: `server/src/integrations/selfUpdate.ts:116` to `:140` (no timeout, `building` cleared only on exit), `:99`
  (`state()` short-circuits on `building`), `:144` (`request()` returns the state unchanged).
- Reproduce: unit test in the shape of the existing ones in `selfUpdate.test.ts`: `appUpdater({ spawn: () => new
  Promise(() => {}) })`, call `build()`, then assert `await state()` is `'building'` and stays so.
- Fix: race the spawn against a generous limit (30 minutes), kill the child's process group at the deadline, and
  report "Desktop app build timed out" through the same notification path as a failure.
- Fixed: `cdfe99734`, test first in `server/src/integrations/selfUpdate.test.ts`.

### DESK-04: a server restart during a build loses the one-build-at-a-time guard

- Status: `confirmed` (unit test), fixed a321f1575. A unit test in `server/src/integrations/selfUpdate.test.ts` with two
  `appUpdater` instances sharing one folder and a build that never ends saw the second `request()` spawn a second
  build. The build's pid is now kept in `app-build.pid` next to `app-built.sha`; a live pid there (younger than the
  build time limit) means `building`, a dead one is stale and removed. The build is detached since DESK-02's part fix,
  so it survives the restart and the new server sees it.
- Harm: `wrong result`. `building` is a module-level variable in the API server process, so it does not survive a
  restart. `POST /api/restart` ends with `setTimeout(() => process.exit(0), 100)` and never kills the process group, so
  the build child is orphaned rather than stopped. The new API server starts with `building = null`, and the next click
  on "Desktop update ready" starts a second `bun run --cwd app build`. Two builds then share one `app/www`, one
  `target/release` and one `rm -rf`/`cp -R` of `/Applications/AgentView.app`. If Bun does kill the child instead, the
  failure is DESK-01's: a build cut off somewhere inside the replace.
- Frozen: no.
- Where: `server/src/integrations/selfUpdate.ts:95` and `:117` (the guard is per process),
  `server/src/index.ts:146` (`process.exit(0)` with no group kill).
- Reproduce: start a build, `POST /api/restart` in the audit sandbox, then ask `GET /api/update` on the new server and
  count `AgentView.app` builds with `pgrep -fl 'cargo|vite'`.
- Fix: keep the build's pid in a file next to `app-built.sha` and treat a live pid there as `'building'`, so the guard
  survives a restart; stop the orphan on exit either way.

### DESK-05: building the desktop app wipes `web/dist`, the folder the live server is serving

- Status: `confirmed`, fixed 6240d6e79; code read end to end.
- Harm: `wrong result`. `app`'s `build:ui` runs `bun run --cwd ../web build`, which is `tsc && vite build` with the
  default `outDir` of `web/dist` and Vite's default `emptyOutDir`. The API server serves that exact folder from
  `WEB_DIST`. So the moment a user clicks "Desktop update ready", the live web app's `index.html` and every hashed
  asset are deleted and only reappear when Vite finishes. Any browser or phone on this Mac loading the page in that
  window gets 404s, and any page already open gets 404s for lazily loaded chunks. `scripts/serve.sh` goes to real
  trouble to avoid this for its own build (it builds into `dist-next` and swaps only on success); the desktop build
  does not.
- Frozen: no.
- Where: `app/package.json:6` (`build:ui`), `web/package.json` `"build": "tsc -p tsconfig.json && vite build"`,
  `web/vite.config.ts:102` to `:112` (no `outDir` override, so `web/dist`), `server/src/http/web.ts:8` (`WEB_DIST`).
- Reproduce: in the audit sandbox, curl `/` in a loop while running `AGENTVIEW_TARGET=desktop bun run --cwd web build`
  and watch the status codes.
- Fix: give the desktop build its own output folder (`vite build --outDir dist-desktop`) and copy from there into
  `app/www`, leaving `web/dist` untouched.
- Fixed: `6240d6e79`, test first in `web/desktopBuild.test.ts`.

### DESK-06: after a desktop build the live server serves browser pages with no CSP meta tag

- Status: `confirmed`, fixed 6240d6e79; code read end to end.
- Harm: the harm an attacker on the network can cause through a missing policy, so this goes to the security theme
  (area 8) as well; by itself it is `wrong result`. The web app's content security policy exists only as a meta tag
  injected at build time, and the `cspMeta` plugin deliberately injects nothing when `AGENTVIEW_TARGET=desktop`,
  because Tauri sends its own policy. `app/package.json:6` sets exactly that variable and, by DESK-05, writes the
  result into `web/dist`. No server route adds a `content-security-policy` header for the web app (the only two in the
  repo are for travel receipts and a chat attachment). So from the end of a desktop build until the next server start
  rebuilds `web/dist`, every browser page the Mac serves, including over NetBird, runs with no policy at all.
- Frozen: no.
- Where: `web/vite.config.ts:82` to `:98` (`cspMeta` returns `[]` for the desktop target), `app/package.json:6`,
  `server/src/http/web.ts:8`. Nothing in `server/src/http` sets the header: `travelRoutes.ts:46` and
  `chatRoutes.ts:211` are the only `content-security-policy` lines and neither serves the app.
- Reproduce: `AGENTVIEW_TARGET=desktop bun run --cwd web build` in the sandbox, then
  `grep -c Content-Security-Policy web/dist/index.html` returns 0, where a plain `bun run --cwd web build` returns 1.
- Fix: DESK-05's separate output folder fixes this too. Belt and braces: send the policy as a response header from
  `web.ts` so it never depends on which build last wrote the folder.
- Fixed: `6240d6e79` (with DESK-05), test first in `web/desktopBuild.test.ts`.

### DESK-07: a freshly installed desktop app leaves no lasting sign in the running window that it must be reopened

- Status: `confirmed`, fixed 8d74aa8a6; code read end to end.
- Harm: `cosmetic`. `build()` writes `app-built.sha` with the head it read, so the very next `state()` call, at most
  60 s later, answers `'current'`; `appUpdateItem` returns null for `'current'`, and the status bar item disappears.
  The only trace is one macOS notification, "New desktop app installed: reopen AgentView.", which is easy to miss and
  gone from Notification Center once cleared. The window the user is looking at is still the old binary with the old
  bundled UI, and nothing tells them so. The protocol skew notice is the only backstop, and it fires only when
  `shared/protocol.ts` itself changed (`web/src/app/store/handlers.ts:50`, `:71`), which most UI changes do not.
- Frozen: no.
- Where: `server/src/integrations/selfUpdate.ts:126` (stamp written at once), `:101` (60 s cache),
  `web/src/app/shell/statusbar/appUpdate.ts:12` to `:14`.
- Reproduce: unit test on `appUpdateItem`: after a successful build `state()` is `'current'` and the item is null,
  while the running window's `__APP_SHA__` is still the pre-build one.
- Fix: have `build()` record the sha it installed in a second file, and let `state()` answer a new `'installed'` while
  that file differs from the running window's `__APP_SHA__`, so the status bar keeps saying "Reopen to finish the
  update" until it is reopened.
- Fixed: 8d74aa8a6. `GET /api/update` also answers `built` (the commit in `app-built.sha`), and the status bar reads
  "Reopen to finish the update" while the window's `__APP_SHA__` differs from it.

### DESK-08: the app bundle is replaced underneath the running window

- Status: `dropped`, not reproduced. On 2026-12-07 a copy of the 2026-12-06 build was launched from a temp folder
  (bundle id changed so its WebKit storage was its own, pointed at a `scripts/audit/sandbox.sh` server). A fresh
  build of the current HEAD was then swapped in with the same `rm -rf`, `cp -R`, `rm -rf`, `mv` sequence `build()`
  runs. The window kept running through a forced reload (WebContent and GPU helpers killed and respawned by WebKit,
  the page fetching from the server again), a new terminal on the server and a second reload; quitting and opening
  the swapped-in bundle started the new build. No `agentview` crash report appeared in
  `~/Library/Logs/DiagnosticReports` and `log show` had no fault for the process.
- Why it holds: a Tauri bundle carries only `Contents/MacOS/agentview`, `Info.plist` and `icon.icns`; the running
  executable stays mapped from its unlinked inode (`lsof` still showed the old size), and every WebKit helper the
  webview spawns on demand comes from `/System/Library/Frameworks/WebKit.framework`, not from the bundle. The window
  keeps running the old build until reopened, which DESK-07's "Reopen to finish the update" already says.
- Harm (as suspected): `crash`. The concern was that lazily loaded resources would be read from a path holding a
  different build's files.
- Frozen: no.
- Where: `server/src/integrations/selfUpdate.ts:154`.
- Not tested: clicks inside the window (the run had no screen or accessibility access), so new chat and sketch
  preview were exercised only as server events and reloads.

### DESK-09: the desktop window forgets its size, position and zoom at every launch

- Status: `confirmed`, fixed 1ed078707. Code read end to end. `Cargo.toml` and `Cargo.lock` were both checked: the only Tauri plugin in
  the dependency tree is `tauri-plugin-global-shortcut`, so there is no `tauri-plugin-window-state`.
- Harm: `cosmetic`. Every launch builds the window from `app.config().app.windows[0]`, which is a fixed 1440 by 900
  with no saved frame and no `center`, so a user who moved or resized it, or who put it on a second display, starts
  over each time. The same holds for the zoom level, which `zoomHotkeysEnabled` and
  `core:webview:allow-set-webview-zoom` invite the user to change. On a display smaller than 1440 by 900 the window is
  larger than the screen on every launch. Closing the window also quits the app (Tauri's macOS default, and nothing in
  `lib.rs` overrides it), so this happens on an ordinary close, not just a Quit.
- Frozen: no.
- Where: `app/src-tauri/tauri.conf.json:11` to `:21`, `app/src-tauri/src/lib.rs:138`, `app/src-tauri/Cargo.toml:13` to
  `:23`.
- Reproduce: `grep -n 'name = "tauri-plugin' app/src-tauri/Cargo.lock` lists only `tauri-plugin` and
  `tauri-plugin-global-shortcut`.
- Fix: `app/src-tauri/src/frame.rs` keeps the frame and zoom in `window.json` in the app data dir, written on every
  move, resize and close (not while minimized or full screen). `setup` builds the window at the saved frame after
  `place` moves it to the display it overlaps most, or to the primary when that display is gone, shrunk to the work
  area and pulled inside it; with nothing saved the default 1440 by 900 is centred on the primary and shrunk to fit.
  Tauri's zoom polyfill kept its level only in the page, so `zoomHotkeysEnabled` is off and the window's own script
  sends Cmd `-`, `=`, `0` and pinches to the `window_zoom` command, which applies, saves and restores the level (20%
  steps, 20% to 1000%, as before). `tauri-plugin-window-state` was not used: it has no zoom. Rust tests for a frame
  on a removed display, one larger than the screen, one hanging off its display and the zoom steps failed first.
- Checked: a temp copy of the build (its own bundle id and WebKit storage, pointed at a dead port) launched four
  times, frames in the measurements table. Not checked: the zoom level coming back on screen (the run has no screen
  capture) and a save from a real drag (no accessibility access); the launch that started with no file did write the
  frame it opened at.

### DESK-10: nothing stops a second copy of the desktop app opening the same hub database

- Status: `confirmed`, fixed b3b87d620. Two `Store`s on one `assistant.db` in a temp dir (throwaway Rust test, no
  live hub database): the second opens without being set aside, reads the `since` sync cursor the first one wrote (the
  cursor lives in the file's `state` table, so both copies advance one cursor and each refreshes only the tables its
  own pulls touched, leaving the other window stale), and a write from one copy while the other holds a transaction
  fails at once with "database is locked" (no busy timeout), which the hub UI shows as "Not saved". Fixed by
  `tauri-plugin-single-instance`, registered first in the builder: a second copy raises and focuses the first window
  and exits.
- Harm: `wrong result`. The menu bar app guards itself: `applicationDidFinishLaunching` looks for another running
  application with the same bundle identifier and exits. The Tauri app has no equivalent, and
  `tauri-plugin-single-instance` is not in the tree. macOS will not launch a second copy from Finder, but `open -n`,
  running the binary directly, or a second copy of the bundle at another path all do. Two copies then both call
  `assistant_open` on the same `assistant.db` in the shared app data dir, each with its own `Store`, its own cached
  statements and its own sync cursor against the hub.
- Frozen: no for `lib.rs`; the hub UI that drives the store (`web/src/hub`) is frozen.
- Where: `app/src-tauri/src/lib.rs:120` to `:183` (no single instance plugin), against
  `app/menubar/AgentViewBar.swift:167` (the menu bar app's guard), and `app/src-tauri/src/lib.rs:57` (`assistant_open`
  always takes the same path from `data_dir`).
- Reproduce: `open -n /Applications/AgentView.app`, then compare what each window shows for the same hub task after an
  edit in one of them.
- Fix: add `tauri-plugin-single-instance` and have the second copy raise the first window instead of starting.

### DESK-11: a quick entry shortcut that cannot be registered fails silently

- Status: `confirmed`, code read end to end. Fixed 3f3b81017: `QuickEntry` in `lib.rs` keeps the registration error behind the
  `quick_entry_failure` command (Rust test `quick_entry_keeps_the_last_registration_error`); the status bar shows
  "Quick entry key is taken by another app" once and the keyboard help marks ⇧⌘Space unavailable
  (`web/src/app/runtime/quickEntry.ts`). Not reproduced in a real window: needs a desktop rebuild.
- Harm: `cosmetic`. `Super+Shift+Space` is a system-wide key, so any other app holding it makes `register` return an
  error. Both error arms print to stderr and continue. The app is launched from Finder or launchd, so that stderr goes
  nowhere a user looks, there is no log file for the window app, and the keyboard help still advertises the shortcut
  ("Show the desktop window app with the composer focused"). The user presses it, nothing happens, and there is no
  explanation anywhere.
- Frozen: no for `lib.rs`; `web/src/app/shell/workbench/Shortcuts.tsx` is not frozen either, but it is area 4's file.
- Where: `app/src-tauri/src/lib.rs:172` and `:176` (both `eprintln!`), against
  `web/src/app/shell/workbench/Shortcuts.tsx:42`.
- Reproduce: bind `Super+Shift+Space` in another app (System Settings > Keyboard > Keyboard Shortcuts), launch the
  desktop app, press it.
- Fix: keep the registration result in app state and let the window show it, for example a one-time notice in the
  status bar reading "Quick entry key is taken by another app", so the shortcut's state is visible where it is
  documented.

### DESK-12: with the server not running the desktop window shows "Reconnecting" forever and cannot start it

- Status: `confirmed`, code read end to end. Fixed in two slices: ceaf4c20f and 0d6e0299e (see the end of this finding).
- Harm: `wrong result`. The window loads its UI from the bundle (`frontendDist: "../www"`, so `tauri://localhost`), not
  from the server, so it always opens and always renders a full shell: an empty chat list, an empty workspace, a status
  bar. The only sign that nothing is behind it is the status bar's spinning "Reconnecting", whose tooltip says
  "Showing the last data; prompts you send are queued". A user can type a prompt and watch it sit there. There is
  nothing in `lib.rs` that starts, checks or even knows about the server, no message naming the menu bar app that owns
  it, and no way to start it from the window. "Quit AgentView" in the menu bar (DESK-14) puts the Mac in exactly this
  state until the next login or a `scripts/start.sh` in Terminal.
- Frozen: no.
- Where: `app/src-tauri/tauri.conf.json:7` (bundled frontend), `app/src-tauri/src/lib.rs:120` to `:183` (no server
  awareness anywhere), `web/src/app/shell/statusbar/StatusBar.tsx:56` to `:60` (the whole offline story),
  `web/src/app/store/stream.ts:44` to `:52` (retry only).
- Reproduce: in the audit sandbox, stop the server and open the installed desktop app; the window is a full shell with
  a spinner.
- Fix: when the stream has been down for more than a few seconds and `bundled` is true, show a blocking panel naming
  the state ("AgentView's server is not running on this Mac") with what to do: start it from the menu bar app, or
  switch to another Mac from the Macs popover.
- First slice: `useUnreachable` already showed an editor-area panel after 4 s, but only when `bundled` and with a
  NetBird hint. It now shows in every client after 5 s without the event stream, and for a server on this Mac reads
  "The AgentView server is not running", names the menu bar app and `scripts/start.sh`, and offers Retry; it hides when
  the stream is back (`web/src/app/shell/Unreachable.tsx`, e2e `web/e2e/offline.e2e.ts`).
- Second slice (0d6e0299e): the Tauri command `server_start` (`app/src-tauri/src/lib.rs`) runs `launchctl kickstart
  gui/<uid>/no.pradhan.agentview.bar` and answers whether the job exists. The panel shows "Start server" before Retry
  when the Tauri bridge is there (only the desktop window has it) and the server is on this Mac; a job that is not
  loaded says to run `scripts/start.sh`. The gate is the bridge, not `bundled`, so the e2e can stub it; a page a Mac
  serves cannot be open on this Mac while its server is down except as a stale tab, where the call fails and the
  hint shows the error.

### DESK-13: "Open AgentView" and a clicked notification open a browser, not the installed desktop app

- Status: `confirmed`, code read end to end. Fixed 96692ff2a: see the fix line.
- Harm: `cosmetic`. `NSWorkspace.shared.open(URL(string: "http://localhost:7777")!)` hands an http URL to the default
  handler, which is the browser. The same call runs on the "Open AgentView" menu item, on a click of the status item's
  dock reopen, and, through `onClick`, on every notification without a `url`. Notifications that do carry a url (every
  "Claude finished in <repo>" and every ended run, built as `${APP}/?chat=...`) go the same way, because `APP` is
  `http://localhost:7777`. So on a Mac where the user works in the desktop window, finishing an agent turn opens a
  browser tab alongside it, and the window they were using is never raised.
- Frozen: no.
- Where: `app/menubar/AgentViewBar.swift:267` (`openApp`), `:152` (notification click), `:174` (the menu item), `:222`
  (`applicationShouldHandleReopen`), with the url built at `server/src/integrations/notify.ts:11` and `:35`.
- Reproduce: with `/Applications/AgentView.app` installed, choose "Open AgentView" in the menu bar; a browser tab
  opens.
- Fix: when `/Applications/AgentView.app` exists, open it with
  `NSWorkspace.shared.open(urls:withApplicationAt:configuration:)` so the url is delivered to the desktop app and its
  window is raised; fall back to the browser only when it is not installed.
- Fixed (96692ff2a): `openPlan` (`app/menubar/Open.swift`, 6 cases in `app/menubar/check.sh` that failed first) picks
  the app the bundle id `no.pradhan.agentview` resolves to (not one in the Trash), else the browser; the bar opens it
  activated, with the link when it carries `?chat=`, and falls back to the browser when the open fails. The desktop
  app takes the link on `RunEvent::Opened`, keeps an id made only of letters, digits, `-` and `_` from AgentView's own
  hosts (`chat_target`, a Rust test), raises the window and fires `agentview:opened`; the page pulls the id with the
  `opened_chat` command, also on load for a cold start, and shows the chat once the live list has it
  (`web/src/app/runtime/openedChat.ts`). Needs a menu bar rebuild (`scripts/start.sh`) and a desktop app rebuild.

### DESK-14: Quit stops the server but leaves the agent host and its CLI processes running, and its own kill never fires

- Status: `confirmed`, fixed e9328a5fb and e5c269c28; code read end to end for both halves. Both halves fixed: see the two fix lines.
- Harm: `wrong result`. Two separate things go wrong on Quit. First, `stop()` kills only the API server's and relay's
  process groups; the agent host is spawned `detached: true` into its own group on purpose, so it survives, together
  with every Claude and Codex CLI process it owns. After Quit, those keep running turns and writing to transcripts
  with nothing listening on :7777 to show them, while the power assertion that kept the Mac awake is released by the
  app's exit, so the Mac can now sleep in the middle of them. Second, `stop()`'s own escape hatch is dead code: the
  SIGKILL is scheduled with `DispatchQueue.main.asyncAfter(deadline: .now() + 5)` from inside
  `applicationWillTerminate`, and the main run loop stops before those five seconds pass, so a server that ignores
  SIGTERM is never killed. It then still holds :7777 at the next launch, where `freePorts` sends it another SIGTERM
  and starts the new server one second later regardless; that one fails to bind, `process.exit(1)`, and the menu bar
  app retries on its backoff.
- Frozen: no.
- Where: `app/menubar/AgentViewBar.swift:226` (`applicationWillTerminate`), `:75` to `:81` (`stop`, the dead
  `asyncAfter`), `:105` to `:110` (`freePorts`, SIGTERM only), `:185` to `:189` (ports freed, children started one
  second later), against `server/src/host/client.ts:91` and `:101` (the host is detached by design) and
  `server/src/index.ts:446` (`process.exit(1)` when the port cannot be taken).
- Reproduce: Quit from the menu bar, then `pgrep -fl 'host/main.ts'` and `pgrep -fl claude`; both still list
  processes.
- Fix: in `applicationWillTerminate`, make the escape hatch synchronous (wait for the pid with `waitpid` and a
  deadline, rather than scheduling on a run loop that is about to stop), and ask the host to shut down cleanly through
  the server's own restart path before killing it, so `restore.json` is written (the same save that SR-01 and DS-09
  are about).
- Fixed (second half): `applicationWillTerminate` calls `Child.stopNow()`, which uses `stopGroup` in
  `app/menubar/Health.swift`: SIGTERM to the group, poll the pid (`waitpid` with `WNOHANG`, then `kill(p, 0)`) up to
  5 s, then SIGKILL the group synchronously. The old `stop()` with its `asyncAfter` is deleted. `app/menubar/check.sh`
  runs it against a child that traps SIGTERM (it failed first with the SIGKILL removed).
- Fixed (first half): the serving host writes its pid to `host-<port>.sock.pid` (`server/src/host/pidFile.ts`,
  removed in `saveAndExit` only when it still names that host; e9328a5fb), and `applicationWillTerminate` calls `stopHost`, which
  checks the pid is still `host/main.ts` and runs `stopGroup(pid, within: 5, leaderFirst: true)`: SIGTERM to the host
  alone so it writes `restore.json`, then SIGTERM to its group (the CLIs) once it left, or SIGKILL at the deadline.
  `pidFile.test.ts` and a new `check.sh` case (a saving leader with a member that outlives it) failed first. Named
  check `scripts/audit/sandbox.sh quit <dir>`: nothing names the sandbox project within 10 s, `restore.json` written
  by the SIGTERM, pid file removed (passed).

### DESK-15: the server and relay logs the menu bar app writes grow without limit and are never backed up or trimmed

- Status: `confirmed`, fixed b7e114054; code read end to end. Measured on the live Mac: 312 KB in total, so this is slow growth, not a
  present problem.
- Harm: `slow`. `Child.start()` opens `~/.agentview/logs/<name>.log` with `O_APPEND` on every start and never
  truncates or rotates; the agent host does the same for `host.log`. The server restarts on every self-update, every
  watchdog failure and every menu item click, and each start appends a fresh web build's output. Nothing in the repo
  rotates these files: `backup.sh` excludes `./logs` from the state tarball, so they are not even trimmed as a side
  effect of being copied. The only thing that touches them is the user, through "Show logs".
- Frozen: no.
- Where: `app/menubar/AgentViewBar.swift:28` to `:29`, `server/src/host/client.ts:98`, `assistant/deploy/backup.sh:30`
  (the `--exclude ./logs`).
- Reproduce: `ls -l ~/.agentview/logs` on a Mac that has been running for a few weeks.
- Fix: in `Child.start()`, rename the log to `<name>.log.1` and start a new one when it is over a few tens of
  megabytes, keeping one old copy; do the same at `host/client.ts:98`.
- Fixed b7e114054: `openLog` in `server/src/host/client.ts` and `Child.start()` move a log over 20 MB to `<name>.log.1`
  at start, keeping one old copy. Before: unbounded (312 KB on the live Mac, growing each start); after: at most 20 MB
  plus one 20 MB copy per log, shown by the unit test in `client.test.ts` (the Swift side was type checked with
  `swiftc -typecheck`; it has no test harness).

### DESK-16: signing falls back to ad hoc without a word, and nothing notarises either app

- Status: first half `fixed` 48368f394: `app/env.sh` now stops with exit 1 and the `docs/macs.md`
  steps when no identity is set or found, unless `AGENTVIEW_ADHOC=1` (other `tauri` commands than `build` go on), and
  `appUpdater.build()` notifies "Desktop app not built: no AgentView Local signing certificate" when the log has the
  `AgentView signing:` line (unit test in `selfUpdate.test.ts`). The reproduce line under a `PATH` whose `security`
  stub lists no identity exits 1 with the message; with a stub listing the certificate it prints `AgentView Local`. No
  real build was run. Notarisation and the menu bar app's ad hoc signature stay open for a developer account decision.
  Originally `confirmed`, code read end to end across `app/env.sh`, `tauri.conf.json`, `scripts/start.sh` and
  `docs/macs.md`, and measured: the installed `/Applications/AgentView.app` on this Mac is signed ad hoc and
  Gatekeeper rejects it (Measurements table).
- Harm: `wrong result`. `env.sh` exports `APPLE_SIGNING_IDENTITY` only when `security find-identity` already lists a
  certificate named `AgentView Local`, and says nothing when it does not; the build then runs with Tauri's ad hoc
  signature. The consequence is not cosmetic, and `docs/macs.md` describes it: the Keychain lets in only the app that
  saved the item, so every ad hoc rebuild looks like a new app, macOS asks again for the hub key, and the hub stays
  locked until the user answers. The same identity change re-asks for the microphone and speech recognition grants
  that `Info.plist` declares. A user who never read that section of `docs/macs.md` gets a build that silently sets this
  up, and the prompt arrives much later, at the next launch. The menu bar app has the mirror problem by design:
  `scripts/start.sh` signs it `--sign -`, a fresh ad hoc signature on every rebuild, which is why the script has to
  print "remove it from Full Disk Access in System Settings and add it again". Neither bundle is notarised and there is
  no hardened runtime or entitlements file anywhere; the bundle target is `["app"]`, so nothing is ever packaged for
  distribution, which is consistent with building on the Mac that runs it, but it does mean the usual Gatekeeper
  checks never pass.
- Frozen: no.
- Where: `app/env.sh:6` to `:9` (silent fallback), `app/src-tauri/tauri.conf.json:40` to `:44` (no `macOS` signing or
  notarisation block), `app/src-tauri/Info.plist:5` to `:8` (the TCC strings the identity change invalidates),
  `scripts/start.sh:32` and `:35` (the menu bar app's ad hoc signature and the Full Disk Access warning),
  `docs/macs.md:93` to `:109`.
- Reproduce: on a Mac without the certificate, `sh -c '. app/env.sh; echo "${APPLE_SIGNING_IDENTITY:-ad hoc}"'` prints
  `ad hoc` and the build proceeds.
- Fix: make `env.sh` fail with the `docs/macs.md` instructions when no `AgentView Local` identity is found, rather than
  falling through, and have `appUpdater.build()` surface that failure in the notification so a build started from the
  status bar cannot quietly produce an unsignable app.

### DESK-17: moving or re-cloning the repo leaves the launchd job pointing at the old menu bar binary

- Status: `fixed` 1b6f09a7d. `bar_job_state` in the new `scripts/barJob.sh`, sourced by `start.sh`,
  reads `program = ` from `launchctl print` and answers `stale` when it is not `$PWD/$BIN`; `start.sh` then boots the
  job out and takes the plist branch. `scripts/barJob.test.ts` runs it with a fake `launchctl` on `PATH` (missing,
  loaded, stale) and failed first. Found as `confirmed`, code read end to end.
- Harm: `wrong result`. `scripts/start.sh` writes the launchd plist, with `Program` set to `$PWD/$BIN`, only in the
  branch where `launchctl print "$JOB"` fails, that is, only when the job is not loaded at all. After the repo is moved
  or cloned somewhere else, the job is still loaded from the first path, so the script skips that branch. `RUNNING` is
  computed with `pgrep -f "$PWD/$BIN"` against the new path, so it is empty, the `elif` cannot match, and the `else`
  runs `launchctl kickstart "$JOB"`, which starts the binary at the old path or fails if it is gone. The newly compiled
  app in the new `dist` is never started, and the script still prints "AgentView is starting on http://localhost:7777".
  `dist` is gitignored, so a fresh clone of the repo next to the old one hits this on the first run.
- Frozen: no.
- Where: `scripts/start.sh:39` (`RUNNING` uses the new path), `:41` (the plist is written only when the job is
  missing), `:58` to `:65` (the `elif`/`else`), `:51` (`Program` is `$PWD/$BIN`).
- Reproduce: run `scripts/start.sh`, copy the repo to another folder, run `scripts/start.sh` there, then
  `launchctl print gui/$(id -u)/no.pradhan.agentview.bar | grep -E 'program|path'` still names the first folder.
- Fix: read `Program` out of `launchctl print` and, when it is not `$PWD/$BIN`, `launchctl bootout` the job and
  bootstrap the rewritten plist, instead of kickstarting whatever is loaded.

### DESK-18: the server health watchdog counts any HTTP answer, including a 500, as healthy

- Status: `fixed f39c23a97` in the close-out. The verdict moved to `healthy(_:)` in `app/menubar/Health.swift` (2xx only), the
  probe asks the new `GET /api/health` (open route, answers while the host starts), and `app/menubar/check.sh`
  compiles a small Swift main against it; its 500, 503, 404 and non-HTTP cases failed on the old `res != nil` rule.
  Found as `confirmed`, code read end to end. The draft's worry that URLSession could answer from its cache does not
  hold: `GET /` serves `index.html` with `cache-control: no-cache` (`server/src/http/web.ts:79`), so URLSession must
  revalidate with the server and gets an error when it is down.
- Harm: `wrong result`. The check is only `res != nil`, so a server that answers every request with a 500 or a 503
  (for example a `web/dist` that is missing mid-build, DESK-05) is never restarted.
- Frozen: no.
- Where: `app/menubar/AgentViewBar.swift:203` and `:205`.
- Reproduce: read the two lines; any `HTTPURLResponse` makes `res` non-nil whatever its status.
- Fix: cast `res` to `HTTPURLResponse` and count anything other than a 2xx status as a failure, and probe a cheap
  route meant for health rather than the web app's page.

### DESK-19: `build:ui` clears only `www/assets`, so other removed files stay in the bundle

- Status: `fixed ede6f4d0e`, code read end to end.
- Harm: `cosmetic`. `rm -rf www/assets && cp -R ../web/dist/. www/` removes one folder and overwrites the rest. A file
  that a later web build no longer produces, under `www/fonts` or at the top level (`theme.js`, an icon, a manifest),
  is never removed and keeps shipping inside every desktop app from then on. The `.gitignore` entries for `app/www`
  list exactly which files land there, so this is invisible in git. It also copies `web/dist/.built`, serve.sh's build
  stamp, into the bundle.
- Frozen: no.
- Where: `app/package.json:6`, `.gitignore` (the `app/www/*` block).
- Reproduce: `touch app/www/fonts/gone.woff2` and run `bun run --cwd app build:ui`; the file is still there.
- Fix: clear the whole folder except the tracked `icon.png` before copying, or copy into a fresh `www` and swap, which
  DESK-05's separate output folder makes easy.
- Fixed: ede6f4d0e. `build:ui` deletes everything in `www` but the tracked `icon.png`, copies `web/dist-desktop`, and
  drops a `.built` stamp if one came along. The reproduce (plus a stray `www/stale.js`) now leaves neither file.

### DESK-20: a pull that changes only `scripts/serve.sh` does not restart the server

- Status: `confirmed`, fixed fee640b73; code read end to end. Found in the deeper pass (task 17).
- Harm: `wrong result`. `needsRestart` matched `serve.sh` only at the repo root, which is a two-line shim; the real
  start script is `scripts/serve.sh`, the one the menu bar app reruns after the server exits. A pull on another Mac
  that changes only that script (how it installs, builds or swaps `web/dist`) left the server running on the old
  start path until some later pull touched `server/`, `web/` or `shared/`.
- Frozen: no.
- Where: `server/src/integrations/selfUpdate.ts:33`, against `app/menubar/AgentViewBar.swift:166`.
- Reproduce: `needsRestart(['scripts/serve.sh'])` answered `false`.
- Fix: match `(scripts/)?serve.sh`. Fixed: fee640b73, with a test that failed first.

## Checked and found sound

- The hub key handling in `app/src-tauri/src/assistant.rs:198` is careful in the way DS-01 and DS-02 are not: a
  Keychain read that fails or times out is never treated as "no key", so a new key is never written over a real one,
  and the `dev-key` file is deleted only after the store gives the same key back. Nine unit tests cover those branches
  (`assistant.rs:417` onward), including a hanging store and a wrong read-back.
- An `assistant.db` the key cannot open is renamed with a dated name rather than deleted, with its `-wal` and `-shm`
  alongside, and a fresh copy is opened to sync again (`assistant.rs:71`, tested at `:306`). The web side explains it
  (`web/src/hub/data/local.ts:111`).
- The Keychain call is on a worker thread with a 3 s limit, so an unanswered macOS prompt does not freeze the window
  (`lib.rs:86`, `assistant.rs:184`).
- The navigation guard is default-deny: anything not on localhost, a NetBird name or the CGNAT range is refused, and a
  non-http scheme is handed to `open` instead (`lib.rs:15`, `:38`). New windows are denied and sent to the browser
  (`lib.rs:147`). The capability file grants three permissions and scopes them to the `main` window.
- The menu bar app does guard against a second copy of itself, by bundle identifier (`AgentViewBar.swift:167`), and
  `freePorts` is careful to kill only processes whose command or working directory names this repo.
- Child supervision backs off on a crash loop (1 s doubling to 30 s, reset after a run longer than 30 s) and the
  watchdog gives a fresh run 15 minutes before counting failures against it, which is the right shape for a start that
  installs and builds (`AgentViewBar.swift:67`, `:195`).
- The notification FIFO is opened `O_WRONLY | O_NONBLOCK` by the writer, so a menu bar app that is not running or whose
  pipe is full never blocks the server (`server/src/integrations/notify.ts:48`).
- Protocol skew between a bundled UI and a newer server is detected and shown rather than guessed at: the desktop app
  does not reload for a new server boot (it cannot, its UI is in the bundle) and sets a skew notice instead
  (`web/src/app/store/bootLogic.ts:4`, `store/handlers.ts:50` and `:71`).
- `appStale` fails safe: a `git diff` that errors returns a non-empty string, so an unknown stamp commit reads as
  stale rather than current (`selfUpdate.ts:45`).
- `pullMain` refuses to touch a branch that is not `main`, a dirty tree, or anything that is not a fast-forward
  (`selfUpdate.ts:22` to `:28`).
- The menu bar restart leaves the agent host and its running turns alone, as `docs/architecture.md` says it does: the
  host is in its own process group (`server/src/host/client.ts:91`).

## Rules for every finding

- Ids run `DESK-01`, `DESK-02` and are never reused.
- No secret values, work names, channels, addresses or private data. A secret found in a file is named by its key and
  path only.
