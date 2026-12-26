# Phone and other Macs

## Checking a change

`bun run verify` looks at the files changed since `main` (on `main` itself: since the last push), committed or not, and
runs only the checks they need, side by side (`scripts/verifyPlan.ts` holds the rules):

- TypeScript: format, lint, the types of the packages it can break, and every test that reaches the file through imports.
- Rust: format and the tests of the touched top-level modules (`chat::`, `hub::`).
- Android: detekt and the tests of the touched package, or of its nearest parent that has tests.
- A file in `shared/fixtures/` runs the tests that read it in every app.
- A file no rule covers, or that no test reaches, runs all tests of its area. Docs run nothing.

Each test gets 30 seconds, since the builds beside it slow it down. Verify prints one line per check with its time,
then the lines that say what failed and the path of the full log. It exits 1 when a check fails, and stops everything
after 10 minutes (`--limit <seconds>`). `--list` says what it would run and why. Start it in the background and wait for
it to end. Run it once when a change is done, again only after a fix, and on the merged result after a merge.

The full check is `bun run check`, with `bun run check:rust` when `desktop/` changed (verify leaves out its clippy and
`cargo deny`) and `android/check.sh` when `android/` changed. It runs once at the end of a build and before a push.

## Opening both apps for a test

`bun scripts/apps.ts launch [page or chat id]` compiles what changed and opens the Mac app and the phone app side by side
on one stub (`scripts/stub/stub.ts`), and prints how each is reached. The code is in `scripts/apps/`.

- `--show` puts their windows on the screen, for a person to use; without it both stay hidden until `launch stop`.
- `--mac` or `--phone` opens only that one. `--state "build working"` posts `working` to `/stub/build` first and can be
  given more than once; `--state "fail off"` ends every refusal. Page names are the Mac's (`tasks`, `wiki`, `files`).
- Run it again to open another page: it uses what still runs, installs a newer build and starts again what died. The
  Mac app is compiled only when its source changed since its last launch. A stub that runs keeps its old code, so after
  a change in `scripts/stub/` stop first.
- `bun scripts/apps.ts drive "<steps>"` runs steps in both apps at the same time, `--mac "<steps>"` and `--phone "<steps>"`
  each app's own: `drive --mac 'click Allow' --phone 'click "Allow"; back'`. A `;` parts them, and `drive` alone lists the
  steps (click, hold, type, key, scroll, swipe, back, state, lose, restore, restart).
- After each step it waits until the screen is at rest and prints the text that appeared (`+`), went away (`-`) or changed
  in its place (`~`), and the requests that app sent. An icon counts as text; a text that only moved does not. A step that
  misses lists the texts that show and ends that app's steps, a crash comes with its message and stack, and both exit
  with 1. A screen that never came to rest says what it waits for, and the steps go on.
- `drive --save <name> "<steps>"` keeps the steps and their answers in `.retest/` of this worktree, and
  `bun scripts/apps.ts retest <name>` runs them again, after a fix for example, and names each step that answers
  differently and exits with 1, or says that nothing changed. A run with a step that missed is not saved. Both open the apps anew from what `launch` was given (page and states), with
  a new stub and empty data, so give all steps from there, a state set by an earlier `drive` too. An app without steps is
  closed.
- A saved run does one app after the other, Mac first, each on a new stub of its own, so no app sees what the other did.
  The Mac app then opens again on the start's page, beside the phone. The run also keeps the screen before the first
  step and the layout mistakes each step brings. Ids, times and places are no difference, so a changed duration is not
  found either.
- `bun scripts/apps.ts inspect` lists the layout mistakes on the screen each running app shows: text that is cut or
  overlaps, and what is partly outside the screen. Text shortened with an ellipsis comes apart, since it can be meant.
  An app without mistakes says so in one line. Mistakes exit with 0, an app that gives no answer with 1.
- `bun scripts/apps.ts compare .mekk/designs/<spec>/<screen>.v2.html` puts the drawing beside the screen each running app
  shows, light above dark, on a sheet for each app, and prints the path of the sheets and of each picture. `--mac <file>` and `--phone <file>` give
  each app its own drawing, and `--state empty` picks the drawing's state: bring the app to the same one with `drive` first.
  Both apps get their theme back. Drawings are kept in `~/Library/Caches/agentview-launch/drawings` by their content,
  state, theme and size, so one that did not change is not rendered again.
- Each app has its own address on the stub (`STUB_APPS`), so a write in `/stub/writes` has `app`, and `lose` cuts off one
  app only, until `restore`. Both share the stub's one open chat, so open the same chat in both.
- What it started is kept in `~/Library/Caches/agentview-launch/<worktree>/state.json`, with the logs beside it.
  `bun scripts/apps.ts launch stop` ends only those processes, by process id and start time, and removes the folder.
- The phone is an emulator of this worktree's own, from port 5556 up, so it runs beside `avn` and other worktrees'. They
  share one virtual phone in `~/Library/Caches/agentview-launch/avd`, which the first launch makes in a few minutes.
  Nothing done in it is saved. Delete that folder to make it anew, for example after a new system image.
- It refuses ports 7777, 7790 and 7778, and any adb device that is not an emulator.

## Phone

The phone app takes the Mac's address under Settings > Mac and works over NetBird. It listens on one event stream
from the Mac and resumes it from the last event it saw after a drop.

Files and text shared to the phone app open a Share sheet: images and PDFs can go to Travel as receipts (Add as receipt, filed under the trip of their date, no chat needed), text can become a Mordin task, and both can go to an open chat as one message, once; reopening the app from recents does
not share them again. Words shared with a file cannot become a task, since a task would lose the file.

