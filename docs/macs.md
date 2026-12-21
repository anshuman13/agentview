# Phone and other Macs

## Phone

Run "Open on Phone" from the command palette for a QR code. Works over NetBird.

The page listens on one event stream from the Mac and resumes it from the last event it saw after a drop, so a
tab that was in the background catches up without a reload. A link that stays silent for 50 s is reopened.

Files and text shared to the phone app open a Share sheet: images and PDFs can go to Travel as receipts (Add as receipt, filed under the trip of their date, no chat needed), text can become a Codex task, and both can go to an open chat, where they are attached in the composer, once; reopening the app from recents does
not attach them again. The desktop window app opens mailto and vscode links in the Mac apps that handle them.

AgentView only accepts connections from this Mac and the peers `netbird status` lists, and refuses requests and
websockets from other websites, including other servers on localhost. On a shared NetBird network, list the devices
that may connect by NetBird name in `~/.agentview/peers.json`, such as `["laptop", "phone"]`; the server and the hub
read it on every request, so an edit applies at once. Without the file every listed peer may connect; a file that is
not a list of names lets in only this Mac.

## Native Android app

`android/` holds the phone app, a native Kotlin and Jetpack Compose client, "AgentView" (package
`no.pradhan.agentview.native`). The Tauri WebView phone app was removed on 9 Nov 2026; `app/` now builds only the
desktop window app. The phone app talks to the same
server as the web app: the `/api/events` stream, `POST /api/cmd` and the `/api/assistant/*` hub proxy.

Colors, type and spacing come from `android/tokens.css` (a frozen copy of the web tokens from 5 Dec 2026, edited only
for Android) and the icons from the codicons in `node_modules`:
`./gradlew generateTokens generateIcons` writes `Tokens.kt` and `Codicons.kt`, so a change to that file reaches the app on the
next generate and build. TokenGen applies native overrides, listed under Phone in `design-system.md`. Screens build from the shared components in `Components.kt`.
The two text fonts in `res/font` are Latin subsets (Basic Latin, Latin-1 and Latin Extended-A, general punctuation, arrows): redo them with `hb-subset <font>.ttf --unicodes=... --layout-features='*'` when the UI needs a glyph outside that.

Each running chat has an ongoing, silent notification on the channel "Running chats": title, status, elapsed time and Stop,
or Allow and Deny while it waits on a permission request (any other request shows "Needs you" and opens the chat). It has
no actions in read-only mode and goes when the turn ends or notifications are off.

`bun run native` runs the unit tests and builds a minified release APK signed with the AgentView key (below);
`bun run native -- <adb serial>` also installs it. It needs JDK 17 and the Android SDK
(`/opt/homebrew/share/android-commandlinetools`). On the emulator, `adb reverse tcp:7777 tcp:7777` lets the app reach
the server at `http://localhost:7777`, and the launch extra `--ez readonly true` blocks every write for checks
against live data.

After a stream drop the app refetches settings, the workspace and the MCP groups only when the last refetch was
30 s ago or more (`app/hub/ReconnectRefresh.kt`); the first connect, Retry and a new server address always refetch,
and the outbox is sent on every connect.

### Android checks

- `android/check.sh` runs the format check, lint and unit tests: detekt 1.23.8 with its ktlint formatting rules and the
  Compose rules (`android/detekt.yml`: 120 columns, cognitive complexity 15), then `testDebugUnitTest`. Findings in
  `android/detekt-baseline.xml` are recorded; a new one fails. `./gradlew :app:detekt -Pformat` fixes formatting (run
  it until it changes nothing), and `./gradlew :app:detektBaseline` rewrites the baseline after fixing old findings.
