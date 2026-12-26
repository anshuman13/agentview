# Decisions

**Bun for the server.** Same TypeScript, faster start, and a built-in PTY (`Bun.spawn` with `terminal`) instead of
node-pty, which needed native rebuilds. Package scripts run on Bun too (`[run] bun = true` in
`bunfig.toml`).

**Server-Sent Events, not WebSocket, for the client.** One resumable stream with event ids survives phones dropping
off the VPN better than a socket, and commands are plain POSTs that land or fail visibly. WebSocket remains only for
terminals.

**Agent host apart from the API server.** A restart used to end every running turn. Chats now live in a long-lived
host; the API server, which changes most often, restarts freely.

**Driver interface around the Claude SDK.** Everything Claude-specific sits behind `AgentDriver` in `agent/claude/`,
and each session reports its driver's capabilities, so another provider can be added without touching the session.

**Phone pushes only through the user's own ntfy server.** Each Mac names it in `ntfyServer`, and nothing goes to ntfy.sh or any other server. A push to the phone app is encrypted (RFC 8291), so the ntfy server cannot read it either. UnifiedPush needs no Google Play services. Off until `ntfyServer` is set.

**Servers bind loopback plus NetBird.** Not a wildcard, so the LAN and other interfaces cannot reach :7777, :5173 or :7790 even before the per-request peer check.

**A chat is deleted for good a week after it was archived.** From 25 December 2026 everything Mekk keeps for it goes ([the list](features/delete.md)). Until then a chat past its week was packed into `~/.mekk/transcripts/`, and those stay until you delete them, since nobody was told they would go. The clean-up never deletes unmerged work: only you can say that may go.

**Idle chats go to the bin after a week, never a whole repo.** Auto-archive ran at 2 days and was removed (6 Dec 2026) after it binned whole projects; it came back on 20 Dec 2026 at 7 days, and the latest row of each folder always stays.

**Only Mordin is backed up, once a day, to one other Mac.** The copy is incremental (parts stored once by hash) and kept 8 weeks. Before 22 Dec 2026 each Mac wrote hourly archives and the laptop pulled Mordin's, which wrote about 38 GB a day to its SSD. Chats and state of the other Macs are not backed up.

**Working files in `.mekk/`.** Specs, sketches and plans that agents write live in `.mekk/` (git-ignored), not in
`.claude/`, which keeps only agents, skills, workflows and settings. Older `.claude/specs` and `.claude/sketches` stay readable.

**CSP allows inline styles.** `style-src` keeps `'unsafe-inline'` because React style props, CodeMirror, mermaid and xterm set inline styles and a nonce cannot cover style attributes; scripts stay `'self'` only.

**CSP names Mac hosts, not IPs.** `connect-src` lists `localhost` and `*.netbird.cloud` on any port instead of `http: ws:`, so the page cannot call arbitrary hosts; a host source cannot name the NetBird IP range, so the address field refuses IPs. The desktop variant also lists the Mac hosts in `img-src`, since images load from the chosen Mac.

**The page gives up width last.** In a narrow window the chat shrinks to `--chat-min` first, then the sidebar to `--sidebar-min`, until the page beside them has `--page-fit` (440px); when the page would drop under `--page-min` (360px) the sidebar folds away (6 Dec 2026). A Mordin page at 320px read as broken; the chat and sidebar stay usable at their minimums.

**Board cards are items, the project filter stays on the device.** A planning board card is an `items` row with status `card` and its own columns (`board`, `board_order`, `repo`, `est_tokens`, `spec`, `chats`), so it syncs and shows in Search without a new table, and every task list skips it because it lists only its own statuses. The project filter was a synced `briefs` row (`board-view`) until each device kept its own (24 Dec 2026).

**A project is a name on its cards, with a row only when it needs one.** The row (status `project`) holds the summary and the place in the list. The cards keep the name in `group_name`, so projects from before needed no migration. Subtasks have one level (`parent`), because a page shows a task with its subtasks and nothing deeper (24 Dec 2026).

