# Architecture

## Processes

Three processes run on each Mac, and Mordin runs on the Mac mini:

| Process | Where | Role |
| --- | --- | --- |
| Menu bar app (`dist/bar.noindex/Mekk.app`, from `app/menubar/`) | menu bar | Starts the API server, restarts it when it exits or fails its health probe |
| API server (`server/src/index.ts`) | :7777, ask on :7791 | The apps' API: event stream, files, git, terminals, GitHub, Deploy |
| Agent host (`server/src/host/main.ts`) | `~/.mekk/host-<port>.sock` | Every chat and its agent process (Claude SDK, Codex app-server or native OpenRouter turns) |
| Mordin (`assistant/src/server.ts`) | :7790, Mac mini | Tasks, meetings, wiki, jobs (see Mordin) |

The menu bar app is built from `app/menubar/AgentViewBar.swift` by `scripts/start.sh`. Its watchdog probes `GET /api/health` every 30 seconds and restarts the API server after four failed probes in a row;
a probe passes only on a 2xx answer (`app/menubar/Health.swift`), so a server stuck answering 500 or 503 is restarted
too. No failure counts while a desktop app build holds a live pid in `~/.mekk/app-build.pid`, since the build is
what slows the server. "Open Mekk" and notification clicks open the installed desktop app with the chat link, or say that it is not installed
(`openPlan` in `app/menubar/Open.swift`). `app/menubar/check.sh` tests both with a small `swiftc` main and checks that the bar app still builds; run
it when `app/menubar` changes.

Quit in its menu asks `GET /api/busy` which chats are at work (`busyList()`), names them and offers "Keep Mekk open" first (`app/menubar/Quit.swift`).
With none at work it closes at once. When the server does not answer while an agent host runs, it asks too. Signing out never asks. The app
then exits with 0, which launchd does not start again; opening the desktop app does (`desktop/app/src/shell/menubar.rs`).

The API server starts the agent host in its own process group. The host owns every chat and its agent process and listens on `~/.mekk/host-<port>.sock` (a stale socket file is
only replaced under the `host-<port>.sock.lock` pid lock, so of two hosts starting together one serves). The serving
host writes its pid to `host-<port>.sock.pid` and removes it on a clean exit; Quit in the menu bar app sends that pid
SIGTERM (the host saves `restore.json`), waits up to 5 s, then stops the rest of the host's group (its CLIs). Its log is
`~/.mekk/logs/host.log`, moved to `host.log.1` at start once it passes 20 MB (the menu bar app does the same for its server log). Requests and broadcasts travel as newline-delimited JSON (`server/src/host/protocol.ts`, framing in `server/src/socket.ts`).

## Restarts

- Restarting the API server (menu item, `POST /api/restart`, a file change under `bun run dev`) leaves the host and
  running turns alone. Clients reconnect and resume.
- The host hashes its own import graph at boot. On a restart request, and whenever an API server connects, it
  restarts only if that hash changed, and only once no chat is busy: no turn running, no background agent, no build
  task running and no approval waiting (`busyList()` in `host/lifecycle.ts`). The caller's own turn counts as busy
  until it ends. While a restart is pending, builds hold their next task (`Runs.holdSteps`) and the new host starts it. When another chat
  keeps the restart waiting for 3 minutes, builds go on until that chat is idle.
- `POST /api/restart` returns `{ restarting, waitingOn: [{ id, title, why }] }`; `GET` returns the same while a
  restart is pending and `DELETE` cancels it. The host rebroadcasts `waitingOn` in the `restarting` message when the
  list changes. The phone shows a dot on its menu button while a restart is pending. The desktop app shows
  nothing.
- The wait ends at 30 minutes (`?timeout=<minutes>`, 1-120). At the deadline the restart is cancelled, not forced:
  clients get a notice and a push "Restart cancelled: <chat> still busy after 30 min. Force it with ?force".
  `?force` (alias `?now`) restarts the host at once and ends running turns; `?full` restarts it even when its code is
  unchanged, still waiting for idle.
- Background tasks (workflow runs, background agents, `run_in_background` shell commands) hold the restart like
  running turns do.
- Before exiting, the host writes `~/.mekk/restore.json` (open chats, crons, queued messages and any stopped work: the
  tasks that were running and whether a turn was in progress); the next host reopens them from there and asks
  each chat with stopped work to resume it. A crash skips that, so a second after a change the host also writes every open chat
  with its crons and queued messages (without stopped work), and a crash loses none of them. The queue
  (`session/messageQueue.ts`) comes back waiting for Send now or for the usage reset it had (`held`), or goes on behind
  the resumed turn. `session.queueHeld` tells clients that it waits, with the reset time in `until`.
- Tries and jobs are runs (`session/build/runs.ts`) in `~/.mekk/runs.json`. The host broadcasts them as `runs` messages, the API
  server caches them like the chats and sends them to clients (last 10 rounds each).
- The build engine (`session/build/engine/`, for the builds of Claude chats) runs each task of a build in an agent
  session of its own. `engine.ts` decides, `runner.ts` carries it out and `taskAgent.ts` turns what one session does into events.
  `host/engine.ts` opens the sessions and keeps each build in `~/.mekk/builds/<id>.json`, written before a command runs. After a restart
  the open builds go on from there. Task sessions are in `tasks` (`host/state.ts`), not in `live`, and `~/.mekk/task-sessions.json`
  keeps them out of the chat list. Only they have the tools `task_done` and `task_blocked`, and a review and a recap one of their own each, such as `review_done` (`agent/tools/task.ts`).