- `ANDROID_HOME=/opt/homebrew/share/android-commandlinetools android/build.sh` runs the unit tests and builds the minified
  release APK; test that build, since R8 can strip classes the debug build keeps. `build.sh --fast` builds the debug APK
  in seconds; `build.sh <serial>` also installs it and compiles it with speed-profile. It holds
  `~/.android-keys/build.lock` while it runs, a lock Novel Reader's build shares, so two phone builds on one Mac queue
  instead of running at once.
- The unit tests compare the chat screen and the Board page with the PNGs in `android/app/src/test/screenshots`. After a deliberate UI
  change, re-record with `cd android && JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
  ./gradlew recordRoborazziDebug -Proborazzi.test.verify=false --tests '*ChatScreenshotTest'` (or `'*BoardScreenshotTest'`), look at the images and
  commit them.
- Phone installs are done from Labrat. A release build signs with `~/.android-keys/agentview.keystore` (store and key
  password `android`, alias `androiddebugkey`; override the path with `-PagentviewKeystore=<path>`). On Labrat it is a
  copy of the Mac mini's debug key (SHA-256 starting `C4:42:91:67`), folder mode 700 and file mode 600. Android refuses
  an update signed with any other key, so to build on another Mac copy that file to the same path. Without it a release
  build stops with "AgentView signing: no key at <path>"; debug builds and `android/check.sh` do not need it. A debug build (`build.sh --fast`) also signs with it when it is there, so it installs over a release build, and falls back to the default debug key when it is not. No
  keystore is committed (`.gitignore` lists `*.keystore` and `*.jks`). `versionCode` is `git rev-list --count HEAD`, so
  each commit's build is newer than the last; a debug build gets the same count, and only outside git does a release build fail and a debug build use 1. The first install that
  sets up in-app updates goes over adb once (`android/build.sh <serial>`, or a browser download of `/api/app.apk`);
  every later one is in-app (below). adb stays the route for the emulator.
- A Mac with the AgentView keystore and the Android SDK (`/opt/homebrew/share/android-commandlinetools`), and without
  `AGENTVIEW_NO_SELF_UPDATE`, rebuilds the phone app itself (Labrat today; `server/src/integrations/apkBuild.ts`). When
  `android/` changed since the commit in `~/.agentview/apk-built.sha` (or that file is missing), the server runs
  `nice -n 15 android/build.sh` in the background once at start and after a self-update pull that touches `android/`,
  with its Gradle daemon stopping after a minute idle. The log is `~/.agentview/apk-build.log` and the pid
  `~/.agentview/apk-build.pid`, so a restarted server starts no second build; a build is stopped after 20 minutes. On
  success the start commit goes into `apk-built.sha` (a pull during the build gets one more build) and
  `/api/apk/version` serves the new `dist/AgentView.json`; while it runs that route says `building: true`. A failed or
  stopped build sends one notification, "Phone app build failed, see ~/.agentview/apk-build.log", and the old APK stays
  served until the next pull or start. The count needs a full clone, since a shallow one counts low.
- In-app updates (`app/update/` on the phone). After a good build the server sends `app_update` on `/api/events`, and
  the app also asks `GET /api/apk/version` on start and each return to the foreground, at most once a minute. When the
  Mac's `versionCode` is newer than the installed one, the app downloads `/api/app.apk` into its cache on its own
  (also in the background while its stream is connected; the banner reads "Downloading update 42%"), checks that the
  APK is this app, signed with the installed app's key ("Update is signed with another key" otherwise) and newer than
  the installed build, and commits a `PackageInstaller` session that needs no tap (`UPDATE_PACKAGES_WITHOUT_USER_ACTION`,
  Android 12+). The first self-update after an adb install still asks once, since the app is not yet the installer of
  record: the banner reads "Update ready" with Install, and Android's confirm screen opens when the app is in front
  (Android 14+ blocks it from the background). Once, Android also asks to allow installs from AgentView: the banner
  reads "Allow installs from AgentView, then tap again" and its tap opens the "Install unknown apps" setting. A failed
  download or install shows the reason with Retry; the banner says "Building update" while the Mac builds, and is
  hidden in readonly mode.