Mekk only accepts connections from this Mac and the peers `netbird status` lists, and refuses requests and
websockets from other websites, including other servers on localhost. On a shared NetBird network, list the devices
that may connect by NetBird name in `~/.mekk/peers.json`, such as `["laptop", "phone"]`; the server and Mordin
read it on every request, so an edit applies at once. Without the file every listed peer may connect; a file that is
not a list of names lets in only this Mac.

## Native Android app

`android/` holds the phone app, a native Kotlin and Jetpack Compose client, "Mekk" (package
`no.pradhan.agentview.native`). The earlier WebView phone app was removed on 9 Nov 2026. It talks to the same
server as the desktop app: the `/api/events` stream, `POST /api/cmd` and the `/api/assistant/*` Mordin proxy.

Type and spacing come from `android/tokens.css` (the phone's own token file) and the icons from the codicons in `node_modules`:
`./gradlew generateTokens generateIcons` writes `Tokens.kt` and `Codicons.kt`, so a change to that file reaches the app on the
next generate and build. Colours come from `shared/design/colours.json`: `bun scripts/tokens.ts` writes `Colors.kt`. TokenGen applies native overrides, listed under Phone in `design-system.md`. Screens build from the shared components in `Components.kt`.
The two text fonts in `res/font` are Latin subsets (Basic Latin, Latin-1 and Latin Extended-A, general punctuation, arrows): redo them with `hb-subset <font>.ttf --unicodes=... --layout-features='*'` when the UI needs a glyph outside that.

Each running chat has an ongoing, silent notification on the channel "Running chats": title, status, elapsed time and Stop,
or Allow and Deny while it waits on a permission request (one for several files shows "Needs you" and opens the
chat, as any other request does). It has no actions in read-only mode and goes when the turn ends or notifications are off.

`bun run native` runs the unit tests and builds a minified release APK signed with the Mekk key (below);
`bun run native -- <adb serial>` also installs it. It needs JDK 17 and the Android SDK
(`/opt/homebrew/share/android-commandlinetools`). On the emulator, `adb reverse tcp:7777 tcp:7777` lets the app reach
the server at `http://localhost:7777`. The launch extras `readonly` and `fixture` work only in a debug build on an
emulator (`isTestBuild`), and only there `origin` is used without a question. `--ez readonly true` blocks every write for
checks against live data. A release build ignores it, so never use one for such a check.

After a stream drop the app refetches settings, the workspace and the MCP groups only when the last refetch was
30 s ago or more (`app/hub/ReconnectRefresh.kt`); the first connect, Retry and a new server address always refetch,
and on every connect the outbox sends the messages written for that Mac, in order. Those for another Mac wait for it.

### Android checks

- `android/check.sh` runs the format check, lint and unit tests: detekt 1.23.8 with its ktlint formatting rules and the
  Compose rules (`android/detekt.yml`: 120 columns, cognitive complexity 15), then `testDebugUnitTest`. Findings in
  `android/detekt-baseline.xml` are recorded; a new one fails. `./gradlew :app:detekt -Pformat` fixes formatting (run
  it until it changes nothing), and `./gradlew :app:detektBaseline` rewrites the baseline after fixing old findings.
- A unit test that opens a file by path (a `shared/fixtures/` file, `docs/design-system.md`) needs that path in
  `filesReadByTests` in `android/app/build.gradle.kts`: without it Gradle reuses the last result when only that file changes.
- `ANDROID_HOME=/opt/homebrew/share/android-commandlinetools android/build.sh` runs the unit tests and builds the minified
  release APK; test that build, since R8 can strip classes the debug build keeps. `build.sh --fast` builds the debug APK
  in seconds; `build.sh <serial>` also installs it and compiles it with speed-profile. It holds
  `~/.android-keys/build.lock` while it runs, a lock Novel Reader's build shares, so two phone builds on one Mac queue
  instead of running at once.
- Phone installs are done from Labrat. A release build signs with `~/.android-keys/agentview.keystore` (store and key
  password `android`, alias `androiddebugkey`; override the path with `-PagentviewKeystore=<path>`). On Labrat it is a
  copy of the Mac mini's debug key (SHA-256 starting `C4:42:91:67`), folder mode 700 and file mode 600. Android refuses
  an update signed with any other key, so to build on another Mac copy that file to the same path. Without it a release
  build stops with "Mekk signing: no key at <path>"; debug builds and `android/check.sh` do not need it. A debug build (`build.sh --fast`) also signs with it when it is there, so it installs over a release build, and falls back to the default debug key when it is not. No
  keystore is committed (`.gitignore` lists `*.keystore` and `*.jks`). `versionCode` is `git rev-list --count HEAD`, so
  each commit's build is newer than the last; a debug build gets the same count, and only outside git does a release build fail and a debug build use 1. The first install that
  sets up in-app updates goes over adb once (`android/build.sh <serial>`, or a browser download of `/api/app.apk`);
  every later one is in-app or installed by the Mac that built it (both below).
- A Mac with the Mekk keystore and the Android SDK (`/opt/homebrew/share/android-commandlinetools`), and without
  `AGENTVIEW_NO_SELF_UPDATE`, rebuilds the phone app itself (Labrat today; `server/src/integrations/appUpdate/apkBuild.ts`). When
  `android/` changed since the commit in `~/.mekk/apk-built.sha` (or that file is missing), the server runs
  `nice -n 15 android/build.sh` in the background once at start and after a self-update pull that touches `android/`,
  with its Gradle daemon stopping after a minute idle. The log is `~/.mekk/apk-build.log` and the pid
  `~/.mekk/apk-build.pid`, so a restarted server starts no second build; a build is stopped after 20 minutes. On
  success the start commit goes into `apk-built.sha` (a pull during the build gets one more build) and
  `/api/apk/version` serves the new `dist/AgentView.json`; while it runs that route says `building: true`. A failed or
  stopped build sends one notification, "Phone app build failed, see ~/.mekk/apk-build.log", and the old APK stays
  served until the next pull or start. The count needs a full clone, since a shallow one counts low.
- In-app updates (`app/update/` on the phone). After a good build the server sends `app_update` on `/api/events`, and
  the app also asks `GET /api/apk/version` on start and each return to the foreground, at most once a minute, and at once when you
  switch to another Mac. When the
  Mac's `versionCode` is newer than the installed one, the app downloads `/api/app.apk` into its cache on its own
  (also in the background while its stream is connected; the banner reads "Downloading update 42%"), checks that the
  APK is this app, signed with the installed app's key ("Update is signed with another key" otherwise) and newer than
  the installed build, and commits a `PackageInstaller` session that needs no tap (`UPDATE_PACKAGES_WITHOUT_USER_ACTION`,
  Android 12+). The first self-update after an adb install still asks once, since the app is not yet the installer of
  record: the banner reads "Update ready" with Install, and Android's confirm screen opens when the app is in front
  (Android 14+ blocks it from the background). Once, Android also asks to allow installs from Mekk: the banner
  reads "Allow installs from Mekk, then tap again" and its tap opens the "Install unknown apps" setting. A failed
  download or install shows the reason with Retry; the banner says "Building update" while the Mac builds, and is
  hidden in readonly mode.
- Any Mac offers the update (`server/src/integrations/appUpdate/apkShare.ts`). `GET /api/apk/version` answers with the newest build
  among this Mac and its NetBird peers; each peer gets 3 seconds, one that is offline is skipped, and their answers are
  kept for 30 seconds. An APK without `AgentView.json` next to it counts as none. `/api/app.apk` serves that same
  build: one from another Mac is first copied to `~/.mekk/apk-peer/` (only the last one is kept), because Bun
  sends no content length with a streamed body and the phone needs it for its progress. It never serves an APK older
  than the version just reported; when the Mac that has it stopped answering, the phone gets a 503 and Retry. Macs
  ask each other with `?peer=1`, which answers from their own `dist/` only. After a good build the Mac posts
  `/api/apk/built` to its peers, and each sends `app_update` to its own phones.
- The Mac that builds the phone app also installs it over adb (`server/src/integrations/appUpdate/phoneInstall.ts`), because
  Android's Advanced Protection may block the in-app update. It is on when `phoneAddress` in `~/.mekk/settings.json`
  holds the phone's private network address (port 5555 is used), and off where the build itself is off
  (`AGENTVIEW_NO_SELF_UPDATE`, the sandbox). After a good build, and at server start for a missed one, it connects,
  installs with `install -r` only when the build is newer than the installed `versionCode`, reads the version back and
  disconnects. A phone that is offline is tried again after 5 and 15 minutes, then hourly for three days or until a
  newer build. A closed port, a refused adb key or a refused install sends one notification per build; it never scans
  ports, pairs or uninstalls. `~/.mekk/apk-phone.json` holds the last build it handled.
- The phone closes port 5555 when it restarts. To open it again, turn on Wireless debugging on Wi-Fi and run
  `bun scripts/phone-adb.ts <ip:port>` with the address on that page, on the Mac that builds the app. A Mac the phone
  does not know yet also needs `<pairing ip:port> <code>` from "Pair device with pairing code".
- Call adb through a function: `a(){ /opt/homebrew/share/android-commandlinetools/platform-tools/adb -s emulator-5554 "$@"; }`.
- The emulator is off by default. Start it with `/opt/homebrew/share/android-commandlinetools/emulator/emulator -avd avn
  -no-window -no-audio -cores 2 &` (without `-cores 2` it takes every core), wait for `a wait-for-device`, then `a reverse tcp:7777 tcp:7777` and
  `a shell am start -n no.pradhan.agentview.native/no.pradhan.agentview.nativeapp.MainActivity --ez readonly true --es origin http://localhost:7777`.
  This needs the debug build. With `--ez ask true` the address is asked about first, as on a real phone.
  Screenshots: `a exec-out screencap -p > /tmp/x.png` (check the file is not empty). Reset any `wm size` or `wm density`
  change and stop it with `a emu kill` as soon as the check is done; never leave it running.
- The debug build has a test connection on an emulator (`android/app/src/debug/kotlin/.../bridge/`), the phone's
  counterpart of the Mac's bridge. It starts with the app and listens on the emulator's own localhost, port 7779. A
  release build and a real phone have none. After `a forward tcp:<free port> tcp:7779`, `curl 127.0.0.1:<free port>/read`
  lists each window from back to front (page, sheet, dialog), with a line for every text, content description and
  icon that shows: left, top, width and height in screen pixels, `tap` when it can be tapped, `text`, `description` or `icon`, and the
  words or the icon's name. An icon with a description is listed by that alone, and a line icon (`shared/text/lineIcons.ts`)
  without one is not listed. System dialogs, web views and other apps cannot be read; it says so when the app is not in front.
  `inspect` lists the layout mistakes on show in the Mac's form and by its rules (below), with places in screen pixels.
  The other words take their body as text (`curl -d '"Allow" long' .../click`). `click` takes a text that shows or `x y`,
  and `long` holds it: a whole text first, then the start of one, then words in one, then an icon's name, then a part
  of a word, and only in the window in front. A miss lists the texts it looked through. `keys` has a line for each key (`Enter`, `Backspace`) or `text <s>`,
  which goes to the field with the focus. `back` closes the keyboard, menu, dialog or page. `scroll` takes `dy`, or
  `x y dy [dx]`, and `swipe` takes `left`, `right`, `up` or `down`, then a text, `x y` or nothing. `sent` answers once
  what a tap asked of the server is answered. `settle` answers once the server is linked, no request or other work is on
  its way and no text has moved for 0.6 s, or after 5 s says what it still waits for. A tap's answer comes over the stream
  after its request, so `drive` then takes an event id from the stub (`/stub/mark`, sent after all the rest) and gives it
  to `settle`, which waits until the app has handled it. `theme` takes
  `light`, `dark` or `system`, or nothing to say which is set, and is not saved.
- To check pushes with Mekk closed: start `scripts/audit/sandbox.sh --hub --seed` and ntfy's container
  (`podman run -p 127.0.0.1:<port>:80 -e NTFY_BASE_URL=http://127.0.0.1:<port> docker.io/binwiederhier/ntfy serve`), put
  that address as `ntfyServer` in the sandbox's `.mekk/observe.json`, and `adb reverse` all three ports. Build with
  `./gradlew assembleRelease -PagentviewKeystore=$HOME/.android/debug.keystore` (`build.sh` would put the APK in `dist/`,
  where phones get it). Install ntfy from F-Droid, set its default server, then tap "When Mekk is closed" in Settings.
  - The sandbox has no login. For chats that ask, point `ANTHROPIC_BASE_URL` and a made-up `ANTHROPIC_AUTH_TOKEN` in
    `env` of its `.claude/settings.json` at a small fake Messages API, with `permissions.ask` for the command to approve.
  - Post to `/api/cmd` with `client=phone`: any other client counts as the desktop app and holds pushes for 3 minutes.
  - Without the battery exemption ntfy asks for, Android refuses its connection in the background and nothing arrives
    until ntfy is opened. `dumpsys deviceidle whitelist +io.heckel.ntfy` gives it the exemption.
  - Swipe Mekk away, then repeat `am kill` until `pidof` is empty. Doze needs `dumpsys battery unplug` and the screen off.
  - Android's own tap on a collapsed stack of notifications opens the app and clears the stack. Expand it first.

## Macs

When another app or a web link gives the phone an address (the `origin` extra), Mekk asks first and shows it in full
(`app/address`). Use this address lets the Mac in use look who is there (`GET /api/connect/who`), and only a NetBird peer that
runs Mekk can then be used, by its NetBird name. A machine outside NetBird is refused, and the only thing that reaches it is
a connection without data from the Mac. After the change a line offers the way back.

The desktop app lists the other Macs on NetBird that run Mekk in Settings > Macs, the phone under Settings > Mac.
The Mac the client talks to is marked "In use", and the phone shows how many chats work on each. Pick one to switch to it:
both change over in place, without a restart. The list comes from the Mac in use; on the desktop a This computer row
stays when that Mac stops answering. The phone keeps the Macs it has seen: one that does not answer stays in the list as
"Offline", with Forget this Mac in its menu. Other address opens a field that also takes a NetBird IP. The server probes the other Macs at most every 5 s and answers with its last list while a new probe runs, so a sleeping
Mac does not hold the list for the probe timeout of 6 s. A peer NetBird is still connecting to is not asked at all.

The desktop app (`desktop/`, see [Architecture](architecture.md#gpui-desktop-app)) is a native GPUI app. `bun run app`
(or `bun run --cwd desktop dev`) builds and opens a dev build; `build` makes a release binary. `cargo` comes from
`desktop/env.sh`, so run cargo as `./env.sh cargo ...` from `desktop/`. It talks to `http://127.0.0.1:7777` unless
Settings > Macs picked another Mac: the pick is saved as `mac` in `gpui-settings.json` (with the theme and editor
options) and the window changes over to it in place (`shell/root.rs`); This computer goes back to localhost. A second launch raises the open window. Its
frame is saved to `gpui-window.json` and its single-instance socket is `gpui.sock`, both in
`~/Library/Application Support/no.pradhan.agentview`.
It registers ⇧⌘Space system-wide (`desktop/app/src/shell/quick.rs`): the key raises the window and focuses the
composer. When another app holds the key, the failure shows in the bridge `state`.

**Compiling in memory.** On a Mac with the file `~/.mekk/ram-target` and 32 GB of memory or more, `desktop/target`
is a link to a 10 GB disk in memory, so compiling does not wear the SSD. `desktop/env.sh` calls `scripts/ram-target.sh`
before each cargo run: it makes the disk (`/Volumes/AgentViewTarget`), also after a restart, which empties it. When less
than 14 GB is free or a step fails, it says so and cargo uses a folder on the SSD. A running compile keeps its folder. The
SSD folder that was there is kept as `desktop/target.ssd` for that case; delete it when you want the space back.
`scripts/prune-target.sh` empties the disk above 8 GB, a folder on the SSD above 15 GB. A worktree
links to the same folder, and `scripts/one-compile.sh` lets one checkout compile at a time and builds this repo's own crates
again when the checkout changed. To go back, delete the file and the link.

Written to the SSD after a one line edit, measured on 22 Dec 2026 for the whole Mac: `cargo check` 140 MB before and 3 MB
in memory, one `shots.ts` picture 1,035 MB before and about 200 MB in memory (macOS alone wrote up to 180 MB in 30 s).

Its test bridge is on 127.0.0.1:7778 (`desktop/app/src/shell/bridge.rs`, no token, localhost only; a test copy started
with `AGENTVIEW_BRIDGE_PORT` and `AGENTVIEW_DATA_DIR` runs beside it, and the script reads the same variable), so agents can test
the real app: `bun scripts/desktop.ts state` prints the page, chat rows, `sessions` (the saved chats with state and `unseen`, `needsYou` in order, bin, the name being typed, the chat whose ··· `menu` is open, the note and the `walk` of ⇧⌘N), open chat, transcript and composer
state (`composer` is its text, `box` the mode, model and effort shown, whether the end button is send or stop, which control has the keys and the open list of `suggestions`, `voice` the mic, `find` the find bar's query, hits and current hit, `build` a build chat's list, null when the chat has none: `open`, `instead` (it has the chat's place), `asks`, `notice`, the rows of `needs`, `active`, `next` by lane and `aside`, the counts `working` and `done`, `task` the open task with its helper's work and whether it can be stopped, `helpers`, `failed` and `refused`, `buildDesign` the design of a build, null when the chat has none: `open`, `instead`, `step` (0 design to 3 compare, 4 done), `body` (`choose`, `compare`, `empty`, or `drawing`, `unfinished` or `version` with its number), the `path` its button starts, the `screens` with their count of versions and the approved one, the `screen` and `state` on show, the `notes` and the one it `writes`, `pins`, `compares` (the reference stands beside it), `foot`, `approves` and `takesBox` (what the approve button and the box do now), `shows` with the preview's `zoom` and `page`, `failed` and `refused`, `above` the build's line (`build`), the line of a design that is closed (`design`), the running line with its rows, the waiting messages, and All work with its rows and open pages (`allWork`), `needs` the lists of Home and of an empty chat: rows with state, text and progress, and how many more), the command palette (open, query, shown rows, recent ids), the editor's tabs, shown files, caret line, dirty files, diagnostics count, completion list and signature (`assist`), change peek, Back and Forward counts, caret-line
blame, change mark count, diff mode per group and last Stage/Revert note, explorer rows, the ⌘P switcher's shown files,
the search hit count, the Source Control branch, staged and unstaged paths, the open history's commit count and compared
files, the terminal panel's tabs and shown screen lines, Home's open page, what needs you in order (`needs`), its rows, reply, brief and plan, Tasks' `view` (such as `first`, `week` or `all:Open`), whether the week has `columns`, query, what the page `says`, its `parts` and `folds`, cursor, selection count, open sheet, whether Undo shows, and Meetings' view (list, meeting with its state, notes and transcript, series or person), `mode`, query, chips, sections, the `blocks` of lines in the other modes and on a person's page, cursor, tracked `topics` and the chosen ones (`on`), transcript hits (`heard`, `unheard` when that search failed), text `typed` in its add fields and whether Undo shows, the Library's view (index sections and Needs a look counts, search hits, a page's groups, pending and Older counts, or Review's filters, sections and picks), query, note, whether Undo shows, the text typed in its fields and whether a claim clashes, the Board's saved view, shown columns with their cards, cursor, note and open `task` (its text, place, sketches, `larger` and the `linking` list), Routines' jobs (name, schedule, note, badge) and the open job, the Search page's query, scope, groups (total, shown), cursor, recent queries and opened count, the Ask bar's text, mode, profile, recipe and note, and Finance's view, sub page, open stock or instrument, portfolio switch, counts, load errors and note, and Settings' group, saved settings, server, the Claude `accounts` without their emails, providers, Mac name, Macs and OpenRouter state, the Design page's open page, search, shown page slugs, cursor and copied name, the Slack summary's range, status, report groups, brief and chat count, and Sketches' list, query, open sketch, device, theme and rename or delete in progress, `keys "text hello" shift+Enter cmd+shift+Space` presses and releases keys (key
names capitalised, PageUp, PageDown, Home, End, Delete and F1 to F12 included; `keys "hold Escape"` holds one down, as five repeats before it is let go, so a letter held in a field is typed six times), `click 120 340 [right] [double]` clicks at a point in
window points (a 2x shot's pixels halved), `frames` gives every
window draw since its last call (count, seconds covered, seconds since the last input, the draws the store, a clock, a page or
something else asked for, `drew` with how often the chat rows, message box, sidebar, title bar, status bar and working line rendered, and p50, p95 and max in ms of the last 600; a fade counts for the page it is on), and `shot /abs/path.png` saves GPUI's last rendered frame without
the sketch preview's pixels. `hover 120 340`
moves the pointer there and `scroll 120 340 400` scrolls what is under that point down 400 points (negative goes up); a
fourth number goes to the right, as in `scroll 120 340 0 300`. `click back` and `click forward` press the mouse's side buttons 4 and 5 (a button named Back is
`click Back`), and `swipe back` or `swipe forward` moves two fingers 240 points on a trackpad, to the right for back: Started,
ten Moved and Ended. Both act in the middle of the window; `swipe back 700 400` at a point. `drag 120 340 120 500` drags between two points, and
`window minimise`, `window hide`, `window show` and `window size 800 600` do that to the window (`state.window` has `active` and `visible`; `show`
takes the focus). A shot taken while the window is inactive can show a stale
frame; launching the binary again raises the window and the next shot is current.

`open usage` or `open <chat id>` goes to a page or chat, `theme light` or `theme dark` changes the theme without saving it,
and `settle` asks Mordin for its rows, answers once the server is linked, no request is on its way and no text moves, after 5 s at most, and says
what it waited for: use it in place of a sleep. In a test copy `click` and `hover` also take a label: `click "Next"`,
`click "Fix the login bug" right`. It is looked up in what the window shows: a whole text or tooltip first, then the
start of one, then words in one, then an icon's file name (`ellipsis`), which finds the ··· buttons. The answer says what
it hit and how many more fit; a miss lists every text that shows. `shell/words` reads the text from the drawn frame, so
nothing needs a test id. `read` lists all of it in a test copy, row by row from the top: left, top, width and height in
window points, `text` or `icon`, and the text or the icon's file name in quotes, as in `10 30 71 13 text "Fix the bug"`.
`inspect` lists the layout mistakes on show in a test copy, a line for each and nothing without any: `cut`, `overlap`,
`outside` (text or a control past the window's edge) and `shortened` (an ellipsis), with place and text, as in
`cut 10 30 110 13 "Fix the login bug" right`. To tell a list that scrolls on from a text that is cut, it scrolls such a
place a point or two and back. The rules and their cases are in `shared/fixtures/layout-problems.json`.
A new icon button gets its tooltip with `.tip("...")` (`theme/kit.rs`), which notes its place.

**Pictures.** `scripts/shots.ts` is the only way to take desktop pictures. To see a change, take one sheet:

```bash
bun scripts/shots.ts chat usage                     # builds, then each screen in light and dark
bun scripts/shots.ts chat --steps 'stub /stub/build working; click "Build"; click "Memory page on the phone"'
bun scripts/shots.ts b1 'b2: click "Error messages"' 'b3: window size 700 900'  # the stub's builds, each with its own steps
bun scripts/shots.ts home --before main --no-build  # the old version beside the new one
bun scripts/shots.ts --all                          # every page
```

It starts a hidden test copy on the stub, settles before each picture, writes `sheet.png` and the single pictures, prints
their paths and stops the copy: 2 s for a screen, 11 s for every page in both themes. Look at the sheet once per change
and open a single picture only for a detail. `--before` takes a commit, built once and kept in
`~/Library/Caches/agentview-shots`, or a binary; it has to know these words, so 22 Dec 2026 or later. `--large` fills 
Mordin and tool pages. Phone pictures come from the emulator (Android checks, above).

An app started with `AGENTVIEW_BRIDGE_PORT` never touches your clipboard, browser, Finder or file panels: a layer under
gpui (`desktop/app/src/shell/system.rs`) keeps the clipboard in memory, records every opened link and answers the file
panel. `state.system` has `clipboard` (its text or image), `opened` and `panels`. `clipboard text <s>` or
`clipboard image /abs/a.png` fills that clipboard for a paste, and `pick /abs/a.txt /abs/b.png` answers the next file
panel; without a pick the panel is cancelled. A normal start uses the Mac's own, and both routes answer 409 there.

`scripts/desktop-test.sh` starts such a test copy: it builds the release binary, starts a sandbox server and Mordin with
seeded chats and Mordin rows, among them a meeting to join, Slack chats and a claim that may have changed (`scripts/audit/sandbox.sh`), or, with `--stub`, the stub with canned Mordin rows, Finance, Usage, Deploy and GitHub
data (`scripts/stub/stub.ts`), and prints the folder, server, pid and bridge port. `--stub --idle` leaves no chat running,
for measuring; any other copy starts with `AGENTVIEW_AWAKE=1`, which counts its window as shown and active so that its
timers (`shell/wake.rs`) also run behind the lock screen,
`--hidden` never shows the window, takes the focus or adds a Dock icon, while the bridge draws each frame it is asked for,
`--at <url>` uses a sandbox or stub that is already up, `--size 800x600` and `--theme dark` set the window,
`--large` adds the generated Mordin rows of a year of use (`scripts/audit/seed-large.ts`: 1,500 tasks, 1,000 meetings, 300 cards,
300 Library pages with 3,000 claims, 60 routines, very long titles and empty fields) and makes the sandbox's demo folder a
repository with 3,000 changed files, a folder of 5,000 files and a file of 50,000 lines (`scripts/audit/seed-repo.ts`); with `--stub`
it fills Mordin (`scripts/stub/hubLarge.ts`: 300 meetings, 150 open tasks, 80 Library pages, 100 memories, 40 routines, 500 cards), the
sessions list (29 chats in 4 projects, one, `c5`, with 2,000 messages; `POST /stub/chat` with `three` leaves one finished, one asking and one running) and the tool pages (`scripts/stub/large.ts`: 3,000 transactions, 150 positions, 300 watched symbols, 80 trips, 200 pull
requests, 300 sketches, 60 MCP servers), and
`scripts/desktop-test.sh stop <dir>` ends everything it started and deletes the folder with its logs; a start that fails keeps it. It refuses ports 7777 and 7790 and any address off this
Mac. `AGENTVIEW_SERVER` replaces `http://127.0.0.1:7777` as this Mac's server in the test copy, so the update row and This
computer stay off the live server too. `GET /stub/writes` on the stub lists the writes a click sent, and
`DELETE /stub/writes` empties the list. `bun scripts/desktop-idle.ts <dir> <page>...` counts frames and CPU per idle page; it needs an
unlocked screen, since macOS draws no windows behind the lock. `--binary <path>` starts an older build to compare with.
`bun scripts/desktop-steps.ts <dir> tasks tasks+week meetings+decisions` measures the CPU time of opening a page until its first
frame, the 300 ms after it (loading), a scroll step, a letter in its search field and, with `--hub=<sandbox hub>`, one changed
row from Mordin; it works behind the lock too. Openings are the mean of 5, or of `--times=<n>`. It stops with an error when a
view or a search field was not reached, and an unknown view prints the list of them. Compare release builds only: a debug build
is several times slower. The tool pages need the stub (`finance+transactions travel+trip usage+tokens mcp+tools sketches+all
pulls+pull`), the repository pages the sandbox (`changes+diff explorer+many editor+big`).
The stub's Mordin rows (`scripts/stub/hubRows.ts`) are a working week dated from the moment it starts: meetings behind, now and ahead,
three decisions that change an earlier one of their series, tasks, a Library, memories, routines with a failed run, board cards and Slack
chats. The stub keeps what a click writes, through Mordin's own merge, until it stops. `POST /stub/hub` with `empty` deletes every
row and with `filled` brings them back. An open window follows at its next `settle`. Finance keeps its
writes too (`scripts/stub/finance.ts`), and `POST /stub/finance` with `empty` leaves it without any data of yours, and with `stale`
with two holdings, no trades and no sync that worked since yesterday 22:41; the page has to be opened again to show it. A search there for `slow` takes 8 seconds. Deploy shows production up to date, staging 4 changes
behind and test being deployed. The first deploy of main is refused, because main gets one more change while the question is open. ⌘N (`keys cmd+n`) opens the page of a new chat (`newChat` in the state); `slow` in its words makes the start take 5 seconds, and `/stub/fail` fails it.
A prompt in the stub is answered (`scripts/stub/prompt.ts`): in Plan mode with a plan, and in Default mode the agent asks before each of
`command`, `edit` (60 lines with `long`) and `new file` that the prompt names, until Always allow. For `three files` it asks
once to edit one, make one and delete one, with 60 lines in the first for `long`.
`POST /stub/chat` with `waiting` makes the second chat ask a question until it is answered, `questions` three at once, and a saved chat opens with the first
chat's messages.
The chats `b1` to `b4` have builds on the engine: a plan, a running build, a question and a finished one. `POST /stub/engine` with `asks`
makes a task of `b2` ask, and `check` ends its feature with a check that waits for you.
Pull requests in the stub (`scripts/stub/pulls.ts`) are #6 with a failed check and a long review, #8 that passes and #9 without checks.
The task "The new search finds words with a hyphen" on the stub's Board has a sketch (`scripts/stub/boardSketches.ts`). `POST /stub/sketch`
with `drawing`, `failed` or `done` sets what its next version does. A change sent from the app is drawn in three seconds, and one
that starts with `fail` fails until Retry.
Source control in the stub is a repository in memory (`scripts/stub/git.ts`), and no git runs: a stage, a commit, an amend, an undo, a
fetch, a pull and a push change the lists, the counts and the history. `POST /stub/git` starts it again as `first` (2 commits to
push), `new` (a branch that was never pushed), `behind` (3 commits to pull; commit first, and the push is refused), `unfetched`
(the same, before a fetch saw them) or `conflict` (1 commit to pull, and that merge stops with two files in conflict). `blocked` has a change in the way of the pull,
`blocked-clash` one that does not fit afterwards, `blocked-new` a file that is not in git, and `blocked-conflict` one before a merge that stops. `slow-stage` or `failing-stage` holds the next stage for a step of `/stub/pace`. With `--large` ten files are changed. A written message, a fetch, a pull and a push take one
step of `/stub/pace`. For a failing hook send `hook` to `/stub/fail?path=/api/git/commit` or `.../push`: it stands for 30 lines of text.
To try Source control on real git, start `scripts/desktop-test.sh --hidden` without `--stub`. The file `sandbox` in the folder it
prints names the sandbox, and the open chat works in its `workspace/demo`, which is empty. Make that a repository, with a bare
repository beside it as `origin` and a second clone that plays the colleague:

```bash
w="$(cat <dir>/sandbox)/workspace"; export HOME="${w%/workspace}"   # so that git reads none of your own settings
git -C "$w" init -q --bare -b main shop.git
git -C "$w/demo" init -q -b main && git -C "$w/demo" remote add origin "$w/shop.git"
git -C "$w/demo" config user.name "Ada Lovelace" && git -C "$w/demo" config user.email ada@example.com
git -C "$w/demo" commit -q --allow-empty -m "Start" && git -C "$w/demo" push -q -u origin main
git -C "$w" clone -q shop.git grace   # with a name and mail of its own
```

After a change from outside, `click "Refresh"`, since a hidden window never becomes active. Compare what the app says with
`git -C "$w/demo" status`, `log` and `stash list`. The stop leaves the sandbox's folder, so delete that too.
`POST /stub/chat` with `idle`, `running [1-3]` or `streaming [1-3]` as the body scripts the stub's open chat and how many
chats run; streaming sends 20 appends a second. `POST /stub/build` makes the open chat a build in one state (`scripts/stub/build.ts`): `working`,
`permission`, `command` (a long one), `question`, `round`, `approval`, `limit`, `retry`, `blocked`, `paused`, `check` or `done`. For a build with
a design (`scripts/stub/design.ts`) the states are `design-choose`, `design-drawing`, `design-waiting` (three versions,
notes, an approved screen and a version whose file is gone), `design-redraw`, `design-spec`, `design-approval`,
`design-build`, `design-comparing`, `design-compare` (screens that wait, are accepted, sent back, not designed or without
a picture), `design-done` and `design-failed` (the turn that draws version 4 failed). There the server's own design code answers `/api/build/design`, so every act, Resume, Stop
and typed message has its real effect, and a turn it starts ends after a second. `POST /stub/send` passes server messages (one or a list, as JSON) to the
windows on the open chat, such as a `pending` card, and `POST /stub/get?path=/api/sessions` answers that path with the body.
The stub's code folder (`scripts/stub/project.ts`) has 25 files in 6 folders, 3,000 files with `--large`. Go to file, Search, the Explorer and
the editor work on it: a save, a new file, a rename and a delete stay until the stub stops. `POST /stub/file` with `changed` adds a
line to the file last read or saved, or to `?path=`, as another program would, so the next save finds it changed on disk.
`POST /stub/fail?path=/api/fs/*&status=500&method=POST` refuses the matching requests with the body as the error text (a path
that ends in `*` is a prefix; status and method can be left out), and `DELETE /stub/fail[?path=]` ends that. For a server that is gone, stop the
stub and start it again on its port. The state shows what a refusal left: the editor's `problem`, Travel's `unsavedNotes`, Deploy's
`refused` and `lost`, Settings' `unread` and `typed`, and the Search page's `unsaid`. `bun scripts/desktop-energy.ts <dir> <server> [state]...` puts a `--stub --idle`
copy in each energy state and samples frames, CPU, power and idle wakeups for 60 s; `as-is` samples it as it stands. It also
needs an unlocked screen for the frames.

`bun scripts/stub/buildRun.ts` runs a test build of the old loop (Codex and OpenRouter) with three tasks and two helpers in about 11 seconds, without the desktop app or an account: the
server's real build code on a scripted Claude (`scripts/stub/claude.ts`), in a temp home and repo. It prints when each task
ran and what Stop and a typed "pause" stopped, and fails when a free helper gets no next task or a pause leaves one running.
A build with a design runs beside it, from the choice over a pinned note and an approval to a screen sent back from Compare.

`bun scripts/stub/engineRun.ts` runs a whole build on the build engine in about 10 seconds, on a server and agent host of its own with a scripted
Claude (`scripts/stub/engine/fakeClaude.ts`), a temp home and a temp repo: a plan, another choice, Build all, three tasks at once, a question, a
restart of both processes in the middle, a screen sent back and the result. It prints the briefs each task got and fails unless that is exactly
one. `--keep` leaves the temp home with its logs.

A Mac cannot reach its own NetBird address, so the Mac you are on is recognised by its address and opens on
localhost.
Each Mac can carry a label, set in the desktop app under Settings > About > Mac name on that Mac (`macLabel` in its settings.json, at
most 64 characters, no control characters; empty goes back to the hostname). `/api/connect` answers the label as
`hostname`, read on each request, so the other Macs' lists show it
within their 5 s probe cache.

No Mac checks `origin/main` on a timer. `curl -X POST 'http://127.0.0.1:7777/api/update?all=1'` updates this Mac and
signals every other Mac on NetBird; the answer lists which ones got it. `POST /api/update` without `all` updates one Mac. Each Mac also
checks once, 2 minutes after its server starts. The Mac that runs Mordin restarts it when `assistant/`, `shared/` or the
dependencies changed. The update fast-forwards a clean `main`. When `/Applications/Mekk.app` (or `AgentView.app`, its name before the rename) exists and is older than its code (desktop or shared
changed since the commit in `~/.mekk/app-built.sha`, or no build yet), it builds the app in the background, once per commit
(the last one tried is in `~/.mekk/app-tried.sha`), and restarts the server when
`server/`, `shared/` or the dependencies changed. Local commits or edits stop the update. Before it fetches, an `origin` that ends in `agentview` moves to `mekk` once that address answers. `AGENTVIEW_NO_SELF_UPDATE=1` turns it off.

The desktop app updates itself. `GET /api/update` answers `{ app: 'ready' | 'building' | 'current' | 'none', built }`
(`built` is the commit in `app-built.sha`; 'none' without the app or with self-update off). The
GPUI app asks localhost when its window comes into view, every 5 minutes and every 30 s during a build, and shows "Desktop update ready" in its status bar when a build failed; clicking it sends `POST /api/update?app=1`, which tries again
(`nice -n 15`, `CARGO_BUILD_JOBS=2`, log in `~/.mekk/app-update.log`), and the item reads "Building desktop app"
until it finishes, or for at most 30 minutes, after which the build is stopped. Its pid is kept in
`~/.mekk/app-build.pid`, so a server restarted mid build still reads "building" and starts no second one. The build (`desktop/install.sh`, which stamps the binary with its commit) puts the new bundle
beside the installed one as `Mekk.app.new`, then swaps it in, deletes an `AgentView.app` beside it and writes `app-built.sha`. A commit that comes in during a build is built after it.

The running app then reads "Restart to finish the update", since its own commit differs from `built`; a click restarts it.
By itself it restarts once the window has been out of front (another app, hidden, a locked screen) for 2 minutes, and
asks every 5 minutes after that. It waits while Mekk is the app in front or you dictate. Text you typed is saved as on
any quit, the page and chat come back (`gpui-return.json`), and the window opens behind the others. A new copy that still
is another build does not restart by itself again (`desktop/app/src/shell/update/restart.rs`).

`scripts/start.sh` replaces an older (web view) build in `/Applications` with the GPUI app once: it runs
`desktop/install.sh`, writes `app-built.sha`, quits the old app and opens the new one. The GPUI bundle carries
`AgentViewUI = gpui` in its Info.plist, which is how the script tells them apart. The menu bar's Open Mekk and
notification clicks open the app by bundle id with their link; a link with `?chat=<id>` from localhost or a NetBird
host opens that chat in the window (`desktop/app/src/shell/link.rs`), any other link only raises it.

## Another Mac

To run Mekk on a second Mac, such as an always-on Mac mini, first do the parts that need you at the keyboard:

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
5. Skip this step on a Mac that is only used remotely: it needs just the server. Otherwise
   `brew install rustup && rustup default stable`, then `sh desktop/install.sh`, which builds the desktop app
   and installs it at `/Applications/Mekk.app`
6. Tell me to turn on Open at login in the Mekk menu bar menu,
   click Allow in Chrome's remote debugging prompt, and add the MCP servers (`claude mcp add`, then `/mcp` to sign in)

The mini does not run local databases, so leave out the `*_local` MCP servers.

The start scripts used to sit at the repo root. A Mac set up before they moved to `scripts/` keeps starting: its
`dist/AgentView.app` runs `./serve.sh`, and the root `serve.sh` execs `scripts/serve.sh`. To move it to the new path,
run `scripts/start.sh`, which rebuilds the app. When the launchd
job still runs a binary from another folder (the repo moved, a second clone ran `scripts/start.sh`, or the bundle still had its old name `AgentView.app`), the script boots
it out and writes the plist again for the current folder (`scripts/barJob.sh` makes that call).

The launchd job (`no.pradhan.agentview.bar`) starts the menu bar app at login and again within 30 seconds of a crash or
a kill (`KeepAlive` with `SuccessfulExit` false). After Quit in its menu Mekk stays closed until you open the desktop
app, run `scripts/start.sh` or log in again. So a Mac reached only over NetBird needs somebody at it after a Quit. A
copy opened by hand hands over to the job, so a crash of it is covered too. A Mac whose job still starts Mekk after Quit
gets the new job from one run of `scripts/start.sh`, which also builds the new menu bar app. To unload the job until the
next login, run `launchctl bootout gui/$(id -u)/no.pradhan.agentview.bar`.
