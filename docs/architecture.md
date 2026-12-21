# Architecture

## Processes

Three processes run on each Mac, and the hub runs on the Mac mini:

| Process | Where | Role |
| --- | --- | --- |
| Menu bar app (`dist/bar.noindex/AgentView.app`, from `app/menubar/`) | menu bar | Starts the API server, restarts it when it exits or fails its health probe |
| API server (`server/src/index.ts`) | :7777, ask on :7791 | Web app (the `web/dist` build), event stream, files, git, terminals, GitHub, Deploy |
| Agent host (`server/src/host/main.ts`) | `~/.agentview/host-<port>.sock` | Every chat and its agent process (Claude SDK, Codex app-server or native OpenRouter turns) |
| Assistant hub (`assistant/src/server.ts`) | :7790, Mac mini | Tasks, meetings, wiki, jobs (see Assistant hub) |

The menu bar app is built from `app/menubar/AgentViewBar.swift` by `scripts/start.sh`. Its watchdog probes `GET /api/health` every 30 seconds and restarts the API server after four failed probes in a row;
a probe passes only on a 2xx answer (`app/menubar/Health.swift`), so a server stuck answering 500 or 503 is restarted
too. No failure counts while a desktop app build holds a live pid in `~/.agentview/app-build.pid`, since the build is
what slows the server. "Open AgentView" and notification clicks open the installed desktop app with the chat link, else the browser
(`openPlan` in `app/menubar/Open.swift`). `app/menubar/check.sh` tests both with a small `swiftc` main and checks that the bar app still builds; run
it when `app/menubar` changes.

The API server starts the agent host in its own process group. The host owns every chat and its agent process and listens on `~/.agentview/host-<port>.sock` (a stale socket file is
only replaced under the `host-<port>.sock.lock` pid lock, so of two hosts starting together one serves). The serving
host writes its pid to `host-<port>.sock.pid` and removes it on a clean exit; Quit in the menu bar app sends that pid
SIGTERM (the host saves `restore.json`), waits up to 5 s, then stops the rest of the host's group (its CLIs). Its log is
`~/.agentview/logs/host.log`, moved to `host.log.1` at start once it passes 20 MB (the menu bar app does the same for its server log). Requests and broadcasts travel as newline-delimited JSON (`server/src/host/protocol.ts`, framing in `server/src/socket.ts`).

## Restarts

- The API server builds `web/` each time it starts, so web changes go live on its next restart.
- Restarting the API server (menu item, `POST /api/restart`, a file change under `bun run dev`) leaves the host and
  running turns alone. Clients reconnect and resume.
- The host hashes its own import graph at boot. On a restart request, and whenever an API server connects, it
  restarts only if that hash changed, and only once no chat is busy: no turn running, no background agent, no build
  task running and no approval waiting (`busyList()` in `host/lifecycle.ts`). The caller's own turn counts as busy
  until it ends. While a restart is pending, builds hold their next task (`Runs.holdSteps`) and the new host starts it.
- `POST /api/restart` returns `{ restarting, waitingOn: [{ id, title, why }] }`; `GET` returns the same while a
  restart is pending and `DELETE` cancels it. The host rebroadcasts `waitingOn` in the `restarting` message when the
  list changes, and the web and Android banner reads "Restart waits for N chats: <title> (<why>), ...".
- The wait ends at 30 minutes (`?timeout=<minutes>`, 1-120). At the deadline the restart is cancelled, not forced:
  clients get a notice and a push "Restart cancelled: <chat> still busy after 30 min. Force it with ?force".
  `?force` (alias `?now`) restarts the host at once and ends running turns; `?full` restarts it even when its code is
  unchanged, still waiting for idle.
- Background tasks (workflow runs, background agents, `run_in_background` shell commands) hold the restart like
  running turns do.
- Before exiting, the host writes `~/.agentview/restore.json` (open chats, crons, queued messages and any stopped work: the
  tasks that were running and whether a turn was in progress); the next host reopens them from there and asks
  each chat with stopped work to resume it. A crash skips that, so a second after a change the host also writes every open chat
  with its crons and queued messages (without stopped work), and a crash loses none of them.
- Tries and jobs are runs (`session/build/runs.ts`) in `~/.agentview/runs.json`. The host broadcasts them as `runs` messages, the API
  server caches them like the chats and sends them to clients (last 10 rounds each).