- Call adb through a function: `a(){ /opt/homebrew/share/android-commandlinetools/platform-tools/adb -s emulator-5554 "$@"; }`.
- The emulator is off by default. Start it with `/opt/homebrew/share/android-commandlinetools/emulator/emulator -avd avn
  -no-window -no-audio -cores 2 &` (without `-cores 2` it takes every core), wait for `a wait-for-device`, then `a reverse tcp:7777 tcp:7777` and
  `a shell am start -n no.pradhan.agentview.native/no.pradhan.agentview.nativeapp.MainActivity --ez readonly true --es origin http://localhost:7777`.
  Screenshots: `a exec-out screencap -p > /tmp/x.png` (check the file is not empty). Reset any `wm size` or `wm density`
  change and stop it with `a emu kill` as soon as the check is done; never leave it running.

## Macs

The Mac's name in the status bar (on the phone: More > Mac address, above the address field) lists the other Macs on NetBird
that run AgentView, with a dot for whether an agent is working there. The top row is the Mac in use, the one this
window talks to, marked "in use". Click one to switch to it; a banner names the
Mac you landed on. The phone app remembers the Mac you used last; it gets the list from that Mac and shows a spinner, or the error with
Retry, until it comes. The server probes the other Macs at most every 5 s and answers with its last list while a new
probe runs, so a sleeping Mac does not hold the list for the probe timeout of 6 s.
The desktop window app bundles the web UI and calls the chosen Mac (the server accepts the origins
`http://tauri.localhost` and `tauri://localhost` only from this Mac and NetBird peers); the web UI shows an offline state
with Retry and the Mac list when that Mac cannot be reached.
In the desktop window the list always has a This computer row unless the window is already on it or the connected
Mac lists it, and the "Can't reach" screen has a Use this computer button: the list comes from the connected Mac, so
without the row a Mac that stopped answering would leave nothing to switch to.

An address typed into the Macs popover must be a NetBird name (`name.netbird.cloud`) or `localhost`: the content
security policy cannot name an IP range, so IP addresses are refused with "Use your Mac's NetBird name, like
name.netbird.cloud." The phone app is native and still takes NetBird IPs.
The desktop window app registers ⇧⌘Space system-wide: it raises the window and focuses the composer. The key is the
constant `QUICK_ENTRY_KEY` in `app/src-tauri/src/lib.rs`, picked to avoid the macOS Input Sources key Ctrl+Option+Space.
When another app holds the key, the status bar shows "Quick entry key is taken by another app" once (a click
dismisses it) and the keyboard help marks the row unavailable; the page reads it from the `quick_entry_failure` command.
The desktop window app runs a test bridge on 127.0.0.1:7778 (`app/src-tauri/src/bridge.rs`, no token, localhost
only) so agents can test the real app: `bun scripts/desktop.ts eval "<js>"` runs JS in the window and prints its JSON
result, `keys "text hello" shift+Enter Backspace` sends native macOS key events to the window (autocorrect and the
input method see them as typing), and `shot /abs/path.png` saves a WebKit snapshot of the page.