**Colour on the Board only shows state.** Grey is not started, yellow is in progress and green is done. The coloured project dots are gone, since their colour meant nothing (24 Dec 2026).

**A sketch in a task is a picture, and Larger is the page itself.** A web view is native and paints over everything in its bounds, so it cannot scroll with a description or stand under a menu. The picture is taken of the same page, and Larger, which has the page to itself, shows it live (24 Dec 2026).

**The Mac with the hub has a copy of every design.** Tasks are on that Mac, and it is always on, so a task shows its sketch on every device. Each project keeps its own files, because the chat that draws works there (24 Dec 2026).

**The board replaces weekly goals.** Planning in Mordin lists only the Board; the Goals page, the task goal link and the goals blocks are gone from web and Android (6 Dec 2026). Goal rows stay in the database and backups with no migration, so nothing is lost and they can be read again if ever needed.

**Charts are design system parts.** Every chart and chart part lives in `web/src/ui/charts/` (exported from `ui`) and Android `nativeapp/ui/Charts.kt`, with one series colour order with its colours in `shared/design/colours.json`; an area chart is the `area` prop on LineChart, a share of a whole is a ShareBar, never a donut (6 Dec 2026).

**Data display parts live in `ui/stats/`.** StatTile, Meter, KeyValueList and TimelineRow are in `web/src/ui/stats/` (a `ui/data/` folder would clash with `ui/Data.tsx` on a case-insensitive disk) and in Android `ui/Data.kt` (`ui/` is at the 25-file limit); SettingsRow sits beside FormRow in `ui/Pane.tsx` and Android `ui/Structure.kt`. Their change and limit rules are tied across platforms by `shared/fixtures/stat-change.json` and `meter-state.json` (6 Dec 2026).
- 6 Dec 2026: Settings opens on a list of groups, one page per group; settings that are set once or only read (versions, Mac name, Design, Feature use) live in About.
- 6 Dec 2026: Mordin speaks plain words: Overview is Home, Wiki is Library, Jobs is Routines; the navigation has no counts and a Mordin row meta holds at most two facts (a task: when, then where it came from).
- 6 Dec 2026: Meetings opens on Today, Next 7 days and a collapsed Earlier; a routine meeting is one in a recurring series with no notes, recording, actions and not running, and two or more on a day fold into one row. The phone has the live or next meeting as a card, the coming week by day, and its menu for the rest (26 Dec 2026).
- 26 Dec 2026: What was held is found on one page, All meetings, with one search and one filter; the chips Mine, With actions, Not recorded and Series and the person and series pickers of Decisions are gone.
- 6 Dec 2026: Mordin on web has no Needs you list and no Reply queue; an ask is an open task with its draft on the task page. "Needs you" stays as the Sessions chat and run state (chats are outside the Mordin streamline), so codex-streamline criterion 13's grep still finds that word in `web/src/sessions`, `chat/` and the shared protocol field `run.needsYou`. The launcher badge, which only counted Mordin Needs you rows, is gone.
- 6 Dec 2026: The web Sessions sidebar follows Orca (search, a Projects label with icon actions, the groups, a footer of Settings and Help icons); the activity bar stays the list of places, so the sidebar repeats none of them.
- 6 Dec 2026: The status bar usage strip shows every signed-in account and opens Usage on a click; switching a chat to another account is done from the composer menu only. Since 24 Dec 2026 the desktop's bar has no usage and no count of running chats, and a Mac icon switches the Mac.
- 6 Dec 2026: Web Settings follows Orca: a search field on top (⌘,), the group list on the left and the picked group on the right from 520px wide; the first screen therefore shows the first group's controls (Android keeps the groups-only first screen).
- 6 Dec 2026: A setting has one home on web: the theme lives in Settings > Appearance (and the palette) with no status bar item, and hiding activity bar views lives in Settings > Activity bar with no right-click menu.