- Claude usage lives in `~/.agentview/usage.db` (SQLite, WAL): limit samples every 5 minutes per logged-in account and the
  tokens of every model call, read by the Usage page through `GET /api/usage` (see [features/models.md](features/models.md#usage)).
- With no API server for five minutes and nothing running, the host saves and exits.

## Server folders

| Folder | Contents |
| --- | --- |
| `agent/` | `AgentDriver` interface (`types.ts`), the provider registry (`registry.ts`: the `ProviderStrategy` per provider, see Providers, and the saved provider and runtime of each chat), the Claude driver (`claude/`, also legacy OpenRouter through the SDK's base URL): SDK query, message handling, history, MCP, and the Codex driver (`codex/`): JSON-RPC to `codex app-server`, event mapping, approvals, plan usage, and the native OpenRouter driver (`openrouter/`, see Native OpenRouter). The `agentview` tools (status, wiki, data, chat search, report findings, run code) are one registry in `tools/`, served in process to Claude and over stdio to Codex. Run code (`runCode.ts`, through the permission mode like Bash on Claude, asked before each run on Codex) runs a Bun script whose `callMCPTool`, `listMCPTools` and `listMCPServers` reach the folder's MCP servers (`codeRunner.ts`), so large results are filtered before the model sees them; servers that need an OAuth login are not reachable |
| `session/` | Provider-neutral chat session: send queue, turns, runs (`runs.ts`, tries and jobs), approvals, findings, pull request parsing |
| `host/` | Agent host process, socket protocol and the API server's client for it |
| `http/` | Access control, request bodies, SSE ring buffer, static serving, Mac discovery |
| `workspace/` | Files, git, worktrees, terminals; `language/` the editor's language features (tsserver, pyright, format, lint, CSS vars, JSON schema, snippets) |
| `integrations/` | GitHub, attention inbox, notifications, Deploy, MCP client, the assistant hub proxy (`/api/assistant/*`) |
| `chrome/` | AgentView's own Chrome profile, and opening links in Chrome |
| `usage/` | Claude usage store (`~/.agentview/usage.db`, SQLite): the 5-minute limit sampler, per-call token recording from the Claude driver, the one-time transcript backfill and the `GET /api/usage` report |
| `board/` | The planning board's server side: `POST /api/board` sums each card's tokens from `usage.db` calls over its linked chats, their later sessions and the build chats they started, and counts its spec's task boxes; `GET /api/board/specs` lists a repo's specs |

`shared/` holds the wire protocol, the hub table list (`tables.ts`), the shapes the hub returns to web (`hub/types.ts`) and helpers used by server, web and the hub.

## Assistant hub

`assistant/src/server.ts` runs on the Mac mini on :7790 as a launchd service (`assistant/deploy/`). Its routes live in
`assistant/src/routes/` (sync, tasks, calendar, transcripts) and share the helpers in `routes/http.ts`. Scans, jobs,
transcript import and wiki updates call Claude through `assistant/src/core/claude.ts`, which runs on the profile's account
and refuses at the usage limit. See [assistant.md](assistant.md).

## Client

React with a small store (`web/src/app/store/`). It listens on one Server-Sent Events stream (`/api/events`) and sends
commands with `POST /api/cmd`. Each broadcast has an id; after a drop the stream resumes from `Last-Event-ID` through a
ring buffer, or gets a fresh `init` snapshot when the gap is too old. The ring skips appends for chats nobody has
open, except for 5 minutes after the last viewer leaves; a skip leaves a marker so a resume into that chat gets an `init`.

Claude's reply streams as `append` messages that carry only the new text and its offset, at most every 80 ms per text
block. The client adds an append only when the offset fits the text it has; the finished event follows in full, and
`init` snapshots hold the whole text so far.

The `init` for a client opening a chat is a tail: the host `state` op takes a `limit` and `Session.view(limit)` returns the
last `limit` events (150, `ROW_WINDOW`) plus `earlier`, the count left out. Older events come from
`GET /api/chat/events?chat=&before=<event id>&limit=` (host op `events_before`, `Session.before`), at most 500 per page.
`/api/state` holds every event; the `init` the session broadcasts (queue changes, history replace) is a tail too. A tail `init`
for the chat on screen keeps the older events already paged in while the count before its first id still adds up, else it
stands alone; older events changed in place by a history replace keep their old copy until paged again (`mergeTail` in `web/src/app/runtime/pageEvents.ts` and `chat/ChatStore.kt`, cases in `shared/fixtures/merge-tail.json`).

A `session` message is a merge into the SessionInfo the client holds: `commands` and `mcp` are left out while unchanged
since the last update (`AgentSession.setSession`), and `init` carries them whole. `web/src/app/main.tsx` calls
`connect()` before the lazy App chunk loads, after `deepLinks.ts` has preset the chat from `?chat=` or `?session=`.

Slow reads are cached on the server: `listRepos` for 10 s (cleared by `createFolder`) and the claude.ai connector status,
which after 5 minutes is served stale while one refresh runs in the background.

`web/src` is grouped by feature: `app` (shell, store, API, palette), `ui` (shared widgets and helpers), `chat`,
`sessions`, `workspace` (files, code, terminal), `ops` (Deploy, GitHub, MCP), `hub` (`data` for the shared
store, and `ask`, `gestures`, `jobs`, `meetings`, `overview`, `summary`, `tasks`, `wiki`; a feature keeps its own data in
`<feature>/data`) and `styles`.

Views, panes, pages and popovers load as their own chunks (`web/src/app/lazy.tsx`), and so does the markdown
parser, off the chat's startup path. Views that render chat markdown wait for it, so replies never show as plain text
first. The Codex feed and the sidebar views load when the browser is idle, so opening one never waits on Suspense's 300 ms
fallback hold. Rolldown (Vite 8) keeps lazy views apart but puts the shared `web/src/ui` kit in the entry chunk;
first paint measured the same with it there as with it split out under Vite 7.

Web UI logic is unit tested under `bun test`; there are no click-flow tests. What needs a real
browser is two Playwright files in `web/e2e/`, run in WebKit (standing in for the Tauri window's WKWebView):
`layout.e2e.ts` loads each design screen (`e2e/screens.ts`) once, resizes it to 1024x700, 1440x900 and 2560x1440 and fails
on cropped text, list rows off their row token, overlapping siblings, a control outside its pane, sideways page scroll
and low text contrast in light and dark; `design.e2e.ts` checks fixed measurements (row heights, shared edges, keyboard
moves). Neither takes screenshots. `bun run e2e` starts the stub server (`web/e2e/stub.ts`, :7788, standing in for the API
server and the hub) and a Vite build (`node_modules/.e2e-dist`, about 10s, reused while `web/src`, `shared/` and the build
inputs are unchanged) previewed on :5199 proxying `/api` to it, then runs the tests with one worker per two cores, in 20
to 60 seconds depending on the Mac. No test reaches :7777 or the hub. `E2E_PORT` and `STUB_PORT` move the ports. A run
started while another chat's run holds them takes the next free pair (:5209 and :7798, and so on) with its own build
folder (`.e2e-dist-5209`); only servers left by a run that ended are stopped.

On macOS the layout suite checks access to Launch Services and WindowServer before launching headless WebKit.
An agent's sandbox (Codex, unattended Claude) denies both, and AppKit would abort. The suite then asks
`POST /api/webkit?dir=<repo>` on :7777, its only request there: the server, outside the sandbox, starts
`playwright run-server` in that repo's `web/` on a free port from :9323, stops it after 30 idle minutes, and the
tests connect to it. A set `PW_TEST_CONNECT_WS_ENDPOINT` skips the probe. Where `ps` or `kill` is denied, a port
pair the run cannot free is skipped for the next one.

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
`server` and `web` `test` scripts pass `--parallel`, which runs each file on its own. A plain `bun test` passes in
`shared/` (1103 tests) and `assistant/` (330), and fails 13 of 931 in `server/` and 64 of 2524 (plus 1 error) in
`web/`: all from frozen `agent/claude/sessions`, `session/build`, `web/src/hub` and `web/src/sessions` tests, whose
modules read the home folder at load or whose mocks are never put back. A test file that mocks a module copies the
real one first and mocks it back in `afterAll`; one that stubs globals calls `unstubAllGlobals` there.

The native Android client in `android/` speaks the same protocol; see [Phone and other Macs](macs.md#native-android-app).
Its design tokens come from `android/tokens.css`, a frozen copy of the web tokens from 5 Dec 2026: web token changes no
longer reach the app, and `generateTokens` regenerates `Tokens.kt` from that file. Never edit it to follow the web.

## GPUI desktop app

`desktop/` is a Cargo workspace for the native desktop app that will replace the Tauri window (`app/src-tauri`). The
crate `desktop/app` (binary `agentview`) runs on crates.io `gpui` through `gpui-kit`, with `gpui-webview` for web views
(see `docs/decisions.md`). `desktop/install.sh` builds it into an `AgentView.app` bundle (`desktop/Info.plist`, bundle
id `no.pradhan.agentview` as the Tauri app had) and installs it at `/Applications/AgentView.app`; `bun run --cwd desktop
dev` runs it unbundled. Both talk to the unchanged server; the server needs no change, since the GPUI app sends no Origin header (as on
Android).

Folders by feature, as on web: `protocol/` (serde types for the `shared/protocol.ts` messages; an unknown `type` is
logged once and skipped), `net/` (the `/api/events` stream with `Last-Event-ID` resume and Android's backoff,
`POST /api/cmd`, the earlier-events fetch, and one `impl Api` file per route group: `files.rs`, `language.rs`, `git.rs`,
`terms.rs` with the terminal WebSocket; blocking calls run off the foreground thread), `store/` (the chats as a GPUI
entity, with Rust ports of the append rule, `mergeTail`, held order and session order), `shell/` (single instance,
saved frame, ⇧⌘Space, test bridge), `sidebar/`, `chat/` (transcript, pending and review cards, composer), `diff/` (Rust ports of
`fileDiff`, `revertBlock`, `splitDiff`, `diffKinds`, `statChange` and the stage block rules with their fixtures; the
inline and split diff views), `workspace/files/`
(the Files and Search pages: explorer tree with create, rename or move and delete, ⌘P switcher with web's fuzzy match,
⇧⌘F search with replace using JS replacement rules), `workspace/editor/` (gpui-component's code editor with
tree-sitter grammars per language web highlights, tabs, ⌘\ split sharing one buffer, ⌘S save with the read's mtime
and a Changed on disk banner, ⌘F and ⌥⌘F find and replace, ⌃G go to line, hot exit of tabs and unsaved text in
`gpui-editor.json`, TypeScript and Python language features over `/api/ts` attached as gpui-component providers in
`language.rs`, change markers and caret-line blame in `gutter.rs` and `marks.rs`, and the diff modes with block Stage,
Unstage and Revert in `blocks.rs`), `workspace/changes/` (the Source Control page and the history graph with compare,
lanes ported from `graph/lanes.ts`), `workspace/terminal/` (the ⌘J panel: an `alacritty_terminal` grid per
`/api/terms` terminal painted on a canvas, plus run-in-terminal), `hub/` (the local hub copy as a GPUI entity: opens
`assistant.db` in the app data folder, keeps the shown rows per synced table and syncs through
`/api/assistant/sync` once a minute and after each edit; `hub/home/` the Home page, `hub/tasks/` the Tasks page, `hub/meetings/` the Meetings pages, `hub/wiki/` the Library (index, page, Review), `hub/board/` the Board, `hub/jobs/` Routines, `hub/search/` the hub Search page, `hub/ask/` the Ask bar under hub pages, `hub/rows.rs` shared row helpers, `hub/plan.rs` the day planner
and `hub/time.rs` local-time helpers), `finance/` (the Finance page: Markets, Portfolio, Watchlist, My finances and a stock
or instrument page over the server's `/api/finance*` routes, `net/finance.rs`; `rules.rs`, `market.rs`, `world.rs` and
`personal_rules.rs` port the shared finance view logic with `finance.json`, `market.json`, `money.json` and
`world.json`), `travel/` (the Travel page: the trip list, a trip's itinerary, checklist, receipts and notes over
`/api/travel*`, `net/travel.rs`; `rules.rs` ports the page's part of `shared/finance/travel.ts` with `travel.json`),
`ops/` (Deploy, Pull requests, MCP servers and Usage over the chat's ops routes, `net/ops.rs`; `mcp_rules.rs`,
`usage.rs` and `github.rs` port the web ops logic with `mcp-groups.json`, `mcp-detail.json`, `toggle-connector.json`
and `usage.json`),
`settings/` (Settings: Appearance, Editor, Models, Macs, Tools and About groups; `prefs.rs` keeps
`gpui-settings.json`, and picking a Mac restarts the app on it), `design/` (the design system site: guidelines from
`docs/design/*.md`, the token swatches in dark and light, and the shared GPUI pieces with live demos),
`hub/summary/` (the Slack summary: the task report with `report.rs`, the latest Slack brief and the Slack chats read
lately), `sketches/` (the chat's HTML sketches; `rules.rs` ports `shared/text/sketches.ts` with the `sketch-*.json`
fixtures), `palette/` (the ⇧⌘P / F1 command palette over every sidebar page, the workbench actions and the chats;
`rules.rs` ports web's command ranking) and
`theme/` (a frozen copy of the web tokens, light and dark from the macOS appearance, like Android's).

The crate `desktop/hubstore` holds the local hub copy both desktop apps use: the SQLite store the Tauri app's
`assistant_*` commands call (a path dependency until Tauri is retired) and Rust ports of the web's `local.ts`,
`sync.ts`, `localRows.ts` and `runSync` (schema and column upgrades, guarded row swaps, field-time merge, batched push
with parking after three rejects). Its synced columns come from `shared/fixtures/tables.json`, so a new hub column
needs no Rust change. Both apps may open the same `assistant.db` at once (WAL).

Every page is GPUI; `sidebar::PAGES` lists them in sidebar order and the palette offers each. The one web view left
shows a sketch's HTML on the Sketches page, loaded with the sandboxed document `sketch_doc` builds. A native web view
paints over GPUI content in its bounds, so it is hidden while another page or the palette shows, and ⌘P over Sketches
opens the files page first.

Rules web and Android test through `shared/fixtures/*.json` are ported to Rust and run the same files from `desktop/`
tests. `bun run check:rust` runs fmt, clippy, tests and `cargo deny` (licences, bans, sources from `desktop/deny.toml`:
MIT-compatible licences only, no Zed crate but `gpui*`) for `app/src-tauri` and `desktop/`. Run it when either changes.

## Code shape

- Layers call downward only. Web: components call hooks and `*Logic.ts` files, which call the API module
  (`web/src/app/api.ts`) or the Codex data store (`web/src/hub/data/` and each feature's `data/` folder); components never call `fetch` themselves.
  Server: `http/` routes call `session/`, `workspace/` and `integrations/`; only `agent/` talks to the Claude SDK.
  The hub imports Node helpers from `shared/node/`; from `server/src` only the Claude accounts, settings and Chrome
  launch modules (a `noRestrictedImports` override in `biome.json`).
  Android mirrors web: screens read state holders, which call `net/`.
- Server calls on web live in a feature API file (`chat/chatApi.ts`, `workspace/fileApi.ts`, `ops/opsApi.ts`,
  `sessions/sessionApi.ts`, `sessions/pickers/folders.ts`) built on `fetchJson` or `apiUrl`/`api()` from `app/api.ts`. A new call
  goes in the API file of its feature.
- Files by role: `Foo.tsx` renders, `useFoo.ts` holds its state and effects, `fooLogic.ts` (Android `FooLogic.kt`) holds
  pure logic with its tests. Folders are features (`chat`, `sessions`, `workspace`, `ops`, `hub`), then sub-features,
  not kinds of file. A folder over 25 non-test source files splits by sub-feature, not by kind of file;
  `shared/folderSize.test.ts` fails otherwise (its allowlist holds the folders not yet split).
- A web feature folder imports `ui/`, `styles/`, `app/` and `shared/`, not another feature; `ui/` imports no feature.
  `web/src/importGuard.test.ts` holds today's crossings in `importGuard.baseline.json`, which only shrinks.
- Logic that web and Android both carry (prompts, parsers, queue order, labels) changes on both sides in the same commit.
  Where a `shared/fixtures/*.json` case list exists, both test suites run it; add a case there when you change that logic.
- UI comes from the design system ([design-system.md](design-system.md)): web features import components only from
  `web/src/ui` (`ui/index.ts`; Biome `noRestrictedImports` fails a deep import), Android features from `nativeapp/ui/`.
  Keyboard and focus behaviour lives once in `web/src/ui/a11y/` (`useRovingFocus`, `useTypeahead`, `useDismiss`,
  `useReturnFocus`, `useAnchor`, `useFieldIds`), used by RowList, Menu, Dialog, Popover, Tabs, RadioGroup and QuickPick.
  `web/src/ui/enforce.test.ts` and Android `ui/EnforceTest.kt` fail on raw controls, inline styles, `title=`, ARIA roles,
  raw CSS values, material3 imports or fully qualified material3 names and raw dp/sp outside `ui/`; their baselines are empty.
- Styles: `styles/index.css` holds only what the first screen needs; a feature's CSS is imported by the views that use it. The build keeps only the codicon rules for icon names that appear as string literals in `web/src` (`web/codicons.ts`), so name an icon as a literal, never from a template; a test fails otherwise.
- Format and lint are Biome's job (`biome.json`: 120 columns, the recommended rules, cognitive complexity at most 15), for
  TypeScript and CSS. `bun run check` runs the format check, `scripts/lint.ts`, the type checks and the unit tests;
  `scripts/lint.ts` compares the findings per rule and file with `lint-baseline.json` and fails when a count rises, so
  old findings stay until their code is touched and new ones cannot land. It also fails when a count fell until
  `bun scripts/lint.ts --update` lowers the baseline, so freed slack cannot let a new finding in. It also counts an exported type name
  declared in two of `server/src`, `web/src` and `assistant/src` (`custom/duplicateType`): such a type goes in `shared/`.
  `bun run hooks` (run by `bun install` as `prepare`) installs the same format and
  lint check as a git pre-commit hook, a commit-msg hook for the subject rule, and a pre-push hook that runs `bun run check`. The rules for agents are in `AGENTS.md`.
- Patterns: one way each. Older code that differs is in the lint baseline or not yet moved; new code uses these.
  - Store (web): shared client state is a `createStore` (`web/src/ui/hooks/createStore.ts`).
  - Loading (web): a component loads server data with `useLoad` (`web/src/app/useLoad.ts`) or a store, not an ad hoc
    `useEffect(() => fetchX().then(...))`.
  - API calls (web): only the feature API files (`*Api.ts`) and `hub/data/` or `hub/<feature>/data/` call `fetchJson`/`postJson`
    (`web/src/app/api.ts`); `app/api.test.ts` fails otherwise.
  - Validation: a route that takes a body passes a zod schema to `entry()` (`server/src/http/routeTypes.ts`), or
    `objectBody` when its handler checks the fields; `Ctx.body` is `unknown`, so `tsc` rejects an unchecked read, and a
    bad body is a 400. `/api/cmd` checks the type against every `ClientMessage` type.
  - Errors: a route throws `BadRequest`/`NotFound` (`shared/node/http.ts`) or returns `failed(status, message)` for
    other statuses; the dispatcher logs every 500. An empty
    block needs a comment saying why (`noEmptyBlockStatements`).
  - Logging (server): `log(area, message, err?)` from `server/src/log.ts`; `noConsole` covers server and hub source.
  - Config: env variables are read in `server/src/config.ts` (`noProcessEnv` elsewhere, old reads baselined).
  - State folder: `STATE_DIR` from `server/src/config.ts`.
  - Time: epoch milliseconds, `now` as a parameter; `MIN`, `HOUR`, `DAY`, `WEEK`, `dayStart` from `shared/time.ts`.
  - Ids: `newId`, `shortId`, `hashId` from `shared/node/ids.ts`.
  - Persistence: state files are written with `writeJson`/`writeJsonSync`/`jsonFile` (`shared/node/json.ts`, temp
    file and rename) and read back through a parse that drops bad rows (`parseSaved` in `host/restore.ts`, `Runs`). A `jsonFile` update over a file that does not parse copies it to
    `<file>.bad-<time>` first, and one over a file it cannot read throws instead of writing the default. `update` and `clear` also hold
    `<file>.lock` (`pidLock` in `shared/node/pidLock.ts`), so the API server and the host never interleave a read and
    write of one store. A lock left by a crash is taken over when its pid is dead, holds this process's pid, or is
    older than 30 s, so a pid reused after a reboot does not block the store. Only the taker holding the O_EXCL
    `<file>.takeover` guard (abandoned after 5 s) judges and removes a stale lock, so two or more takers cannot both win.
  - Storage (web): `localStorage`/`sessionStorage` only through `readText`/`saveText`/`stored`/`save`/`readFlag`/`saveFlag` in `web/src/ui/util.tsx` (Biome `noRestrictedGlobals`).
  - Node helpers the server and hub share live in `shared/node/` (not type-checked by web); `plural`, `sleep`,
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
  (`codex/`) for the hub rows with its own disk cache. Screens read their `StateFlow`s.
- Loading: a screen loads page data with `rememberLoad(keys) { ... }` (`ui/Collect.kt`), which keeps the last data
  while it reloads and turns errors into `loadErrorText`, or reads a store; not an ad hoc `LaunchedEffect` fetch.
  Flows are read with `collectAsStateWithLifecycle` (or `select` in `ui/Collect.kt`).
- Server calls live in `net/Api.kt` (shared calls, build polling included) or a feature `*Api.kt` file
  (`finance/FinanceApi.kt`, `travel/TravelApi.kt`, `codex/meetings/MeetingsApi.kt`): a class over `Api` reached as
  `hub.finance`, `hub.travel`, `hub.meetings`, with typed `suspend` calls. Wire types shared across features are in
  `net/Wire.kt`. Every `ServerMessage` type is a branch of `parseMessage` in `net/Protocol.kt` or in its `IGNORED`
  set; `shared/parity.test.ts` checks it.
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
when the chat starts and kept on resume, fork, tries, builds and restore:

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
   (`chat/capabilitiesLogic.ts`, Android `CapabilitiesLogic.kt`). The list (`Capabilities` in `shared/protocol.ts`):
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
   `host.limit`, every driver calls `host.compacted`, and the command router owns `/tries`, `/compact`
   and `/code-review`. Drivers only report raw facts.
7. AgentView tools live once in `agent/tools/`. Claude and legacy OpenRouter get them through the in-process adapter, Codex
   through a stdio MCP server (`agent/tools/stdio.ts`) the host starts, named `agentview` so steps render the same.
8. Words: text tied to one chat uses `providerLabel`; text that is not says "the agent". The hub Ask chat and other hub
   background work stay on Claude.
9. New chats use the explicit provider or `defaultProvider`. An unavailable route stops startup.
   `chat-providers.json` stores provider and runtime by session ID. Old strings select the SDK for Claude and
   legacy OpenRouter, or app-server for Codex. Unmarked Claude transcripts still open. Conflicting transcript
   stores and missing native journals stop recovery. Forks, tries, builds and restore records carry the runtime.
   `strategyOf(sessionId)` resolves saved history.
10. Strategy: `agent/registry.ts` holds `PROVIDERS`, typed `Record<Provider, ProviderStrategy>` (`agent/types.ts`), with
   the objects beside each driver (`agent/claude/strategy.ts` for Claude and legacy OpenRouter, `agent/openrouter/strategy.ts` for native, and `agent/codex/strategy.ts`).
   Feature code (`http/`, `host/`, `session/`, `usage/`, `workspace/`, `agent/tools/`, `index.ts`) calls
   `provider(id).<part>` and never imports `agent/claude/`, apart from the neutral chat state allowed by the
   `noRestrictedImports` overrides in `biome.json`. Its parts: `driver` (takes `unattended` and an account), `verifyLimits`, `accounts`,
   `rememberAccount`, `memory`, `memoryDirs`, `resume`, `modelSet`, `settings` (OpenRouter's page);
   `transcripts` (`path`, `list`, `read`, `tail`, `search`, `firstCommit`, `info`, `rename`; cross-provider callers such
   as Sessions, chat search and summaries merge every store through `agent/allChats.ts`); `usage` (`keys`, `sample`,
   `chatKey`, `backfill`: plan samples per key, `codex` for Codex, so helper counts and limit text follow the chat's
   provider; drivers record tokens per turn, priced only in clients through `shared/finance/prices.ts`); `connectors` (`list`,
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
| `settings.ts` | Key, favorites and default choice in `~/.agentview/openrouter-private/settings.json` (0600), served at `/api/openrouter/native` |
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
  `.agentview/specs/*.md`. Commit runs `git commit -a` after approval with hooks, signing and fsmonitor off, so the
  agent cannot create files or run checks.
- Not available: attachments, rewind, MCP management, unattended jobs.
- Backups: hourly and daily state archives include the journals, private settings, routes, queued prompts and run
  checkpoints. Restore into an empty state folder with the host stopped. Treat the archives as credentials.
- Tests: `bun test server/src/agent/openrouter/`, plus the provider baseline (see Client), which runs a native chat with no
  vendor CLI on `PATH`.

## Access

Only this Mac and NetBird peers may connect, and requests from other origins are refused (`shared/node/access.ts`). The
server (:7777 and the :5173 redirect) and the hub (:7790) listen only on `127.0.0.1`, `::1` and this Mac's NetBird
addresses (`listenOn`); when NetBird is down at start they listen on loopback and add its addresses within a minute of
it coming up.

One listener is loopback only: the ask endpoint (`POST /api/ask`, `server/src/ask/`) binds `127.0.0.1` on `ask.port`
(default 7791) with its own `Bun.serve`, never `listenOn`, so NetBird peers and the LAN cannot reach it, and no setting
changes the hostname. It also refuses a peer that is not loopback, a `Host` other than `127.0.0.1:<port>` or
`localhost:<port>`, and any request with an `Origin` header, then checks the Bearer token in `~/.agentview/ask-token`
(see Ask in `docs/features/tools.md`).

The web page and the desktop window run under a content security policy (CSP) from one source, `csp(target)` in
`web/csp.ts`: scripts only from the app itself (no inline script; the theme boot script is `web/public/theme.js`),
inline styles allowed, and `connect-src` limited to the same origin, `localhost` and `*.netbird.cloud` on any port
(the desktop variant adds the `ws:` forms, Tauri IPC and Mac hosts for images). The build adds the web variant as a
meta tag (`cspMeta()` in `web/vite.config.ts`, skipped for the desktop build and the dev server); `tauri.conf.json`
holds the desktop variant, and `web/csp.test.ts` fails if the two drift. The e2e fixture fails any test whose page
reports a CSP violation or a "Refused to" console message.

## Setup for a new user

Nothing is specific to one person or company until `~/.agentview/settings.json` says so. The server creates it on the first
start and fills in what applied on that Mac (a hub there, a deploy service reachable, extra Claude accounts logged in);
anywhere else it is empty. A settings save refuses (500) while the file exists but does not parse, so a bad edit is not
replaced by the defaults. Keys, all optional:

| Key | Default | Effect |
|---|---|---|
| `deployUrl` | empty | Base URL of the deploy service. Empty hides the Deploy page, its nav item, palette entries and the Android screen, and `/api/deploy/*` answers 404. |
| `owner` | "the owner" | Name in the Slack auto-reply texts. |
| `hubUrl` | `http://localhost:7790` | How phones and other Macs reach the hub; used in push action links and by a server without the hub's launch agent installed, read per call. |
| `accountLabels` | Account 1, Account 2, Account 3 | Names of the `main`, `alt` and `alt2` Claude accounts, for example `{ "main": "Personal", "alt": "Work" }`. |
| `roots` | `["~/workspace"]` | Folders whose subfolders are the repos listed in Workspace and offered for new projects. `AGENTVIEW_ROOTS` (colon-separated) overrides it. |
| `personalRoot` | empty | Folder whose chats use the personal profile, wiki and account (`main`); it is also a root. Empty means every folder is work. |
| `featureUse` | `false` | Opt-in counts of which features are used. On, the web and Android apps post a feature id and a client (`phone`, `web` or `desktop`; anything else is a 400) per action to `/api/feature-use` and the server adds it to today's count in `~/.agentview/feature-use.json` (day, feature id, client, count; a count from an older file without a client reads as `unknown`; 90 days kept; nothing else, nothing sent anywhere). `GET /api/feature-use` returns the kept days as totals plus `clients`, the per-device split. Turning it off deletes the file. |
| `hiddenFeatures` | `[]` | Feature ids the user hid from the app (see `shared/workspace/featureUse.ts`, `hideable`). `POST /api/settings` takes `{ hiddenFeatures }`, drops unknown and non-hideable ids and duplicates, and an empty list is valid. Independent of `featureUse`. |
| `macLabel` | `''` | The name this Mac shows in place of its hostname. `/api/connect` answers it as `hostname`, read on each request, so this Mac's status bar and other Macs' lists (within their 5 s probe cache) show it without a restart. `POST /api/settings` takes `{ macLabel }`: trimmed, at most 64 characters, no control characters; empty clears it, anything else is 400. |
| `ask` | `{ "port": 7791, "model": "haiku", "perHour": 60 }` | The loopback ask endpoint (`POST /api/ask`). `port` is read at start (0 turns it off; only the server on :7777 starts it), `model` and `perHour` on each request. A bad value falls back to its default. Not in the app's settings. |
| `unattended` | `{ "allowWrite": [], "allowedDomains": ["registry.npmjs.org", "pypi.org", "files.pythonhosted.org"] }` | Limits of a scheduled coding chat: folders it may write besides its worktree and the temp folder, and the hosts its sandbox and WebFetch may reach. `localhost`, IP addresses and `*.netbird.cloud` entries are dropped; github.com is not a default. |

The server reads the file on each request, `roots` included, and the host process applies the labels at start, so restart the
server after editing `accountLabels` or `personalRoot`. The phone app starts on `http://localhost:7777` until a Mac address is saved in its Mac address screen.
ntfy and Sentry stay in `~/.agentview/observe.json` and show only when configured there.