The GPUI desktop app (`desktop/`, see [Architecture](architecture.md#gpui-desktop-app)) runs beside the Tauri app
until it replaces it. `bun run --cwd desktop dev` builds and opens it (`build` makes a release binary); `cargo` comes
from `app/env.sh`, so run cargo as `../app/env.sh cargo ...` from `desktop/`. It talks to `http://127.0.0.1:7777`
unless Settings > Macs picked another Mac: the pick is saved as `mac` in `gpui-settings.json` (with the theme and
editor options) and the app restarts on it; This computer goes back to localhost. A second launch raises the open window. Its frame is saved to `gpui-window.json` and its
single-instance socket is `gpui.sock`, both in `~/Library/Application Support/no.pradhan.agentview`, so neither clashes
with the Tauri app's files. ⇧⌘Space is registered by whichever app starts first; the other shows the failure (the GPUI
app in its bridge `state`). Its test bridge is on 127.0.0.1:7779 (`desktop/app/src/shell/bridge.rs`, no token,
localhost only): `bun scripts/desktop.ts --gpui state` prints the page, chat rows, open chat, transcript and composer
state, the command palette (open, query, shown rows, recent ids), the editor's tabs, shown files, caret line, dirty files, diagnostics count, caret-line
blame, change mark count, diff mode per group and last Stage/Revert note, explorer rows, the ⌘P switcher's shown files,
the search hit count, the Source Control branch, staged and unstaged paths, the open history's commit count and compared
files, the terminal panel's tabs and shown screen lines, Home's Today entries, done text, unread briefs and plan, Tasks' layout, query, sections, cursor, selection count, open sheet and strip, and Meetings' view (list, meeting with its state, notes and transcript, series or person), query, chips, sections and cursor, the Library's view (index sections and Needs a look counts, search hits, a page's groups, pending and Older counts, or Review's filters, sections and picks), query, note and whether Undo shows, the Board's saved view, shown columns with their cards, hidden count, cursor, sheet and note, Routines' jobs (name, schedule, note, badge) and the open job, hub Search's query, scope, groups (total, shown), cursor, recent queries and opened count, the Ask bar's text, mode, profile, recipe and note, and Finance's view, sub page, open stock or instrument, portfolio switch, counts, load errors and note, and Settings' group, saved settings, server, providers, Mac name, Macs and OpenRouter state, the Design page's open page and page slugs, the Slack summary's range, status, report groups, brief and chat count, and Sketches' list, query, open sketch, device, theme and rename or delete in progress, `--gpui keys "text hello" shift+Enter cmd+shift+Space` sends GPUI key events (key
names capitalised as on the Tauri bridge, PageUp, PageDown, Home and End included), `--gpui frames` gives the frame
times (count, p50, p95, max in ms) since its last call, and `--gpui shot /abs/path.png` saves GPUI's last rendered frame without
the sketch preview's pixels. The bridge has no mouse or scroll. A shot taken while the window is inactive can show a stale
frame; launching the binary again raises the window and the next shot is current.

A Mac cannot reach its own NetBird address, so the Mac you are viewing from is marked "you are here" and opens on
localhost.
Each Mac can carry a label, set in web Settings > About > Mac name on that Mac (`macLabel` in its settings.json, at
most 64 characters, no control characters; empty goes back to the hostname). `/api/connect` answers the label as
`hostname`, read on each request, so the status bar renames at once and the other Macs' lists (web and phone) show it
within their 5 s probe cache.

Other Macs follow the main Mac (the one running the hub). When the main Mac's `origin/main` moves after a push, it sends
`POST /api/update` to every other Mac on NetBird; each Mac also checks once when its server starts. The update
fast-forwards a clean `main`. When `/Applications/AgentView.app` exists and is older than its code (desktop or shared
changed since the commit in `~/.agentview/app-built.sha`, or no build yet), it shows one macOS notification "Desktop app
update ready" per installed app build, not per commit (kept in `~/.agentview/app-notified.sha`), then restarts the server, which rebuilds the web
app. Local commits or edits stop the update. `AGENTVIEW_NO_SELF_UPDATE=1` turns it off.

The desktop app is rebuilt only when you ask. `GET /api/update` answers `{ app: 'ready' | 'building' | 'current' | 'none', built }`
(`built` is the commit in `app-built.sha`; 'none' without `/Applications/AgentView.app` or with self-update off). The
GPUI app asks localhost every 30 s and shows "Desktop update ready" at the foot of its sidebar; clicking it sends `POST /api/update?app=1`, which starts one build
(`nice -n 15`, `CARGO_BUILD_JOBS=2`, log in `~/.agentview/app-update.log`), and the item reads "Building desktop app"
until it finishes, or for at most 30 minutes, after which the build is stopped. Its pid is kept in
`~/.agentview/app-build.pid`, so a server restarted mid build still reads "building" and starts no second one. The build (`desktop/install.sh`, which stamps the binary with its commit) puts the new bundle
beside the installed one as `AgentView.app.new`, then swaps it in, writes `app-built.sha` and notifies you to reopen
AgentView. Until you do, the sidebar of the running window reads "Reopen to finish the update", since its own commit
differs from `built`.

`scripts/start.sh` replaces an older (Tauri) build in `/Applications/AgentView.app` with the GPUI app once: it runs
`desktop/install.sh`, writes `app-built.sha`, quits the old app and opens the new one. The GPUI bundle carries
`AgentViewUI = gpui` in its Info.plist, which is how the script tells them apart. The menu bar's Open AgentView and
notification clicks open the app by bundle id with their link; a link with `?chat=<id>` from localhost or a NetBird
host opens that chat in the window (`desktop/app/src/shell/link.rs`), any other link only raises it.

## Another Mac

To run AgentView on a second Mac, such as an always-on Mac mini, first do the parts that need you at the keyboard:

1. Install Homebrew (brew.sh) and Google Chrome, sign in to your Chrome profile and add Claude in Chrome
2. `brew install netbirdio/tap/netbird`, `sudo netbird service install && sudo netbird service start`, `netbird up`,
   then switch off Login expiration for this Mac in the NetBird dashboard
3. `brew install gh && gh auth login` with the GitHub account that owns this repo
4. `brew install --cask claude-code`, run `claude` and log in
5. On the first Mac, run `tar czf ~/Desktop/mini-config.tgz -C ~ .claude/CLAUDE.md .claude/settings.json .claude/skills .gitconfig .gitconfig-work .gitconfig-personal`
   and copy the file to `~/Downloads` on this Mac (AirDrop works)

Then paste this into `claude`:

> Clone the agentview repo with gh into ~/workspace_personal/agentview and follow the "Another Mac" section of
> docs/macs.md, the steps for Claude.

Steps for Claude:

1. `brew install git uv oven-sh/bun/bun`, then `bun install` in the repo
2. Unpack `~/Downloads/mini-config.tgz` into `~` without overwriting existing files, then delete it
3. Run `scripts/start.sh`
4. Check that `curl -s http://localhost:7777/api/connect` lists a NetBird address
5. `brew install rustup && rustup default stable`, then `sh desktop/install.sh`, which builds the desktop window app
   and installs it at `/Applications/AgentView.app`
6. Tell me to turn on Open at login in the AgentView menu bar menu,
   click Allow in Chrome's remote debugging prompt, and add the MCP servers (`claude mcp add`, then `/mcp` to sign in)

The mini does not run local databases, so leave out the `*_local` MCP servers.

The start scripts used to sit at the repo root. A Mac set up before they moved to `scripts/` keeps starting: its
`dist/AgentView.app` runs `./serve.sh`, and the root `serve.sh` execs `scripts/serve.sh`. To move it to the new path,
run `scripts/start.sh`, which rebuilds the app. When the launchd
job still runs a binary from another folder (the repo moved, or a second clone ran `scripts/start.sh`), the script boots
it out and writes the plist again for the current folder (`scripts/barJob.sh` makes that call).

The launchd job (`no.pradhan.agentview.bar`) has `KeepAlive` true: launchd starts the menu bar app again within 30
seconds of any exit, also after Quit in its menu or when a copy opened outside launchd goes away, since a Mac reached
only over NetBird has nobody at it to start the server. To stop it for good, run
`launchctl bootout gui/$(id -u)/no.pradhan.agentview.bar`. A Mac set up before 14 Dec 2026 keeps the old job until
its plist in `~/Library/LaunchAgents` is replaced and the job loaded again.