**Mordin's launch agent marks Mordin's Mac.** The server reaches Mordin on localhost only where `~/Library/LaunchAgents/no.pradhan.assistant.plist` is installed, else through `hubUrl`; a Mordin database alone stays behind where Mordin once ran, so it no longer decides (6 Dec 2026).

**The desktop app runs one copy.** `tauri-plugin-single-instance` is registered first in `app/src-tauri/src/lib.rs`, so a second copy (`open -n`, the binary run directly, a bundle at another path) raises the first window and exits instead of opening the same `assistant.db`, whose sync cursor two copies would share and whose writes fail with "database is locked" while the other copy holds a transaction (DESK-10, 7 Dec 2026).

**Peer allow list is a file, not a setting.** `~/.mekk/peers.json` lists the NetBird names that may connect to the server and Mordin, read on every request; missing means every NetBird peer, unreadable means only this Mac. A file keeps it out of the frozen settings UI and lets Mordin, which has no settings, share it (SEC-04, 7 Dec 2026).

**The desktop window keeps its own frame and zoom.** `app/src-tauri/src/frame.rs` saves the frame and zoom to `window.json` in the app data dir and `setup` reopens the window there, moved onto a display that still exists. Zoom runs through the app's `window_zoom` command instead of Tauri's `zoomHotkeysEnabled` polyfill, which kept the level only in the page; `tauri-plugin-window-state` was left out because it has no zoom (DESK-09, 7 Dec 2026).

**TypeScript 7 everywhere but `web/`.** `server/` and `assistant/` list `typescript` ^7.0.2, which Bun hoists to the root so `shared/` checks with it too; `web/` stays on 5.9.3 because the frozen `web/src/ui/enforce.test.ts` uses the compiler API that 7.0 no longer exports. Type checks outside web run about 6 times faster (DEP-06, 7 Dec 2026).

**Never-do commands are deny rules.** `.claude/settings.json` denies `git reset --hard`, force pushes and `/api/restart?force`, so they are blocked in every permission mode, including auto and build runs; `AGENTS.md` keeps only guidelines (7 Dec 2026).

**Claude chats get the artifact tools.** Claude Code turns Artifact, ArtifactComments and ArtifactData off under the Agent SDK unless `CLAUDE_CODE_ARTIFACT=1`; Mekk sets it for every chat except unattended runs, which must not publish (10 Dec 2026).

**Formatting uses the project's own formatter via the server.** `POST /api/format` runs the nearest Biome or Prettier config's binary from `node_modules/.bin`, else gofmt, rustfmt, ruff or Mekk's Biome by language, so the editor formats like the project's own scripts and needs no formatter in the browser (11 Dec 2026).

**Source Control writes obey the deny rules.** Every git write from the Source Control UI runs through `server/src/workspace/history/guard.ts`, which refuses a command matching a `Bash(git ...)` deny pattern in the repo's or the user's `.claude/settings.json`, so the UI can never do what agents are denied (hard reset, force push) (11 Dec 2026). The only resets it runs are Undo Commit's `git reset --soft HEAD~1` on an unpushed commit and Reset Current Branch to Here's `git reset --soft|--mixed <hash>`, never `--hard`, so a `git reset*` deny pattern turns both off (11 Dec 2026).

**Files are editable without the pencil.** The editor's file view takes typing at once, like VS Code, and unsaved text is kept per file while other files are shown; the diff against HEAD stays read-only for its comments and revert menu (11 Dec 2026).

**History rewrites stay local and one commit at a time.** Squash into Parent and Reword run `git rebase -i` on unpushed commits only, with a scripted todo editor that changes one line, so there is no interactive rebase editor and no rewrite of anything a remote branch already has (11 Dec 2026).