- Codex and OpenRouter builds, and Claude builds from before the engine that are still open, run on the old loop in `session/build/loop/`. That folder goes once those two providers build on the engine.
- A build on the engine belongs to the chat that started it ([features/runs.md](features/runs.md#how-a-build-runs)). `host/builds.ts` starts, reads and steers it for the routes, the commands
  and the chat's own agent. `host/buildChats.ts` shows it in the chat: the run record made from its state (`engine/view.ts`), a line, a push, and the permission requests of its
  tasks. A run with `engine` is never touched by what the build loop does with its own run (`Runs.buildFor` leaves it out), so a restart, a closed chat or `/clear` does not end it.
- The plan of such a build is data (`shared/build/plan/`, `session/build/plan/`): the chat's agent writes it with `write_plan`, and the server makes the spec from it
  ([features/runs.md](features/runs.md#the-plan)).
- With more than one task at once (`helpers`, fewer when the usage limits leave no room), each task works in a git worktree of its own
  in `.tries` beside the repo, on a branch `mekk/<spec>-<build>-task-<n>` (`trees.ts`). `lane.ts` merges one task at a time into the build's
  folder. The merge commit is made in git's store and the checkout only moves to it, so uncommitted changes stay as they are. When one is in
  the way, the task needs you. After a restart git says what is merged already.
- The check command runs in that same folder, once for each feature when its tasks are merged, for at most 30 minutes. The review then uses the app it built
  ([features/runs.md](features/runs.md#how-a-build-runs)).
- Only the check command approved at the start runs (`check` in the state). When the spec's line changes, the merge waits for a `check_answer`.
- A single task at a time works in the build's folder itself, so there is nothing to merge. Another task
  gets a worktree while that one waits for you. A worktree goes once its commits are on the branch and it has no uncommitted files or changed `.env` (`tidy.ts`).
- A task's session is resumed by its id, with one line on what cut it off. A session that cannot be resumed gives a new try with the brief:
  Claude ends with `startup_failure_reason: resume_target_not_found`, Codex answers `no rollout found for thread id`, and OpenRouter has no
  journal. An OpenRouter task goes on after a tool that was cut off, where a chat asks for a review first.
- Claude usage lives in `~/.mekk/usage.db` (SQLite, WAL): limit samples every 5 minutes per logged-in account and the
  tokens of every model call, read by the Usage page through `GET /api/usage` (see [features/models.md](features/models.md#usage)).
- With no API server for five minutes and nothing running, the host saves and exits.

## Server folders

| Folder | Contents |
| --- | --- |
| `agent/` | `AgentDriver` interface (`types.ts`), the provider registry (`registry.ts`: the `ProviderStrategy` per provider, see Providers, and the saved provider and runtime of each chat), the Claude driver (`claude/`, also legacy OpenRouter through the SDK's base URL): SDK query, message handling, history, MCP, and the Codex driver (`codex/`): JSON-RPC to `codex app-server`, event mapping, approvals, plan usage, and the native OpenRouter driver (`openrouter/`, see Native OpenRouter). The `agentview` tools (status, wiki, data, chat search, report findings, run code) are one registry in `tools/`, served in process to Claude and over stdio to Codex. Run code (`runCode.ts`, through the permission mode like Bash on Claude, asked before each run on Codex) runs a Bun script whose `callMCPTool`, `listMCPTools` and `listMCPServers` reach the folder's MCP servers (`codeRunner.ts`), so large results are filtered before the model sees them; servers that need an OAuth login are not reachable |
| `session/` | Provider-neutral chat session: send queue, turns, runs (`runs.ts`, builds and jobs), approvals (`cantUndo.ts` marks a command that can't be undone, read by `shellSteps.ts`), findings, pull request parsing |
| `host/` | Agent host process, socket protocol and the API server's client for it |
| `http/` | Access control, request bodies, SSE ring buffer, the phone's diagram page (`diagram/`), Mac discovery |
| `workspace/` | Files, git, worktrees, terminals; `language/` the editor's language features (tsserver, pyright, format) |
| `integrations/` | GitHub, attention inbox, notifications, Deploy, MCP client, the Mordin proxy (`/api/assistant/*`) |
| `chrome/` | Mekk's own Chrome profile, and opening links in Chrome |
| `usage/` | Claude usage store (`~/.mekk/usage.db`, SQLite): the 5-minute limit sampler, per-call token recording from the Claude driver, the one-time transcript backfill and the `GET /api/usage` report |
| `board/` | The planning board's server side: `POST /api/board` sums each card's tokens from `usage.db` calls over its linked chats, their later sessions and the build chats they started, and counts its spec's task boxes; `GET /api/board/specs` lists a repo's specs; `sketch.ts` serves the design files and images a card links and lists the designs it can link; `draw.ts` runs in the agent host and has a card's chat draw the next version of a sketch; `share.ts` sends the designs to the Mac with the hub and reads from there what this Mac lacks, and `held.ts` keeps what other Macs sent |

`shared/` holds the wire protocol, Mordin's table list (`tables.ts`), the shapes Mordin returns (`hub/types.ts`) and helpers used by the server and Mordin.

## Mordin

The assistant. File names, routes and code call it the hub or codex. `assistant/src/server.ts` runs on the Mac mini on :7790 as a launchd service (`assistant/deploy/`). Its routes live in
`assistant/src/routes/` (sync, tasks, calendar, transcripts) and share the helpers in `routes/http.ts`. Scans, jobs,
transcript import and wiki updates call Claude through `assistant/src/core/claude.ts`, which runs on the profile's account
and refuses at the usage limit. See [assistant.md](assistant.md).

## Clients

The desktop app and the Android app speak one protocol. A client listens on one Server-Sent Events stream (`/api/events`) and sends
commands with `POST /api/cmd`. Each broadcast has an id; after a drop the stream resumes from `Last-Event-ID` through a
ring buffer, or gets a fresh `init` snapshot when the gap is too old. The ring skips appends for chats nobody has
open, except for 5 minutes after the last viewer leaves; a skip leaves a marker so a resume into that chat gets an `init`.

Claude's reply streams as `append` messages that carry only the new text and its offset, at most every 80 ms per text
block. The client adds an append only when the offset fits the text it has; the finished event follows in full, and
`init` snapshots hold the whole text so far.

The `init` for a client opening a chat is a tail: the host `state` op takes a `limit` and `Session.view(limit)` returns the
last `limit` events (150, `ROW_WINDOW`) plus `earlier`, the count left out. Older events come from
`GET /api/chat/events?chat=&before=<event id>&limit=` (host op `events_before`, `Session.before`), at most 500 per page.
A `tool_result` holds at most the first 4,000 characters of an output and says so with `cut`. `GET /api/chat/output?chat=&id=<tool use id>`
reads all of it from the agent's own transcript (`Transcripts.output`); `text` is null when it is gone.
`GET /api/crons` (host op `crons`, `shared/chat/crons.ts`) lists the timers and repeating checks the open chats have set, with the next run.
`GET /api/setup` (`server/src/http/setup.ts`, rows in `shared/workspace/setup.ts`) lists what Mekk needs, each with a state
(ok, missing, expired, failing), one sentence and, when it is not ok, one action: the Claude accounts, Codex, a project folder, Mordin, the
phone and each failing Mordin scan. Two Claude accounts that hold the same login have a row too. A Claude account is expired from a turn its sign-in refused until the next good turn
(`~/.mekk/claude-signin.json`), or when `claude auth status` says its login is gone and chats have used it. The main account is read and signed
in without `CLAUDE_CONFIG_DIR`: set to `~/.claude`, the CLI looks for another login and says signed out (`agent/claude/who.ts`). Codex is expired when it is installed, chats ran on it
and `codex login status` fails. A provider never set up has no row while another one works. The phone counts as set up once its
app has connected to this Mac (`~/.mekk/phone-seen.json`) or to another Mac on NetBird; a readonly check does not count.
An expired or missing provider has a `signin` action: `POST /api/signin` `{id}` runs the CLI's own login on the server
(`server/src/agent/signIn.ts`) and answers with a link for the app to open. Claude's page shows a code that goes back with
`POST /api/signin/code` `{id, code}`; Codex gives a `userCode` to type on its page, and `GET /api/signin?id=` tells when it is done.
`DELETE` cancels. A login waits at most 15 minutes, and a good one clears the expired state at once.
`GET /api/setup/accounts` names the server's Mac and lists each Claude slot with its login id, state and the email and organisation it
is signed in with. `same` says which other slots hold that account: the same email and organisation (`http/claudeAccounts.ts`). The emails
go to the apps only, never to a log.
A scan's error is left out when it holds a key or an address.
`/api/state` holds every event; the `init` the session broadcasts (queue changes, history replace) is a tail too. A tail `init`
for the chat on screen keeps the older events already paged in while the count before its first id still adds up, else it
stands alone; older events changed in place by a history replace keep their old copy until paged again (`mergeTail` in Android's `chat/ChatStore.kt` and the desktop app's `store/rules.rs`, cases in `shared/fixtures/merge-tail.json`).

A `session` message is a merge into the SessionInfo the client holds: `commands` and `mcp` are left out while unchanged
since the last update (`AgentSession.setSession`), and `init` carries them whole.

Slow reads are cached on the server: `listRepos` for 10 s (cleared by `createFolder`) and the claude.ai connector status,
which after 5 minutes is served stale while one refresh runs in the background.

`scripts/stub/stub.ts` stands in for the API server and Mordin, with canned data; the desktop test copy talks to it
(`scripts/desktop-test.sh --stub`, see [macs.md](macs.md)). It refuses ports 7777 and 7790.

`/` and every path outside `/api` answer 404 with one line of text, except `/diagram.html` and `/diagram.js`: the page
the phone app draws Mermaid diagrams in, bundled on the first request (`server/src/http/diagram/`).

Run `bun test server/src/agent/harness/providers.test.ts` for the serial provider baseline. Two fresh Bun processes
share a temporary home, state folder and Git repository. The test opens chats through the host with session startup
stubbed, reads synthetic SDK transcripts and uses a scripted Codex login and app-server. It blocks SDK queries,
fetch, WebSocket and socket connections. It checks local account and key selection without verifying a live login. A second test runs `native.ts`: with
no vendor CLI on `PATH` and SDK queries trapped, a native chat runs a tool batch, a denied edit, a follow-up and a
restart against scripted OpenRouter replies.

Tests use `bun:test`. Helpers for what its `vi` lacks (`setSystemTime`, `stubGlobal`, `stubEnv`, `waitFor`,
`advanceTimersByTimeAsync`) are in `testing.ts`. `vi.mock` is not hoisted: mock first, then `await import` the module
under test, and the mock must export every name its importers use. Never create `expect(p).rejects` before the code
that settles `p`: Bun blocks on it.

Bun keeps a `vi.mock`, a stubbed global and module state read at load for every later file in the same run, so the
`server` `test` script passes `--parallel`, which runs each file on its own. A plain `bun test` passes in
`shared/` and `assistant/`, and fails 13 tests in `server/`: all from frozen `agent/claude/sessions` and
`session/build` tests, whose modules read the home folder at load or whose mocks are never put back. A test file that mocks a module copies the
real one first and mocks it back in `afterAll`; one that stubs globals calls `unstubAllGlobals` there.

The native Android client in `android/` speaks the same protocol; see [Phone and other Macs](macs.md#native-android-app).
Its sizes and type come from `android/tokens.css`; `generateTokens` regenerates `Tokens.kt` from that file.
The colours of both apps come from `shared/design/colours.json`, from which `scripts/tokens.ts` generates `colours.rs` and
`Colors.kt`; see [One colour source](design-system.md#one-colour-source).

## GPUI desktop app

`desktop/` is a Cargo workspace for the native desktop app. The
crate `desktop/app` (binary `agentview`) runs on crates.io `gpui` through `gpui-kit`, with `gpui-webview` for web views
(see `docs/decisions.md`). `desktop/install.sh` builds it into a `Mekk.app` bundle (`desktop/Info.plist`, bundle
id `no.pradhan.agentview`) and installs it at `/Applications/Mekk.app`; `bun run --cwd desktop
dev` runs it unbundled. It talks to the same server as Android; the server needs no change, since the GPUI app sends no Origin header (as on
Android).

Folders by feature: `protocol/` (serde types for the `shared/protocol.ts` messages; an unknown `type` is
logged once and skipped), `net/` (the `/api/events` stream with `Last-Event-ID` resume and Android's backoff,
`POST /api/cmd`, the earlier-events fetch, and one `impl Api` file per route group: `files.rs`, `language.rs`, `git.rs`,
`terms.rs` with the terminal WebSocket; blocking calls run off the foreground thread), `store/` (the chats as a GPUI
entity, with Rust ports of the append rule, `mergeTail`, held order and session order; it never notifies but emits `Changed` with the parts that changed, 100 ms apart, once a second behind another window and nothing while hidden, and each view redraws only for the parts it shows), `shell/` (single instance,
saved frame, ⇧⌘Space, test bridge, and `wake.rs`, which owns every repeating timer: a poll runs only while its page or
panel shows in the visible, active window, running clocks share one tick a second while the window is visible, and all
catch up once when it shows again; a test fails on a repeating timer or animation elsewhere), `sidebar/`, `needs/` (the chats that wait for you, for Home), `chat/` (the open chat with its header, Find, voice and what runs or waits; `chat/transcript/` its rows, folds and place, `chat/changes/` the changes of a turn one at a time, `chat/findings/` what a review found, `chat/composer/` the message box with its suggestions, sent prompts and the question and permission cards, `chat/build/` the list of a build on the old loop, `chat/build/page/` the page of a plan or a build on the engine, a file for each body), `diff/` (Rust ports of
`fileDiff`, `revertBlock`, `splitDiff`, `diffKinds`, `statChange` and the stage block rules with their fixtures; the
inline and split diff views), `workspace/files/`
(the Files and Search pages: explorer tree with create, rename or move and delete, ⌘P switcher with fuzzy match,
⇧⌘F search with replace using JS replacement rules), `workspace/editor/` (gpui-component's code editor with
tree-sitter grammars per language, tabs, ⌘\ split sharing one buffer, ⌘S save with the read's mtime
and What differs when a chat wrote in the same file, ⌘F and ⌥⌘F find and replace, ⌃G go to line, hot exit of tabs and unsaved text in
`gpui-editor.json`, TypeScript and Python language features over `/api/ts` attached as gpui-component providers in
`language.rs`, change markers and caret-line blame in `gutter.rs` and `marks.rs`, and the diff modes with block Stage,
Unstage and Revert in `blocks.rs`), `workspace/changes/` (the Source Control page and the history graph with compare,
lanes in `lanes.rs`), `workspace/terminal/` (the ⌘J panel: an `alacritty_terminal` grid per
`/api/terms` terminal painted on a canvas, plus run-in-terminal), `hub/` (the local Mordin copy as a GPUI entity: opens
`assistant.db` in the app data folder, keeps the shown rows per synced table and syncs through
`/api/assistant/sync` once a minute in the active window and after each edit; `hub/home/` the Home page, `hub/tasks/` the Tasks page, `hub/meetings/` the Meetings pages, `hub/wiki/` the Library (index, page, Review), `hub/board/` the Board, `hub/jobs/` Routines, `hub/search/` Mordin's Search page, `hub/ask/` the Ask bar under Mordin pages, `hub/rows.rs` shared row helpers, `hub/plan.rs` the day planner, `hub/undo.rs` the note with Undo and the edits it takes back, `theme/menu.rs` the row menu,
`hub/long.rs` a whole page as one list that builds only the rows in view, `theme/in_view.rs` the same for a card of equally high rows, or for groups of known heights, inside a scrolling page, `hub/memo.rs` values computed once per change of the
rows), `time.rs` (local-time helpers every page uses), `format.rs` (plurals, capitals and rounding), `finance/` (the Finance page: Overview, Portfolio, Watchlist, Markets and a stock
or instrument page over the server's `/api/finance*` routes, `net/finance.rs`; `finance/portfolio/` Portfolio with the pages behind it, `finance/markets/` Markets, the Watchlist and the stock and instrument page, `finance/personal/` Overview with the pages and forms behind it; `rules.rs`, `market.rs`, `markets/world.rs` and
`personal/rules.rs` port the shared finance view logic with `finance.json`, `market.json`, `money.json`,
`personal.json` and `world.json`), `travel/` (the Travel page: the trip list, a trip's itinerary, checklist, receipts and notes over
`/api/travel*`, `net/travel.rs`; `rules.rs` ports the page's part of `shared/travel/travel.ts` with `travel.json`),
`ops/` (Deploy, Pull requests, MCP servers and Usage over the chat's ops routes, `net/ops.rs`; `mcp_rules.rs`,
`usage.rs` and `github.rs` hold the page rules, run against `mcp-groups.json`, `mcp-detail.json`, `toggle-connector.json`
and `usage.json`),
`settings/` (Settings: Appearance, Editor, Models, Macs, Tools and About groups; `prefs.rs` keeps
`gpui-settings.json`, and picking a Mac restarts the app on it), `design/` (the design system site: guidelines from
`docs/design/*.md`, the token swatches in dark and light, and the shared GPUI pieces with live demos; beside it
`preview.rs` and `pins.rs`, the guarded web view for HTML an agent drew, `notes.rs`, the notes pinned on it, `camera.rs`, which
takes a picture of such a page for the build page and the Board, and `step/`, the design of a build beside its
chat: `mod.rs` holds what the server says and what you are doing, `rules.rs` decides what shows, and the choice, the
area and the version cards draw in `choice.rs`, `view.rs` and `cards.rs`),
`hub/summary/` (the Slack summary: the task report with `report.rs`, the latest Slack brief and the Slack chats read
lately), `sketches/` (the chat's HTML sketches; `rules.rs` ports `shared/text/sketches.ts` with the `sketch-*.json`
fixtures), `palette/` (the ⌘K command palette over every sidebar page, the workbench actions, the chats and
Mordin's rows; `rules.rs` ranks them) and
`theme/` (the design tokens in `tokens.rs`, light and dark from the macOS appearance).

The crate `desktop/hubstore` holds the local Mordin copy the app's `hub/` uses: the SQLite store and the sync with 
Mordin (schema and column upgrades, guarded row swaps, field-time merge, batched push
with parking after three rejects). Its synced columns come from `shared/fixtures/tables.json`, so a new Mordin column
needs no Rust change.

Every page is GPUI; `sidebar::PAGES` lists them in sidebar order and the palette offers each. The one web view left is
`design::preview::Preview`, for HTML an agent drew: a sketch on the Sketches page, and a design of a build. It loads the
sandboxed document `sketch_doc` builds, in the theme and the state (`html[data-state]`) the app asks for, laid out at
the size of a desktop or a phone and scaled to fit. A preview made `with_spots` also emits a `Spot` for each click: the
place in percent of the page and the text of the element there. The script that finds it, `pins.js`, is added by
`pins.rs` in a WebKit content world of its own, so a page cannot reach it; `scripts/pins.test.ts` runs it in a real web
view, behind the head of `sketch_doc`. It also draws the numbered pins of the notes inside the page, in a closed shadow
root, because GPUI cannot draw over a web view. A native web view paints over GPUI content in its bounds, so it is hidden while
another page, the palette or a menu shows, and ⌘P over Sketches opens the files page first.

Energy rules for `desktop/app/src`. A window at rest draws no frames, and a hidden one does no work:
- Every repeating timer goes through `shell/wake.rs`: `every` and `wait` with a scope (`Window`, `Page` or `Panel`), and
  `ticking` for a running clock. One-shot debounces stay where they are.
- No endless animation. Dots and spinners are static (the MCP refresh button turns until its check ends), and the text
  cursor stops blinking 5 s after the last key.
- A view of store data subscribes to `Changed` and redraws only for the parts it shows. Nothing observes the whole store.
- The shell's `render` reads or updates a view only when it shows: gpui redraws the window for every entity a frame
  touched, drawn or not.
- The title bar, sidebar, status bar, message box and chat rows are cached views. A cached view observes every entity it
  reads that is not drawn inside it, or it shows old content.
- New content starts no fade or glide: the chat jumps to its end, and shows its scrollbar only once scrolled up.
- A thread that waits for data blocks on it, without a short read timeout.

`shell/redraw_tests.rs` counts frames and renders per view for a tick, an append, a streamed reply and a hidden window;
`shell/needs_tests.rs` checks that a streamed reply redraws no page without the chat.
`scripts/desktop-energy.ts` measures a release test copy (see `docs/macs.md`). The limits over 60 s: idle or out of sight
0 frames and 0.5% CPU, behind another window one frame a second and 1%, one chat running 62 frames and 1%, a reply
streaming 600 frames and 5%.

Rules Android tests through `shared/fixtures/*.json` run the same files from `desktop/` tests; `shared/protocolParity.test.ts`
fails for a fixture no suite reads. `bun run check:rust` runs fmt, clippy, tests and `cargo deny` (licences, bans, sources from `desktop/deny.toml`:
MIT-compatible licences only, no Zed crate but `gpui*`) for `desktop/`. Run it when it changes.

## Code shape

- Layers call downward only.
  Server: `http/` routes call `session/`, `workspace/` and `integrations/`; only `agent/` talks to the Claude SDK.
  Mordin imports Node helpers from `shared/node/`; from `server/src` only the Claude accounts, settings and Chrome
  launch modules (a `noRestrictedImports` override in `biome.json`).
  On Android screens read state holders, which call `net/`. In the desktop app views call `net/` off the foreground
  thread, in the file of the route group.
- Files by role: Android `FooUi.kt` renders and `FooLogic.kt` holds pure logic with its tests; in the desktop app a
  feature's `rules.rs` holds its pure logic. Folders are features (`chat`, `sessions`, `workspace`, `ops`, `hub`), then sub-features,
  not kinds of file. A folder over 25 non-test source files splits by sub-feature, not by kind of file;
  `shared/folderSize.test.ts` fails otherwise (its allowlist holds the folders not yet split).
- Logic that the desktop app and Android both carry (prompts, parsers, queue order, labels) changes on both sides in the same commit.
  Where a `shared/fixtures/*.json` case list exists, both test suites run it; add a case there when you change that logic.
- UI comes from the design system ([design-system.md](design-system.md)): desktop views build from `desktop/app/src/theme/`, Android features from `nativeapp/ui/`.
  Android's `ui/EnforceTest.kt` fails on raw controls, material3 imports or fully qualified material3 names and raw dp/sp
  outside `ui/`; its baseline is empty.
- Format and lint are Biome's job (`biome.json`: 120 columns, the recommended rules, cognitive complexity at most 15), for
  TypeScript. `bun run check` runs the format check, `scripts/lint.ts`, the type checks and the unit tests;
  `scripts/lint.ts` compares the findings per rule and file with `lint-baseline.json` and fails when a count rises, so
  old findings stay until their code is touched and new ones cannot land. It also fails when a count fell until
  `bun scripts/lint.ts --update` lowers the baseline, so freed slack cannot let a new finding in. It also counts an exported type name
  declared in both `server/src` and `assistant/src` (`custom/duplicateType`): such a type goes in `shared/`.
  `bun run hooks` (run by `bun install` as `prepare`) installs the same format and
  lint check as a git pre-commit hook, a commit-msg hook for the subject rule, and a pre-push hook that runs `bun run check`. The rules for agents are in `AGENTS.md`.
- Patterns: one way each. Older code that differs is in the lint baseline or not yet moved; new code uses these.
  - Validation: a route that takes a body passes a zod schema to `entry()` (`server/src/http/routeTypes.ts`), or
    `objectBody` when its handler checks the fields; `Ctx.body` is `unknown`, so `tsc` rejects an unchecked read, and a
    bad body is a 400. `/api/cmd` checks the type against every `ClientMessage` type.
  - Errors: a route throws `BadRequest`/`NotFound` (`shared/node/http.ts`) or returns `failed(status, message)` for
    other statuses; the dispatcher logs every 500. An empty
    block needs a comment saying why (`noEmptyBlockStatements`).
  - Logging (server): `log(area, message, err?)` from `server/src/log.ts`; `noConsole` covers server and Mordin source.
  - Config: env variables are read in `server/src/config.ts` (`noProcessEnv` elsewhere, old reads baselined).
  - State folder: `STATE_DIR` from `server/src/config.ts`.
  - The state folder was `~/.agentview` before it was `~/.mekk`: `shared/node/mekkHome.ts` moves it at the first start and leaves a link.
    `server/src/workspace/mekk.ts` moves a project's folder when nothing runs there, and finds a file under either name.
  - Time: epoch milliseconds, `now` as a parameter; `MIN`, `HOUR`, `DAY`, `WEEK`, `dayStart` from `shared/time.ts`.
  - Ids: `newId`, `shortId`, `hashId` from `shared/node/ids.ts`.
  - Persistence: state files are written with `writeJson`/`writeJsonSync`/`jsonFile` (`shared/node/json.ts`, temp
    file and rename) and read back through a parse that drops bad rows (`parseSaved` in `host/restore/restore.ts`, `Runs`). A `jsonFile` update over a file that does not parse copies it to
    `<file>.bad-<time>` first, and one over a file it cannot read throws instead of writing the default. `update` and `clear` also hold
    `<file>.lock` (`pidLock` in `shared/node/pidLock.ts`), so the API server and the host never interleave a read and
    write of one store. A lock left by a crash is taken over when its pid is dead, holds this process's pid, or is
    older than 30 s, so a pid reused after a reboot does not block the store. Only the taker holding the O_EXCL
    `<file>.takeover` guard (abandoned after 5 s) judges and removes a stale lock, so two or more takers cannot both win.
  - Node helpers the server and Mordin share live in `shared/node/`; `plural`, `sleep`,
    `errText` in `shared/util.ts`.
- No abstraction with one caller, no generic frameworks, no new dependency for something a few lines do.
- Size is a hint, not a rule: aim for functions under about 50 lines, components under about 80 and files under about
  350. A file or function that does one coherent thing (a switch over message types, a route table) may stay longer.
  Split by responsibility, never just to meet a number.

## Android code shape

Paths are under `android/app/src/main/kotlin/no/pradhan/agentview/nativeapp/`.

- One ViewModel: `Hub` (`app/hub/Hub.kt`, created in `MainActivity` with `by viewModels()`) owns what outlives a
  screen: the `Api` client, the socket link, the stores, preferences and app-wide flows (`notice`, `undoable`, links,
  settings). Its actions are `Hub.` extension functions grouped by area in `app/hub/Hub*.kt` (`HubReads`,
  `HubWrites`, `HubCommands`, `HubCodex`, `HubOps`, `HubWorkspace`, `HubSettings`, `HubNotices`). State a single
  screen needs stays in that screen.
- Stores hold synced or streamed state: `ChatStore` (`chat/`) for the live list and the viewed chat, `CodexStore`
  (`codex/`) for Mordin's rows with its own disk cache. Screens read their `StateFlow`s.
- Loading: a screen loads page data with `rememberLoad(keys) { ... }` (`ui/Collect.kt`), which keeps the last data
  while it reloads and turns errors into `loadErrorText`, or reads a store; not an ad hoc `LaunchedEffect` fetch.
  Flows are read with `collectAsStateWithLifecycle` (or `select` in `ui/Collect.kt`).
- Server calls live in `net/Api.kt` (shared calls, build polling included) or a feature `*Api.kt` file
  (`finance/FinanceApi.kt`, `travel/TravelApi.kt`, `codex/meetings/MeetingsApi.kt`): a class over `Api` reached as
  `hub.finance`, `hub.travel`, `hub.meetings`, with typed `suspend` calls. Wire types shared across features are in
  `net/Wire.kt`. Every `ServerMessage` type is a branch of `parseMessage` in `net/Protocol.kt` or in its `IGNORED`
  set; `shared/protocolParity.test.ts` checks it.
- Errors: wrap a suspend call in `attempt { }` (`net/Api.kt`), not `runCatching`, so a cancelled coroutine stays
  cancelled.
- Notices: `Hub.notify(text, undo)` is the one writer of `hub.notice`; with `undo` it emits an `Undoable` instead.
  `ui/` code reaches it through `LocalNotice`, provided in `app/Shell.kt`, and copying goes through `rememberCopyText`
  (`ui/CopyText.kt`), which says what was copied.
- Navigation: the app tabs are routes of the `NavHost` in `app/Shell.kt`. Codex keeps its page as state: a sealed
  `CodexPage` (`codex/CodexPage.kt`) held by `rememberSaveable` with `CodexPageSaver`, so it survives configuration
  changes.
- Packages depend downward: features (`app`, `chat`, `codex`, `ops`, `sessions`, `workspace`, `finance`, `travel`)
  use `net/` and `ui/`, which never import a feature. A package over 25 non-test `.kt` files splits by sub-feature
  (`chat/transcript`, `codex/tasks`, `app/hub`); `shared/folderSize.test.ts` counts them and its allowlist holds no
  Android folder.
- Checks: `android/check.sh` runs detekt (with its ktlint formatting rules and compose-rules) against
  `android/detekt-baseline.xml`, then the unit tests. `ui/EnforceTest.kt` counts its rules per file against
  `android/app/src/test/resources/enforce-baseline.json` (`material3-import`, `material3-qualified`, `raw-dp`, `raw-sp`, `old-space-token`,
  `server-call`, `swallowed-cancel`, `package-direction`, `collect-as-state`). Both baselines only shrink: a new
  finding is fixed in the code, and a fixed one has its entry lowered.

## Providers

A chat has a provider and a runtime (`Provider` and `AgentRuntime` in `shared/protocol.ts`). The runtime is pinned
when the chat starts and kept on resume, fork, builds and restore:

| Provider | Runtime | Driver | Models |
| --- | --- | --- | --- |
| `claude` | `claude-sdk` | `agent/claude/` (Claude Agent SDK) | Claude models on the logged-in accounts |
| `codex` | `codex-app-server` | `agent/codex/` (JSON-RPC to `codex app-server`) | The ChatGPT plan's models |
| `openrouter` | `openrouter-native` | `agent/openrouter/` (chat completions, no vendor CLI) | Any OpenRouter model ID; new chats use this |
| `openrouter` | `claude-sdk` | `agent/claude/` with OpenRouter's base URL | Legacy chats only, kept on resume |

Each difference between them uses one mechanism, the first that fits; clients never branch on the provider name for
anything else.

1. Step vocabulary: Claude Code tool names (`Bash`, `Edit`, `mcp__<server>__<tool>`...) are the step and card vocabulary.
   A driver maps its own items onto them (`agent/codex/events.ts`); there are no per-provider `ChatEvent` kinds.
2. Provider table `shared/workspace/providers.ts`, mirrored in Android `net/Providers.kt`: `providerLabel`, `billing`
   (`usd`, `none`, `plan`) and `providerModes` (the permission modes a provider offers). Fixed per provider.
3. Capabilities (`SessionInfo.capabilities`) name only the controls a provider cannot serve; the UI hides each and says so
   (Android `CapabilitiesLogic.kt`). The list (`Capabilities` in `shared/protocol.ts`):
   `rewind`, `mcp` (the MCP page), `mcpEdit` (Add, toggle and Log in on MCP servers), `connectors` (the provider's
   connectors: claude.ai connectors or ChatGPT apps), `effort`, `stopTask`, `subagents`, `forkAt`, `contextUsage`, `addDir`.
   Codex serves `stopTask` for subagents only, by interrupting the child thread's turn, and `contextUsage`, estimated
   from the session file.
4. Driver methods (`AgentDriver` in `agent/types.ts`) are what the session asks of the agent: `compact`, `clear`,
   `command`, `review`, `roleModel`, `inject`. The session never writes a provider's slash command as text: `/clear`
   calls `clear()` when the driver has it (Codex starts a new thread and ends with a turn result, so /build advances).
   A driver with `joinsTurn` (Codex) takes a message sent mid-turn into the running turn: the steer goes to `queueNext`
   and the driver calls `host.taken(id)` once `turn/steer` succeeds, releasing the held user event.
   Start modes map through `startModeFor`: Plan first starts in `readOnly` on a provider without `plan`.
5. `SessionInfo` fields hold what differs by chat or model: `contextWindow`, `models[].efforts`, `resumeCommand`,
   `instructionFiles`.
6. The session owns what is provider neutral (`session/`): `@chat` expansion, PR and findings pick-up, limits arrive as
   `host.limit`, every driver calls `host.compacted`, and the command router owns `/build`, `/subtask`,
   `/compact` and `/code-review`. Drivers only report raw facts.
7. Mekk tools live once in `agent/tools/`. Claude and legacy OpenRouter get them through the in-process adapter, Codex
   through a stdio MCP server (`agent/tools/stdio.ts`) the host starts, named `agentview` so steps render the same.
8. Words: text tied to one chat uses `providerLabel`; text that is not says "the agent". Mordin's Ask chat and other Mordin
   background work stay on Claude.
9. New chats use the explicit provider or `defaultProvider`. An unavailable route stops startup.
   `chat-providers.json` stores provider and runtime by session ID. Old strings select the SDK for Claude and
   legacy OpenRouter, or app-server for Codex. Unmarked Claude transcripts still open. Conflicting transcript
   stores and missing native journals stop recovery. Forks, builds and restore records carry the runtime.
   `strategyOf(sessionId)` resolves saved history.
10. Strategy: `agent/registry.ts` holds `PROVIDERS`, typed `Record<Provider, ProviderStrategy>` (`agent/types.ts`), with
   the objects beside each driver (`agent/claude/strategy.ts` for Claude and legacy OpenRouter, `agent/openrouter/strategy.ts` for native, and `agent/codex/strategy.ts`).
   Feature code (`http/`, `host/`, `session/`, `usage/`, `workspace/`, `agent/tools/`, `index.ts`) calls
   `provider(id).<part>` and never imports `agent/claude/`, apart from the neutral chat state allowed by the
   `noRestrictedImports` overrides in `biome.json`. Its parts: `driver` (takes `unattended` and an account), `verifyLimits`, `accounts`, `logins` (the sign-ins for `/api/setup`),
   `rememberAccount`, `memory`, `memoryDirs`, `memoryFolders`, `resume`, `modelSet`, `settings` (OpenRouter's page);
   `transcripts` (`path`, `list`, `read`, `tail`, `search`, `firstCommit`, `info`, `rename`, `remove`; cross-provider callers such
   as Sessions, chat search and summaries merge every store through `agent/allChats.ts`); `usage` (`keys`, `sample`,
   `chatKey`, `backfill`: plan samples per key, `codex` for Codex, so helper counts and limit text follow the chat's
   provider; drivers record tokens per turn, priced only in clients through `shared/usage/prices.ts`); `connectors` (`list`,
   `toggle`, `signIn`, as generic `ConnectorGroup`s; null on OpenRouter); `mcp` (`probe`, `servers`, `config`, `def`,
   `call`; Add, toggle and Log in act on a running chat through its driver, and nothing writes the `agentview` server
   to a config file); `unattended.limits` (the driver options of a scheduled chat; Codex sends a permission profile with
   approval `never` and listed domains). Codex calls outside a chat use the shared, idle-stopping `codexAdmin()` process.
   A strategy member that calls into the sessions/registry import cycle is an arrow wrapper; `agent/loadOrder.test.ts`
   loads each member of that cycle first and checks the strategies come out whole.

## Native OpenRouter

Added on 21 Dec 2026 so chats can run on any OpenRouter model without a vendor CLI. The driver lives in
`server/src/agent/openrouter/`; what the user sees is in [features/models.md](features/models.md).

| File | Role |
| --- | --- |
| `settings.ts` | Key, favorites and default choice in `~/.mekk/openrouter-private/settings.json` (0600), served at `/api/openrouter/native` |
| `catalog.ts` | Model catalog: context, tool support and prices; a free choice needs a free route and zero prices |
| `stream.ts` | Parses the streamed chat completion chunks, text and tool calls |
| `turn.ts` | One turn: the request loop, tool calls, limits, retries |
| `tools.ts` | The tools a model may call and their argument schemas |
| `workspace.ts` | File reads, edits and commits through an isolated Python helper |
| `journal.ts` | Saves each chat atomically under `openrouter-private/chats` |
| `driver.ts`, `strategy.ts` | The `AgentDriver` and `ProviderStrategy` the registry uses |

- Turns: the driver streams chat completions directly, pins billing for the turn and refreshes the catalog before
  each request. It retries only HTTP 429, twice per turn. A turn stops at 5 minutes, 12 steps, 2 identical calls,
  128,000 text bytes or 64,000 tokens, and each request reserves up to 4,096 output tokens. An active spend cap admits
  only verified free routes. A message sent mid-turn waits in the session queue.
- Instructions: each request starts with a system message, the reply rule all providers share plus the status rules when
  the model has tools (`agent/tools/status.ts`). It counts toward the limits and is not saved in the journal.
- Journal: keeps the searchable events apart from the model context. Compaction keeps the user's instructions, the
  end of the last finished reply and the current tool batch. An interrupted turn reopens with a recovery message; an
  unresolved tool call blocks further requests and forks until the user checks the workspace and runs `/clear`.
- Tools: only tool-capable models get them; manual model IDs stay chat-only. Read and Grep take one relative text
  file at a time, Edit replaces one unique string after a one-time approval and a fresh file identity check, and
  Bash accepts only `pwd` and `wc -l <relative path>`. Paths that look like secrets are refused. Shell, Edit and MCP
  ask in default, auto and acceptEdits modes and are denied in the others. The only folder MCP entry accepted in
  `.mcp.json` is `{"mcpServers":{"workspace":{"command":"agentview-workspace"}}}`, which selects an in-process read
  tool; no external server or model-written script runs.
- Workspace: file access goes through `/usr/bin/python3 -I -S` with directory-relative, no-follow operations. Files are
  at most 256 KiB, tool output 32,000 bytes, a helper run 5 seconds, approval plus run 1 minute.
- Builds: run on a tool-capable model; `buildBlocked` refuses others before the first step. Read and Edit also reach
  `.mekk/specs/*.md`. Commit runs `git commit -a` after approval with hooks, signing and fsmonitor off, so the
  agent cannot create files or run checks.
- Not available: attachments, rewind, MCP management, unattended jobs.
- Backups: Mordin's Mac's daily backup includes the journals, private settings, routes, queued prompts and run
  checkpoints. Restore into an empty state folder with the host stopped. Treat the backup as credentials.
- Tests: `bun test server/src/agent/openrouter/`, plus the provider baseline (see Clients), which runs a native chat with no
  vendor CLI on `PATH`.

## Access

Only this Mac and NetBird peers may connect, and requests from other origins are refused (`shared/node/access.ts`). The
server (:7777) and Mordin (:7790) listen only on `127.0.0.1`, `::1` and this Mac's NetBird
addresses (`listenOn`); when NetBird is down at start they listen on loopback and add its addresses within a minute of
it coming up.

Pushes to the phone (`pushNtfy` in `shared/node/ntfy.ts`) go only to the server named by `ntfyServer` in
`~/.mekk/observe.json`: https, or http on a NetBird address (100.64.0.0/10) or 127.0.0.1, never ntfy.sh. The check runs
when the phone registers and before each send, and redirects are not followed. macOS cannot connect to its own NetBird
address, so on the Mac that runs ntfy `ntfySocket` names the socket file of its `listen-unix`. The phone registers its UnifiedPush
endpoint and public keys with `POST /api/push` on the server and `POST /push` on Mordin, and `/remove` after either path
takes it away. The server keeps them in `~/.mekk/push.json`, Mordin in `push.json` in its own folder, both with mode 600
and outside the backup. The answer says whether that Mac reaches the ntfy server. With a registration, each push goes
encrypted to the endpoint (`webPush.ts`, content in `pushPayload.ts`), and an answer of 404 or 410 deletes it. Without
one, a plain `ntfy` topic on the same server gets the text. The endpoint, the keys and the server's address go into no
log, error or answer.
Every caller also passes a `PushExtra` (`shared/node/pushPayload.ts`): the kind (needs, finished or failed, the three
switches on the phone) and the target a tap opens. Only the encrypted push carries them.
On the phone `app/push/` holds it: `Registration` is the state and what each Mac has, one per process (`pushOf`), since
`PushService` also gets a new endpoint with the app closed. Its file and the UnifiedPush library's database stay out of
Android's backup and device transfer. `receivePush` turns a decrypted push into a `Notice`, the same type the event
stream makes, and `NoticeLog` drops what the other way already showed.

One listener is loopback only: the ask endpoint (`POST /api/ask`, `server/src/ask/`) binds `127.0.0.1` on `ask.port`
(default 7791) with its own `Bun.serve`, never `listenOn`, so NetBird peers and the LAN cannot reach it, and no setting
changes the hostname. It also refuses a peer that is not loopback, a `Host` other than `127.0.0.1:<port>` or
`localhost:<port>`, and any request with an `Origin` header, then checks the Bearer token in `~/.mekk/ask-token`
(see Ask in `docs/features/tools.md`).

The diagram page runs under a content security policy: scripts only from the server itself, inline styles, no
connections and no frames (`server/src/http/diagram/diagram.ts`).

## Setup for a new user

Nothing is specific to one person or company until `~/.mekk/settings.json` says so. The server creates it on the first
start and fills in what applied on that Mac (Mordin there, a deploy service reachable, extra Claude accounts logged in);
anywhere else it is empty. A settings save refuses (500) while the file exists but does not parse, so a bad edit is not
replaced by the defaults. Keys, all optional:

| Key | Default | Effect |
|---|---|---|
| `deployUrl` | empty | Base URL of the deploy service. Empty hides the Deploy page, its nav item, palette entries and the Android screen, and `/api/deploy/*` answers 404. |
| `owner` | "the owner" | Name in the Slack auto-reply texts. |
| `hubUrl` | `http://localhost:7790` | How phones and other Macs reach Mordin; used in push action links and by a server without Mordin's launch agent installed, read per call. |
| `accountLabels` | Account 1, Account 2, Account 3 | Names of the `main`, `alt` and `alt2` Claude accounts, for example `{ "main": "Personal", "alt": "Work" }`. |
| `roots` | `["~/workspace"]` | Folders whose subfolders are the repos the chats are grouped by and offered for new projects. `AGENTVIEW_ROOTS` (colon-separated) overrides it. |
| `personalRoot` | empty | Folder whose chats use the personal profile, wiki and account (`main`); it is also a root. Empty means every folder is work. |
| `featureUse` | `false` | Opt-in counts of which features are used. On, a client posts a feature id and a client (`phone`, `web` or `desktop`; anything else is a 400) per action to `/api/feature-use` and the server adds it to today's count in `~/.mekk/feature-use.json` (day, feature id, client, count; a count from an older file without a client reads as `unknown`; 90 days kept; nothing else, nothing sent anywhere). `GET /api/feature-use` returns the kept days as totals plus `clients`, the per-device split. Turning it off deletes the file. |
| `hiddenFeatures` | `[]` | Feature ids the user hid from the app (see `shared/workspace/featureUse.ts`, `hideable`). `POST /api/settings` takes `{ hiddenFeatures }`, drops unknown and non-hideable ids and duplicates, and an empty list is valid. Independent of `featureUse`. |
| `phoneAddress` | `''` | The phone's address on the private network. The Mac that builds the phone app installs each new build there over adb ([macs.md](macs.md)); empty turns that off. |
| `hubBackup` | `false` | Whether this Mac keeps the daily backup of Mordin ([assistant.md](assistant.md)). Set it on one Mac that is always on. |
| `macLabel` | `''` | The name this Mac shows in place of its hostname. `/api/connect` answers it as `hostname`, read on each request, so this Mac's status bar and other Macs' lists (within their 5 s probe cache) show it without a restart. `POST /api/settings` takes `{ macLabel }`: trimmed, at most 64 characters, no control characters; empty clears it, anything else is 400. |
| `ask` | `{ "port": 7791, "model": "haiku", "perHour": 60 }` | The loopback ask endpoint (`POST /api/ask`). `port` is read at start (0 turns it off; only the server on :7777 starts it), `model` and `perHour` on each request. A bad value falls back to its default. Not in the app's settings. |
| `unattended` | `{ "allowWrite": [], "allowedDomains": ["registry.npmjs.org", "pypi.org", "files.pythonhosted.org"] }` | Limits of a scheduled coding chat: folders it may write besides its worktree and the temp folder, and the hosts its sandbox and WebFetch may reach. `localhost`, IP addresses and `*.netbird.cloud` entries are dropped; github.com is not a default. |

The server reads the file on each request, `roots` included, and the host process applies the labels at start, so restart the
server after editing `accountLabels` or `personalRoot`. The phone app starts on `http://localhost:7777` until another Mac is picked under Settings > Mac.
ntfy and Sentry stay in `~/.mekk/observe.json` and show only when configured there.