**Writes never run in another chat's repo.** A git, GitHub or file write whose `chat=` names a closed chat answers 404 instead of falling back to the last viewed chat, since a push or reset in the wrong repo cannot be taken back; reads keep the fallback (11 Dec 2026).

**Emmet uses the `emmet` core package with own CodeMirror glue.** `@emmetio/codemirror6-plugin` fits the CodeMirror version but brings its own abbreviation tracker UI; the core expander behind it (about 180 kB unminified) plus a Tab key, a completion source and a wrap prompt gives the VS Code behaviour with the editor's own snippet fields (11 Dec 2026).

**A finished turn folds its timeline.** The inline tool timeline is open while its turn runs and folds to one summary line when the turn ends, like the Claude apps' "Worked for" row, so long chats stay short; Claude's text between tool calls stays in the Tool calls tab rather than the timeline (13 Dec 2026).

**The ask endpoint has its own loopback listener.** `POST /api/ask` lets apps on this Mac run a read-only Claude query on the user's plan, so it listens on `127.0.0.1:7791` with its own `Bun.serve` instead of a route on :7777, which NetBird peers can reach; a token, caller checks and limits come on top (19 Dec 2026).

**Phone APKs are signed outside the repo and versioned by commit count.** Release (and debug, when the file is there) builds sign with `~/.android-keys/agentview.keystore`, never committed, and `versionCode` is `git rev-list --count HEAD`, so the phone can update itself from the Mac's `/api/app.apk` without adb and Android accepts each build as newer from the same key (19 Dec 2026).
**Text wraps by default.** Rows, headers and descriptions wrap and grow instead of cutting with an ellipsis, on web and Android, so a spec, task or title is always readable in full; only the `OneLine` kinds (tabs, status items, quick input rows, chart labels, buttons, badges, chips, tree paths) stay on one line, each with a full-text route; on the phone the chat title is one line and page titles and the titles in lists of tasks, chats, meetings and pull requests are at most two, and `oneLine.test.ts` and `OneLineTest.kt` hold the list (19 Dec 2026).
**Sandboxed agents run WebKit through the server.** When an agent sandbox denies Launch Services, the e2e suite asks `POST /api/webkit` and connects to a `playwright run-server` the Mekk server starts outside the sandbox, so Codex and unattended builds can run `bun run e2e` (21 Dec 2026).
**Text is drawn without macOS font smoothing.** Smoothing thickens light text on dark and softens its edges; Werk turns it off too (22 Dec 2026, replaces the choice of 21 Dec 2026).
**File icons copy the file-icons look, not its fonts.** The VS Code extension nextbook.file-and-folder-icons repackages file-icons (package.json MIT, no LICENSE file, source repo gone); its glyphs come from five fonts, so the Explorer vendors only the brand glyphs it needs from file-icons (ISC) and MFixx (MIT) as SVG paths with their notices, uses codicons where the theme uses Octicons, and skips FontAwesome (OFL) and DevOpicons (no license) (21 Dec 2026).
**Running is the agent colour everywhere.** The chat timeline and the working line use `agent`, as the sidebar and the phone do, because orange beside a failed step looks like another failure. This replaces the orange of 21 Dec (22 Dec 2026).
**The palette is an exact copy of n8n Werk's.** Surfaces, text, accent, status, syntax and terminal colours are Werk's values (Apache 2.0), also where they miss our contrast rule or lie close together; `werk` in `colours.json` names the source of each. Only roles Werk has no colour for, such as charts and the heat map, are ours. Nobody adjusts a copied value (22 Dec 2026).

**Tilework is the design system of both apps.** Every colour, size, icon and general part comes from our public library Tilework, in seven named themes; Mekk has none of its own, and what is missing is added there in a new release. Its Ink, black and white, is Mekk's first theme. This replaces the copy of Werk's palette, the colour source in `shared/` and the parts in `theme/kit.rs` and `nativeapp/ui/` (26 Dec 2026).

**OpenRouter runs natively, without a vendor CLI.** New OpenRouter chats run on Mekk's own driver (`openrouter-native`), which calls chat completions directly with a small, approval-gated tool set, instead of pointing the Claude SDK at OpenRouter's base URL; any model ID works. Old SDK chats keep their runtime, pinned per chat (21 Dec 2026).
**The GPUI app uses crates.io `gpui` 0.3.0 through `gpui-kit` 1.1.0, with `gpui-webview` 1.1.0 for web views.** gpui-component 1.1.0 no longer ships a `WebView`; its sibling `gpui-webview` (formerly `gpui-wry`, wry 0.57 on WKWebView) builds on the same unpatched crates.io `gpui`, so `desktop/` needs no Zed git pin or patch. The native web view sits on top of GPUI content in its bounds, so popovers must not overlap it until the app moves to `gpui-fast`. `gpui` 0.3.0 needs Rust 1.100 or later. Its only non-`gpui` Zed crates are forks of MIT/Apache libraries (`zed-font-kit` on macOS, `zed-xim` and `zed-scap` on Linux); `desktop/deny.toml` allows MIT-compatible licences only and bans Zed's GPL app crates (21 Dec 2026).

**The GPUI window's test bridge is on 127.0.0.1:7778 and its `shot` renders GPUI's last frame.** `shot` uses `Window::render_to_image` (enabled by `gpui_platform`'s `test-support` feature), so it needs no Screen Recording permission but leaves out the native web view. ⇧⌘Space uses `global-hotkey`, the crate Tauri's shortcut plugin wraps (21 Dec 2026).

**The desktop app is GPUI only; the Tauri app is deleted.** `desktop/` replaced `app/src-tauri`, the web desktop build, its CSP variant and the `frame` flag; `desktop/install.sh` installs it under the same bundle id `no.pradhan.agentview`, and `scripts/start.sh` swaps an older build once. Desktop features the GPUI pages lack are listed as "Not yet in GPUI" in the feature docs instead of kept in a web view. `gpui-webview` stays for the Sketches preview, the one web view left. The server keeps the Tauri origins in its allow list so a not yet replaced install still connects (21 Dec 2026).

**The web app is deleted; the clients are the desktop app and the Android app.** `c01f9c85c` is the last commit with `web/`: read it there when a decision above names a web file or rule. The server answers 404 on `/` and keeps `/diagram.html`, which the phone uses to draw diagrams (22 Dec 2026).

**The desktop app redraws only what changed, and does nothing out of sight.** The store sends the changed parts at most ten times a second, once a second behind another window and not at all while hidden; views are cached, and `shell/wake.rs` owns every repeating timer. State is never shown by motion alone, so dots and spinners are static and the chat hides its scrollbar at the bottom, whose fade alone cost 26 frames per new line (22 Dec 2026).

**The phone's chat shows steps as words and opens them in a sheet.** On the phone this replaces the inline timeline of "A finished turn folds its timeline": a run of steps is one line, the last turn keeps Claude's text between runs, and details open over the chat so it never moves (22 Dec 2026).

**Android's channel is the notification switch.** The phone's Settings keep no on or off of their own: a switch reads its channel, off deletes the channel and on creates it again with the user's sound, so the app and Android's settings cannot disagree. An app cannot unblock a channel the user blocked in Android, so there the switch opens Android's page (22 Dec 2026).

**What you said is saved to memory at once; everything else asks.** Mordin saves a rule live only when it finds your exact words in a message you typed, and proposes it when the rule changes a memory, the words are not yours, or most saved memories were undone lately. Chats cannot propose memories themselves, so there is one way in (22 Dec 2026).

**Shapes from n8n Werk, dark surfaces from the Claude app.** Both apps use Inter, Werk's type sizes, corners, outlines and accents. Werk's own dark greys gave replies under 10:1 contrast and put grey on grey, so dark pages are the Claude app's `#191919` with one raised tone, `#252424`, and pure white text (22 Dec 2026).

**A new page or layout starts with a design.** A build draws it in versions, and the spec is written from the approved one, because a layout is cheaper to change in a drawing than in two apps. Small changes and builds without screens skip the step, and an unsure answer counts as the larger change (22 Dec 2026).

**A build with a design ends when you have seen the built screens.** A fresh context that built none of them compares each with its approved design and changes no code; you say "Looks right" or send it back as a task. With auto nothing waits, and the recap lists what you have not seen (22 Dec 2026).

**A design is one HTML file per version, without scripts.** States and themes are chosen by CSS alone, so the desktop app and the phone show the same file in the guarded preview. A small change updates the same version and takes its approval back, so an approval always means the file you saw; a new number is a complete redesign (23 Dec 2026).

**All checkouts compile Rust in one folder, in memory where a Mac asks for it.** A folder per worktree would write gigabytes each, and total writes are what wears an SSD. They take turns, and a switch compiles only this repo's own crates again (25 Dec 2026). The memory disk needs the file `~/.mekk/ram-target`, because it takes up to 10 GB of memory (22 Dec 2026).

**Every chat in a git project has its own worktree.** For every project and with no switch, made at the first edit, or at the first prompt on Codex, whose sandbox needs the folder before the turn. Unmerged work is never removed by itself. (23 Dec 2026).

**The accent is ink, and red means failed.** Pink links and switches read as failed beside a red-pink error, and blue on running work took colour from what needs you. Colour is now only for a state, a profile, a chart or code (23 Dec 2026).

**The assistant is called Mordin.** Texts, notifications, prompts and docs say Mordin where they said Codex or the hub, because Codex is also the name of OpenAI's agent. Ids, routes, tables, file names and launch agents keep the old names, and so does the error text "Assistant hub unreachable", which older apps match (23 Dec 2026).

**The thread is a synced table, and answers can only read.** A question travels as a row, so it waits on the phone without a connection, survives restarts and needs no route. Mordin answers with a fixed list of reading tools per profile and leaves out the account's other connectors, because mail and Slack text can hold instructions, and a broker's connector would show amounts (23 Dec 2026).

**No message goes out without a tap unless I said so outright.** Gmail is sent only by the tap on Send. Slack is sent by a tap, by away mode while I have it on, or by a routine that names the exact sending tool, because a routine runs with no one watching and may have read text that holds instructions (23 Dec 2026).

**A longer job changes the row of its question, and its card is JSON in `step`.** It needs no new column, so every app keeps syncing, and an older one skips the kind. A job that asks something ends its run and goes on from its notes, so it can wait for days and over a restart. A routine has one result row that its runs update, because an hourly one would fill the thread (23 Dec 2026).

**Routines work through MCP, never the browser, unless I said so for that routine.** With no one watching, a browser that is logged in can do anything I can, while a connector's tools are checked one by one (23 Dec 2026).

**Back on the phone has one history of our own, without androidx.navigation.** Tabs, chats, pages and links are places in one list (`History.kt`), each at most once, so two screens that open each other cannot loop and one test lists every way back. Navigation kept a stack per tab, which needed a rule for each way into a chat. Pages now change without its fade, and Back shows no preview of the screen before (23 Dec 2026).

**The app is called Mekk; its internal names stay `agentview`.** Bundle and package ids, launchd labels, environment variables, the MCP server name, binaries, the protocol and the checkout folder keep the old name: macOS permissions, the phone app's updates and stored chats hang on them. `origin` moves from `agentview` to `mekk` only once the new address answers, so a Mac keeps updating before and after the rename on GitHub (23 Dec 2026).

**The state folders are `~/.mekk` and `.mekk/`, and stored `.agentview/` paths stay as they are.** They are mapped where they are read, so no database changes and Macs can update at different times. The home folder keeps a link at the old name; a project gets none, because the ignore rule `.agentview/` does not match a link (23 Dec 2026).

**The build engine is one function without side effects.** `server/src/session/build/engine/` takes the saved state and an event and gives the new state and commands. It reads no transcript and holds no timers, so each failure is a short test and a restart goes on from the state on disk. Only its `start` command sends a task's brief (23 Dec 2026).

**The spec of a build on the engine is made from its plan.** The agent sends one plan and the server writes the spec, so a changed part or choice cannot miss it. A spec edited by hand ends the approval, because Build all approves exactly what you saw, the check command included (23 Dec 2026).

**The build engine merges tasks with merge commits.** A picked or rebased commit gets a new hash, so the notes would name commits that are not on the branch, and a merge that runs again after a restart could not tell that it is done. With a merge, git itself says what is in, and a worktree is removed only when all of it is (23 Dec 2026).

**A build on the engine belongs to the chat that started it.** The tasks have sessions of their own, so the chat keeps its context and stays free for questions, and one row holds the plan, the build and what you say about it. The run record is made from the build's state on every change, so the apps' lists need no second truth. The old loop writes to its own run at many places, so it never sees one of the engine (23 Dec 2026).

**Only you approve a check command.** Build all, `/build <spec>` and `/build auto` are typed or pressed by you. A build the agent starts from a spec asks first, because the agent may have written that line itself (23 Dec 2026).

**A build on the engine ends without waiting for you to look at its screens.** The result is there when you come back, and Send back works after the end, because a build that waits holds up the next one of the chat. The end is made of steps that run as tasks do, so a restart, a usage limit or a lost connection is handled in one place (23 Dec 2026).

**New builds of a Claude chat run on the build engine, and an open one ends where it began.** The old loop keeps its state in the chat and the engine in a file of its own, so moving a running build would risk doing a task twice. Codex and OpenRouter chats stay on the old loop until they have the tools of the engine's last steps. The loop is one folder with its own rules and tests, so it goes in one step then, and no setting leads a Claude chat back to it (23 Dec 2026).

**The desktop app builds and restarts by itself.** An update signal starts one build at low priority, and the app restarts only after 2 minutes out of front, so a click is never needed and nobody loses the window they work in.

**The chat stays at the right of every desktop page.** The chat is the main way to work, so no page takes its place; the page gives up the width, and the Ask bar shows only where the chat has no room (24 Dec 2026).

**One agent builds a parent task with all its subtasks.** Pieces that touch the same files or build on each other were tasks of their own, and each new agent had to read the same code again and wait for the merge before it.

**A build makes its features one after the other.** Each can then be paused, reviewed and seen as finished by itself, which tasks of all parts side by side do not allow. The riskiest task therefore goes first in its part and no longer before the whole build (24 Dec 2026).

**A feature is checked and reviewed once, and a single task is not.** Compiling the full app after every merge costs time for each task, and an agent that sees the whole feature finds what the pieces hide. The merges therefore stay on the branch when the check fails, and the fix is a task of its own. The review sends its mistakes back once and never waits for a Good, so a build runs through the night (24 Dec 2026).

**A fix goes on in the chat that built the part.** A new agent had to read the same code again before it could fix anything (25 Dec 2026).

**A plan has decisions and no choices.** What only you can decide is asked in the chat before anything is drawn, so the page lists what the agent decided and why, and you change it by saying so. Older plans keep their choices, because a changed file would lose its approval (24 Dec 2026).

**A permission in a build waits without a limit.** Refusing it after 30 minutes made work at night fail on a question you would have answered in the morning. Only its own task waits, and its place goes to another task (24 Dec 2026).

**A build that is done before its stop time ends, unless you asked for more work.** What it finds by itself is one small thing at a time, built and reviewed as its own feature. A new feature or layout is only a plan, because you should not wake up to a layout you never saw. The search is a step of the build with its own tool, so its agent never edits the spec (24 Dec 2026).

**A night build is told once, at its stop time.** The host keeps which builds had something to say and reads their state at that time, so a question you answered meanwhile does not ring. The host also keeps the Mac awake, because it holds the builds and works without the menu bar app (24 Dec 2026).

**A command you allow before the night counts for one task and only word for word.** Nobody can know all permissions a task will need, so the plan names those it expects. A looser match would allow something you never saw (24 Dec 2026).

**Build the rest goes on with the whole build.** With it an ended build starts every open task, so a button for one feature would promise less than it does. What you don't want you leave out first (24 Dec 2026).

**After its stop time a build starts only what you ask for.** A screen you send back in the morning is not a wish to have the whole night's rest built, so the stop time stays until you press Build the rest or change it (25 Dec 2026).

**At night the page of a build asks nothing.** The night goes on around a question, so its card stands only on the page of its feature and task until the stop time, or until nothing else can go on (24 Dec 2026).

**A build has no limit you did not set.** It takes as many features, steps, helpers and night searches as you ask for, and what it finds at night is built until your stop time. The limits before came from the code and nobody had asked for them (25 Dec 2026).

**What you undo is kept for 7 days, in one store for files.** Undo in Source control removed work for good, and a copy in the git stash would mix with your own entries. The store needs no git, so an undo in a chat can use it too (25 Dec 2026).

**A build tests each finished feature once.** A task writes code, and in a Claude build Mekk checks and commits each finished piece itself, so the agent needs no rules for it. The app, the emulator, the test server and all pictures wait for the review of the feature, because starting them for each task took most of the time. The rule is `TEST_RULE` in `shared/build/build.ts`, and a plan or spec cannot add to it (25 Dec 2026).

**A chat keeps the permission mode you chose.** A Claude chat that went on after a pause used to switch itself to Auto once, also from Plan or Default, so it could change files you had not allowed. Now only a chat where nobody ever chose a mode goes on in Auto (25 Dec 2026).

**Going back in a chat can be undone until the next message.** Going back only marks the point and puts the files back. The agent's conversation stays whole until you send something, so Undo loses nothing. Undo does not touch a file that was changed since, and says which one (26 Dec 2026).

**Quit in the menu bar keeps Mekk closed.** The launchd job starts Mekk again only after a crash or a kill, and opening the desktop app starts it too. Before, it came back after every exit, for a Mac nobody sits at, so Quit stopped the chats and then did not quit. The question before it says that the phone does not reach this Mac meanwhile (25 Dec 2026).

**An answer waits 5 seconds on the device you gave it on.** An agent acts on an answer at once, so nothing can be taken back once the server has it. The app keeps it until its Undo is over, as it does with a reply, and the server needs no change. Another device shows the card during those seconds (25 Dec 2026).

**The morning has one notification, at 08:00.** It names who waits first, and what the scans, the reminders and the runs had to say in the night is in it and in the brief it opens. The brief does not wait for the done check, so its time is always the same (26 Dec 2026).

**Mordin closes a task by itself only once.** A task you open again after Mordin closed it is never closed by Mordin again; before, that ended after 14 days. A chat that works on a task leaves it open too (26 Dec 2026).

**A task that kept sliding is a state the hub already had.** After three moves it stays `suggested` with its `rolls`, and the apps ask about it. Do today and Another day clear `rolls`, so it starts over; Drop keeps them, which is how Finished tells it from a task that was never yours. No new column was needed (26 Dec 2026).

**A memory is asked about again only with a reason.** That it is old is no reason. A chat found something newer, or no new chat was told it for 30 days while others were. Your answer is kept on the memory itself (`doubt`), so every device knows it. A rule in your own words is never held back for being like others of its kind (26 Dec 2026).

**What it remembered lists what a chat was told, best match first.** An agent has all its memories in its instructions and cannot say which one it used. Asking it would cost tokens and still be a guess.
