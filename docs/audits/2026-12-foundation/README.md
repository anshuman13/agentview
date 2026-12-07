# Foundation audit, December 2026

Ten areas of AgentView were read and measured in December 2026: data safety, server reliability, performance, the
hub, Android, desktop, tests, security, providers and dependencies. Every measurement ran in the audit sandbox
(`scripts/audit/sandbox.sh`), the e2e stub or the emulator in read-only mode, never against the live server or hub.
Each area file follows [findings-template.md](findings-template.md).

## Area files

1. [data-safety.md](data-safety.md): deletes, overwrites, migrations and backups (DS).
2. [server-reliability.md](server-reliability.md): restarts, resume, queue, sockets, leaks (SR).
3. [performance.md](performance.md): cold start, first paint, bundles, routes, memory (PERF).
4. [hub.md](hub.md): sync, conflicts, keys, scans, hub down (HUB).
5. [android.md](android.md): start, scroll, offline, lifecycle, detekt baseline (AND).
6. [desktop.md](desktop.md): Tauri app and menu bar app (DESK).
7. [tests.md](tests.md): check durations, flakes, rules with no test, lint baseline (TEST).
8. [security.md](security.md): unauthenticated routes, file paths, commands, secrets (SEC).
9. [providers.md](providers.md): limits, accounts, usage, user-facing errors (PROV).
10. [dependencies.md](dependencies.md): outdated and duplicate packages, build time, dead code (DEP).

## Theme specs

Findings under a frozen path (`scripts/audit/frozen.txt`) and fixes too large for one commit go to these specs, each
sized for one build run.

- [specs/data-safety.md](specs/data-safety.md): cross-process stores, Codex bin, backups on every Mac.
- [specs/reliability.md](specs/reliability.md): desktop update and menu bar process lifecycle.
- [specs/performance.md](specs/performance.md): chat search from an index, server memory, highlighter chunk.
- [specs/hub-sync.md](specs/hub-sync.md): client clocks, batched pushes, restore from backup, one hub writer.
- [specs/android.md](specs/android.md): offline hub edits across process death, hub UI errors, detekt baseline,
  main thread merges, background notifications.
- [specs/android-writes.md](specs/android-writes.md): draft writes per keystroke, refetches per stream reconnect.
- [specs/tests.md](specs/tests.md): server tests that leak state, lint baseline review, noisy test output.

## Top 30

Ranked by harm (data loss, crash, wrong result, slow, cosmetic), then by how often a user hits it. Status is `open`,
`fixed <sha>`, `frozen` (the code is under a frozen path; see the theme spec) or `suspicion` (not proven; not fixed in
this run). A row marked "spec" is confirmed but needs more than one commit, so its theme spec carries it.

| # | Id | Harm | Finding | How often | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | [PERF-06](performance.md#perf-06-claude-code-deletes-transcripts-older-than-30-days-when-the-agent-host-starts-the-sdk) | data loss | Claude Code deletes transcripts older than 30 days, pinned and binned ones too | every Mac, every day | fixed 318fe3041 |
| 2 | [HUB-02](hub.md#hub-02-an-auto-close-replaces-the-tasks-whole-text-so-a-note-typed-offline-is-lost) | data loss | an auto close replaces the task text, losing a note typed offline | weekly with offline edits | fixed 837558a13 |
| 3 | [DS-09](data-safety.md#ds-09-queued-messages-are-lost-when-the-host-crashes) | data loss | queued messages are lost when the agent host crashes | each host crash | fixed a515d87dd |
| 4 | [SEC-01](security.md#sec-01-the-vite-dev-server-opens-the-whole-api-terminals-included-to-the-local-network) | data loss | the Vite dev server opens the API and terminals to the local network | while `bun run dev` runs | dropped (gate tested 69e0da0a8) |
| 5 | [AND-01](android.md#and-01-hub-edits-made-offline-are-lost-when-android-kills-the-app-before-they-are-sent) | data loss | offline hub edits on Android are lost on process death | phone offline, app killed | frozen |
| 6 | [TEST-02](tests.md#test-02-tests-run-from-any-other-folder-use-the-real-home-folder) | data loss | tests started outside the four test roots use the real home folder | any agent running one test file | fixed b680e8a4b |
| 7 | [DS-03](data-safety.md#ds-03-a-laptop-deletes-every-pulled-backup-once-the-hub-stops-making-new-ones-for-8-weeks) | data loss | a laptop deletes every pulled backup once the hub stops for 8 weeks | hub down for 8 weeks | fixed e597c24c1, 0b0af7b65, 29821f948, 3ea223000, 060874864, 265b45030 |
| 8 | [DS-01](data-safety.md#ds-01-a-json-store-it-cannot-read-or-parse-is-overwritten-with-its-empty-default) | data loss | an unreadable JSON store is overwritten with its empty default | after a torn write or bad edit | fixed fa49e8ba4 |
| 9 | [DS-02](data-safety.md#ds-02-an-unreadable-settings-file-is-replaced-by-defaults-on-the-next-settings-save) | data loss | an unreadable settings file is replaced by defaults on the next save | after a torn write or bad edit | fixed 2d9ad0c73 |
| 10 | [AND-03](android.md#and-03-an-unreadable-outbox-drafts-or-prompts-preference-is-replaced-with-an-empty-list-on-the-next-write) | data loss | an unreadable Android outbox or drafts preference is replaced with an empty list | after a format change | fixed b3bfec5fa |
| 11 | [DS-08](data-safety.md#ds-08-deleting-a-trip-deletes-its-receipt-files-at-once) | data loss | deleting a trip deletes its receipt files with no trash | each trip delete | fixed 7569add67 |
| 12 | [DS-06](data-safety.md#ds-06-the-hub-database-ignores-assistant_dir-while-the-backup-job-and-backup-routes-honour-it) | data loss | the hub database ignores `ASSISTANT_DIR`, so the backup job copies an empty file | only with `ASSISTANT_DIR` set | fixed 7539d2272 |
| 13 | [SEC-02](security.md#sec-02-push-notifications-send-chat-text-to-a-public-ntfysh-topic-guarded-only-by-its-name) | data loss | ntfy pushes send chat text to a public topic guarded by its name | only with ntfy on | fixed c02749a64, 5d85122e3, 473bf023a |
| 14 | [DS-11](data-safety.md#ds-11-nothing-on-a-mac-without-the-hub-is-backed-up) | data loss | nothing on a Mac without the hub is backed up | every laptop, rare loss | fixed edfb2ba00, 28bcae6f6, 841847a76, 32e8c674a, f9c96450d, 6b96a3912, ec70c9642 |
| 15 | [SEC-04](security.md#sec-04-every-netbird-peer-this-mac-can-see-gets-full-control-with-no-per-device-allow-list) | data loss | every NetBird peer gets full control | depends on the NetBird network | fixed 7b1517d0c |
| 16 | [DS-10](data-safety.md#ds-10-a-failed-transcripts-tarball-is-not-retried-that-day) | data loss | a failed transcripts tarball is not retried that day | rare | fixed 6ed01b1e7 |
| 17 | [DEP-01](dependencies.md#dep-01-the-hub-imports-the-agent-sdk-and-zod-without-declaring-them) | crash | the hub imports the agent SDK and zod without declaring them | any install outside the workspace | fixed 4273e23da |
| 18 | [DESK-08](desktop.md#desk-08-the-app-bundle-is-replaced-underneath-the-running-window) | crash | the app bundle is replaced underneath the running window | each desktop update | dropped |
| 19 | [PROV-01](providers.md#prov-01-a-weekly-or-model-limit-on-claude-neither-marks-the-account-nor-moves-the-chat) | wrong result | a weekly or model limit on Claude neither marks the account nor moves the chat | each weekly limit | fixed 70e086448 |
| 20 | [SR-01](server-reliability.md#sr-01-after-a-host-crash-only-chats-with-an-open-run-come-back-without-their-scheduled-jobs) | wrong result | after a host crash only chats with an open run come back, without their jobs | each host crash | fixed 0b82da298 |
| 21 | [AND-02](android.md#and-02-one-refused-queued-prompt-blocks-every-later-prompt-in-every-chat) | wrong result | one refused queued prompt blocks every later prompt on Android | each refused prompt offline | fixed 98bc84bd9 |
| 22 | [PROV-03](providers.md#prov-03-a-codex-limit-names-the-5-hour-reset-when-the-weekly-window-is-the-one-that-is-full) | wrong result | a Codex limit names the 5-hour reset when the weekly window is full | each weekly Codex limit | fixed 7040cb8e3 |
| 23 | [PROV-02](providers.md#prov-02-hub-runs-never-mark-a-plain-claude-usage-limit) | wrong result | hub runs never mark a plain Claude usage limit | each limit during hub jobs | fixed 70e086448 |
| 24 | [SR-04](server-reliability.md#sr-04-restored-queued-messages-and-a-new-chats-first-message-fail-without-a-word) | wrong result | restored queued messages and a new chat's first message fail silently | after restarts, new chats | fixed ff0cddea1 |
| 25 | [DS-05](data-safety.md#ds-05-deleting-a-codex-chat-skips-the-bin-and-ignores-a-failed-archive) | wrong result | deleting a Codex chat skips the bin and ignores a failed archive | each Codex chat delete | frozen |
| 26 | [HUB-01](hub.md#hub-01-a-device-clock-that-runs-ahead-wins-every-field-it-touches-and-any-future-time-is-accepted) | wrong result | a device clock that runs ahead wins every field, any future time is accepted | one device with a fast clock | fixed 445a628ce (hub side; client frozen) |
| 27 | [DESK-05](desktop.md#desk-05-building-the-desktop-app-wipes-webdist-the-folder-the-live-server-is-serving) | wrong result | building the desktop app wipes the `web/dist` the live server serves | each desktop update | fixed 6240d6e79 |
| 28 | [SR-03](server-reliability.md#sr-03-a-hello-that-fails-leaves-the-api-server-stuck-on-restarting-with-a-stale-chat-list) | wrong result | a failed hello leaves the API server stuck on "restarting" | slow restores over 60 s | fixed 9e530e26c |
| 29 | [DS-04](data-safety.md#ds-04-two-processes-rewrite-the-same-json-files-with-only-an-in-process-lock) | wrong result | server and host rewrite the same JSON files with per-process locks | rare lost update | fixed 0376c7dcc |
| 30 | [TEST-01](tests.md#test-01-plain-bun-test-fails-195-server-tests-only---parallel-passes) | wrong result | plain `bun test` in `server/` fails 195 tests; only `--parallel` passes | each agent following `AGENTS.md` | fixed in part (module mock leaks restored per file, home and roots read per call, shared state reset: plain run 205 to 83 to 37 to 13 fail; the 13 left are frozen victims; web 150 to 64 fail and shared 4 to 0, the 64 left are caused by frozen hub and sessions tests) |

Notes on the data loss fixes: PERF-06 covers every SDK query outside the frozen paths; the summaries query in
`server/src/agent/claude/sessions/summaries.ts` (frozen) still starts without `KEEP_TRANSCRIPTS` and goes to the data
safety spec. SEC-01 was downgraded and later dropped: Vite's own connection gate refuses LAN sockets, tested in 69e0da0a8.
SEC-02's short-topic warning at start came later in 5d85122e3, with 473bf023a measuring a bare topic as written. DS-03's stale-backup notification came later in 0b0af7b65, with 29821f948 keeping the warned day across restarts. 3ea223000 has each pull remove `.tmp` partial downloads over an hour old and join a pull already running. 060874864 posts "No hub backups pulled" when no copy has arrived 2 days after the first check. 265b45030 pulls every file even when one fails, then reports each failure.

Notes on the wrong result fixes: PROV-01 and PROV-02 share one fix in `stopOnOverage` (the name stays, as the frozen
summaries query calls it). HUB-01 caps device times at the hub clock instead of rejecting them, so a phone with a fast
clock still syncs. SR-03 retries the hello every 2 s while connected; the 60 s request limit stays. TEST-01 now has `bun run test` (with `--parallel`) in `AGENTS.md`; plain `bun test` needs the
state leak fixed per test file, which is the tests spec. SEC-03 keeps reading absolute paths anywhere (the viewer
opens files from any folder) and grows the deny list instead of an allow list.

## Below the top 30, still in the fix tasks

The fix tasks walk the table above and then these confirmed findings outside frozen paths, worst harm first. Each is
one commit with a test, or gets an open reason here.

- Wrong result: SR-02 fixed 658b18975, SR-10 fixed c71e1fafe, HUB-03 fixed 132843cbe, DESK-01 fixed 88e4a9e5d,
  DESK-03 fixed cdfe99734, DESK-06 fixed 6240d6e79 (with DESK-05), SEC-03 fixed b4bbf8f16, TEST-03 fixed 6b00c05ed,
  DESK-18 fixed f39c23a97 (`app/menubar/check.sh` is its harness), DESK-14 second half fixed e5c269c28 (Quit kills a server
  ignoring SIGTERM), DESK-14 first half fixed e9328a5fb (Quit stops the
  detached host by its pid file after it saves), DESK-17 fixed 1b6f09a7d (`scripts/start.sh` reloads a
  launchd job that runs another folder's binary); DESK-12 fixed ceaf4c20f (a no-server panel with Retry
  after 5 s) and 0d6e0299e (its "Start server" button in the desktop window); DESK-16 first half fixed 48368f394 (`app/env.sh` stops an ad hoc build unless `AGENTVIEW_ADHOC=1`, and the status bar build names the missing certificate), notarisation stays open until a signing account is chosen. DS-07 fixed 5c74770dc
  (`assistant/deploy/restore.sh` gives a restored hub a new id and keeps its version counter above the old head); DS-11 fixed edfb2ba00 (`backup.sh --local`, installed by `scripts/start.sh` on Macs without the hub), and 28bcae6f6 deletes `.tmp` files over an hour old that a failed `tar` or `cp` left behind. 841847a76 posts "Mac backups are N days old" (or "No Mac backups made") when this Mac's own `state-*.tgz` stops arriving, and 32e8c674a also when its backups folder was never made. f9c96450d runs the same watch on the hub Mac over `~/.agentview/assistant/backups`. 6b96a3912 decides "hub Mac" by the hub launch agent plist, as `start.sh` does, not by a localhost `hubBase()`. ec70c9642 skips the pull and the hub copy watch on a Mac with no hub configured.
- Slow: PROV-07 fixed f579d8d94 (a year of samples 442 MB to 20 MB), DESK-15 fixed b7e114054 (logs capped at 20 MB
  plus one old copy). PERF-03 stays open (performance spec): the fix splits the frozen `codeHighlight.tsx`. PERF-05
  and DEP-04 stay open with no fix worth a commit (see each finding). PERF-04 fixed 05f9df6ec: the root Suspense
  fallback let React hold first paint back 300 ms; first paint 391 ms to 74 ms on `/`. PERF-07 (new) fixed 7bac72388, f45704810,
  8a16e4f78, af35d4547: Explorer, RepoPicker, WorkPane, BrowserPane, McpPage and Sketches opened in about 317 ms after
  the same throttle, now 13 to 25 ms prefetched; WebKit starts the prefetch 200 ms after load, not 1.5 s after
  render. Frozen Usage and Settings still take about 318 ms (recorded only).
- Deeper pass (task 17, desktop: the area with the most confirmed findings): DESK-20 (new, wrong result) fixed
  fee640b73, DESK-07 (cosmetic) fixed 8d74aa8a6, DESK-02 fixed by cdfe99734 (the build is its own process
  group) and bed14bf8a (the watchdog counts no failure while a build runs). DESK-09 fixed 1ed078707 (the window reopens at its last
  frame, moved onto a display that still exists, and its last zoom); DESK-11 fixed 3f3b81017 (a taken ⇧⌘Space shows a one-time status bar notice and an unavailable row in the help); DESK-19 fixed ede6f4d0e (`build:ui` clears all of `app/www` but `icon.png`); DESK-13 fixed 96692ff2a (the menu bar and notification clicks open the desktop app and its chat).
- Cosmetic: TEST-05 fixed a3142f93f (the session tests no longer print 44 `loadUsage failed` lines per check).
- Cosmetic: HUB-04 fixed 3a5edea71 (`openDb` creates the folder of the file it opens, not the live hub folder),
  HUB-06 fixed e84c60920 (`GET /backups` lists nothing instead of answering 500 before the first backup).
- Cosmetic: PROV-04 fixed 5b0c2fe07 (a refused OpenRouter key points to Settings, not `/login`), PROV-08 fixed
  b71f27e1f (a failed Claude turn says why in words, with the first error kept).
- Cosmetic, open: DEP-06 (build tools one or two majors behind) stays open for TypeScript 7 in `web/`, which
  waits on 28 errors in the frozen `web/src/ui/enforce.test.ts`; each major went in its own commit with
  `bun run check` and `bun run e2e` after it. Vite 7 and `@vitejs/plugin-react` 5 are in, fixed 930f3b0c3.
  `@xterm/xterm` 6 is in, fixed 32f1e462e, with Option+Left/Right word jumps kept by `TermPane.tsx`.
  `@types/node` 26 is in for `server/` and `assistant/`, fixed 4bfc04172, with 0 type errors before and after.
  Vite 8 and `@vitejs/plugin-react` 6 are in, fixed 07d784af8, with cold builds at 0.5 s instead of 10.9 s and
  no measurable change to first paint. TypeScript 7 is in for `server/`, `shared/` and `assistant/`, fixed
  a8ccad37b, after b6dcf7d8c and 1303ca4db cleared the errors outside `enforce.test.ts`. The in-range updates
  are in for the three workspaces, fixed dc100ed2d, and for the root's `concurrently` 9.2.5 in the commit that
  wrote this line; only `bun.lock` changed both times.
- Cosmetic: PROV-05 fixed f47d83d9a: `limitReset` reads the clock in the zone the notice names, such as
  "(America/New_York)", and uses local time only when the zone is missing or unknown.
- Cosmetic: SR-09 fixed 53e717f72 (the note on a chat trimmed twice counts every hidden event), AND-05 fixed
  c6a625220 (Android says "Not connected" only for network errors and no longer for a cancelled scope), and the AND-06
  notice action and transcript sync catches it never reached fixed 9012e85d1. The four AND-06 effect lambdas outside
  frozen paths (`ChangesUi.kt` onBack and onCounts, `DeployUi.kt` reload, `McpUi.kt` recheck) were read and none acts
  on a stale value; their baseline entries stay. The AND-06 unused parameters outside frozen paths are gone
  (7205f8908): five removed, one stale entry, baseline 1316 to 1309 entries.
- TEST-06 (new, wrong result) fixed d2ec7fac5: the hooks tests no longer start the real Claude CLI; a guard fails any test that
  does.
- TEST-08 (new, cosmetic) fixed f65d41da4: the Mac name layout test no longer saves a screenshot into `web/e2e/shots/` on every
  e2e run, and `web/.gitignore` ignores that folder.
- TEST-09 (new, wrong result) fixed d2649615b: a unit test runs the dev reload patch on the installed
  Vite client, so a Vite bump that breaks it fails `bun run check` instead of reloading the page on every reconnect.
- TEST-10 (new, crash) fixed 5d01f14d8: a Codex chat whose process ends while compact, clear or an MCP call waits for
  it says "The codex process ended" instead of a null read. TEST-11 (new, crash) fixed 332d84f16: adding an MCP
  server while the Claude process restarts no longer reads a null process. Both came from the `noNonNullAssertion`
  review, which read all 83 non-test findings outside frozen paths and typed or explained the other 75 (bfc486f0a).
- TEST-12 (new, data loss for a public repo) fixed 9a9880da1: `commit-msg` now
  checks the subject against the private list and refuses en dashes and ` -- `, and `pre-commit` checks added paths
  and added lines that start with `+`. A later fix (c720c4cb8) makes `commit-msg` count the 50-character limit in characters,
  not bytes, so a subject with `æøå` passes under `LC_ALL=C` (a launchd job or GUI client with no `LANG`); the test
  now also covers 50 and 51 characters, a body line and a trailing period.
- TEST-07 (new, wrong result) fixed ddb5f518f: the Changes view clears a stale git status and shows the error when the
  status request throws. Found in the TEST-04 pass, which removed every `noEmptyBlockStatements` and
  `noUnusedImports` baseline entry outside frozen paths (9fd2f1716, a8915a597).
  The `useExhaustiveDependencies` entries outside frozen paths were all read too (940c51777, 8be0908d0):
  none hides a stale value, so each is marked with a `biome-ignore` reason.
- `custom/duplicateType` reviewed (2abc332ab, 48a32c466): 23 findings to 9, no drifted wire field; five wire types moved
  to `shared/protocol.ts`, eight same-name types renamed; the 9 left each have a frozen side (`tests.md`).
- `noFloatingPromises` reviewed (60cc5680a): 24 findings to 13, all frozen; the 11 read each end in a catch or call a
  function that never rejects, now marked `void`. `noArrayIndexKey` reviewed (facc5889b): 60 to 33, all frozen; none
  of the 27 read moves row state, each got a `biome-ignore` reason. No new finding in either.
- `noExplicitAny` reviewed (6a320a013): 102 findings to 64 (tests and frozen
  paths); of the 38 non-test entries read, 21 are typed and 17 per-method protocol reads got a `biome-ignore` reason.
  No new finding.
- DEP-03 (cosmetic) fixed 501e42b4e: six dead exports outside frozen paths deleted; the two finance ones are frozen.
- DEP-02 (cosmetic) fixed 5b9fa6cce: web declares the four CodeMirror and Lezer packages it imports instead of the unused
  `codemirror` meta package; `@codemirror/search` leaves the install, the bundle is the same size.
- HUB-07 (new, wrong result) fixed 3d6319edf: the server's hub mirror starts over instead of looping when a restored hub
  answers below its version.
- HUB-08 (new, wrong result) fixed 3c627cddc: the server reads `hubUrl` per call and no longer picks localhost because an old
  hub database is left; the hub Mac is told by its installed launch agent.
- Helper drafts folded in (task 27): AND-12 (new, data loss) fixed e664878ee, the offline chat copy is written via a
  temp file and rename. AND-07 (slow) is closed after measuring (below), AND-13 is fixed (below); AND-08,
  AND-09, AND-10 (frozen) and AND-11 are in the Android spec. AND-11's notice slice is in (2f709b3b1, a920535c5, 4d8409ca2, c29159c0e, 7cc0a0ea8: a background stream down 2 minutes posts "Notifications
  paused", from an idle alarm since a coroutine delay posted nothing in 10 minutes of forced Doze; with the alarm it came after 4 minutes, and the alarm posts it itself when Android has killed the app, 3 minutes 22 s after `am kill`; a 15 minute check alarm while connected covers a kill or a frozen drop with the stream up, about 18 minutes on the emulator; a receiver for boot and app update re-arms the 2 minute step, since a reboot clears the alarm, notice within 2 minutes 19 s of boot); the foreground service choice stays with the owner.
- AND-07 (slow) closed without a fix: typing 100 characters on the emulator gave a 90th percentile of 38 to 40 ms and
  19 to 21% janky frames with one draft held, and 40 to 42 ms and 20% with 30 drafts of 2000 characters, so the
  per-keystroke rewrite does not show and the debounce is not worth the changed save timing.
- AND-13 (suspicion, slow) confirmed and fixed 7c635c9e8: ten stream drops on the emulator made 80 refetch requests
  before and 16 after; a reconnect refetches settings, the workspace and the MCP groups at most every 30 s.
- HUB-09 (slow) fixed eacefe159: a locked hub database answers 503, which the clients retry quietly, instead of 500.
- HUB-10 (new, wrong result) fixed 000c440f8: the server's own hub calls (task tools, build-to-card link, Find in calendar)
  retry a 503 three times with a short backoff instead of failing.
- HUB-11 (new, data loss) fixed d1b529322: a merged PR's shipped note retries a 503 like the other hub calls instead of
  being lost.
- SR-05 (wrong result) fixed 5513b5f05: Stop arms its 15 s kill before asking the CLI to interrupt, so a request that never
  answers still ends in a kill.
- SR-06 (wrong result) fixed 14e57cab4: a prompt waits at most 5 s for the connector pickup, so a hung MCP request no longer holds
  that prompt and every later one in the chat.
- DESK-04 (wrong result) fixed a321f1575: the desktop build's pid is kept beside `app-built.sha`, so a server restarted mid
  build answers "building" instead of starting a second build over the same folders.
- SR-07 (wrong result) fixed 6cf7b642f: a host replaces a stale socket file only under a pid lock beside it, so of two
  hosts starting together exactly one serves instead of one running unreachable with the same chats.
- PROV-09 (suspicion) guarded 82cca8bf3: a unit test fails `bun run check` when the installed SDK's `Query` loses the experimental
  usage method that limit checks and usage samples call.
- PROV-06 (wrong result) fixed 6ed1362d2 and 18dcd897c: a limit the server clears is no longer
  kept in the hub's own copy, so `learn.ts` and `wikiUpdates.ts` stop skipping work until the old reset, and
  `limits.json` writes hold the DS-04 lock file, so a mark the hub writes meanwhile is no longer dropped. a561b1ba6
  proves it across two real processes: 2 x 50 marks all reach the file within the 500 ms wait, no fix needed.
- DS-04 (wrong result) fixed 0376c7dcc: a `jsonFile` update holds a pid lock file beside the store across processes, so the
  server and host no longer drop each other's Codex chat, pin or seen updates. `limits.json` (PROV-06) now takes the same
  lock. 50471294c proves it across two real processes: 2 x 200 updates all land in about 0.6 s, no fix needed.
- DS-12 (new, wrong result) fixed 405bf65ee: a lock file left by a crash is stale after 30 s or when it holds this process's own
  pid, so a pid reused after a reboot no longer blocks every update of that store.
- DS-13 (new, wrong result) fixed a0a792e3c, f3e5f6b39 and 03be84040: only the taker holding a `<file>.takeover`
  guard removes a stale lock, and it rechecks the guard and the lock before the unlink, so two or three processes
  taking over the same dead lock no longer both hold it, even when one sleeps inside the guard.
- DS-14 (new, wrong result) fixed 202f535b6: `unlock()` removes the lock only if it still holds this taker's token, so a
  holder that ran past 30 s no longer deletes the lock that replaced its own.
- DEP-07 (cosmetic) fixed 7974e6bdb: the three `audit-*` helper worktrees removed (54 MB); the `agent-*` one (1.0 GB) followed on 7 Dec, in the commit that wrote this line, once nothing held it.
- Frozen, in the specs only: PERF-01, PERF-02, HUB-05, AND-04, parts of AND-06 and TEST-04.
- SR-08 (suspicion) not reproduced: with the API server stopped for 60 s during a 100 KB/s turn from a fake API
  (`scripts/audit/stall.ts`), host RSS levelled off at 223 MB and stayed at 258 MB after; no cap added.
- DEP-05 (suspicion) closed: the SDK changelog for 0.3.326 to 0.3.337 has no fix for PROV-01, PROV-06, PROV-09, SR-05
  or SR-06, so the pin stays at 0.3.325 (entries in the finding).
- DESK-10 (suspicion, wrong result) confirmed and fixed b3b87d620: a second desktop app copy shared the hub copy's sync
  cursor and its writes failed with "database is locked"; it now raises the first window and exits.
- SEC-04 (suspicion, data loss) fixed 7b1517d0c: an optional `~/.agentview/peers.json` list of NetBird names limits
  which peers reach the server and the hub; without it every NetBird peer may connect, as before.
- Chat and docs HTML sanitizing (suspicion, data loss) not reproduced: `md.test.ts` and new `clean()` cases in
  `markdownRender.test.ts` found no payload that keeps a handler, a script URL or a running element
  ([security.md](security.md#checked-and-found-sound)); no fix needed. `web/e2e/sanitize.e2e.ts` then ran `clean()` on
  WebKit's own parser through the docs pane with mXSS, namespace, nested `template`, obfuscated `javascript:`, `srcset`
  and `formaction` payloads; none got through, so still no SEC finding.
- Mermaid diagrams on WebKit (suspicion, data loss) not reproduced (1e19e0ac7): chat diagrams skip `clean()`, and
  mermaid's `strict` mode removed every `init` override, `click`, `link`, label and style payload; the case fails with
  `loose` ([security.md](security.md#checked-and-found-sound)). No fix needed.
- Small `suspicious/*` baseline groups (suspicion, wrong result) not reproduced (c476bba32): all 19 non-test findings outside
  frozen paths read, none a bug; fixed plainly or marked `biome-ignore`, baseline down 19 ([tests.md](tests.md)).
- Remaining correctness and suspicious lint groups (14a5edb7e; assignments in expressions, comma operators, unused variables and
  parameters and four smaller rules) not reproduced: all 34 findings outside tests and frozen paths read, none a bug;
  rewritten plainly, dead props removed or marked `biome-ignore`, baseline down 34 to 1367 ([tests.md](tests.md)).
- `a11y/*` keyboard groups (suspicion, wrong result; 20c2825d7): all 63 findings outside tests and frozen paths read. One real gap:
  the other Macs in the Macs popover could only be picked with a mouse, now keyboard rows; 2 roles added for an `aria-label`,
  the other 60 marked `biome-ignore` with the reason, baseline down 63 to 1304 ([tests.md](tests.md)).
- `suspicious/noImportCycles` init order (suspicion, crash; 99d50630e): all 61 findings outside tests and frozen paths
  read. One load-order hazard: the registry builds the Claude strategy at load, which read `claudeResume` before
  `resume.ts` could have run; it only worked because another import loaded that file first. Now read at call time,
  with a test that loads each registry cycle member first ([tests.md](tests.md)).
- `style/noProcessEnv` (suspicion, data loss; e6bb23a39, fc39f56ab): all 54 findings outside tests and frozen paths
  read. No state path is read before the test preload or `sandbox.sh` sets its variable, but the preload kept what the
  calling shell carried: tests run from a hub job shell with `ASSISTANT_DIR` set opened the live hub database, and a
  chat shell passed `PORT=7777`, `AGENTVIEW_NTFY` and `CODEX_HOME` through. `test-setup.ts` now clears them, with a
  test; `PORT` is read once in `server/src/config.ts`, the other 49 marked `biome-ignore` with the reason, baseline
  down 54 to 1250 ([tests.md](tests.md)).
- Last small lint groups (suspicion, wrong result; a807f6cd3): the 8 `useMathMinMax`, `useTemplate`,
  `noUselessFragments` and last `noNonNullAssertion` findings outside tests and frozen paths read. No bug: the three
  `shared/finance` min/max reads compare day strings, where the suggested `Math.max` would return `NaN`, so they carry
  a `biome-ignore` with that reason; the rest were rewritten, baseline down 8 to 1242 ([tests.md](tests.md)).
- Suspicions not fixed in this run: AND-08 and AND-10 (SEC-01 dropped, its Vite gate tested in 69e0da0a8); HUB-05 and
  PERF-02 are confirmed with only their cost or cause a suspicion, and are frozen. SR-08 was not
  reproduced, DESK-08 dropped (desktop.md), DEP-05 closed and PROV-09 guarded (above); TEST-04 is left only under
  frozen paths.

## Goal trace

Every confirmed data loss, crash and wrong result finding outside frozen paths that a commit fixed, with the test
that stands for it. "Fails" means the test was run again in December 2026 with only the fix's non-test files
reverted (`git show <sha> -- <files> | git apply -R` in a scratch worktree, at HEAD or, where later commits changed
the same lines, at the fix commit) and failed. "Fails to load" and "fails to compile" mean the test imports what the
fix added, so it cannot run without it. Paths are short: `server/`, `shared/`, `assistant/`, `web/` and `scripts/`
test files, Kotlin tests under `android/app/src/test`, Swift tests in `app/menubar/test/main.swift`.

| Id | Harm | Fix | Test (file: name) | With the fix reverted |
| --- | --- | --- | --- | --- |
| PERF-06 | data loss | 318fe3041 | `agent/claude/driver.test.ts`: keeps transcripts past the SDK 30-day cleanup | fails |
| HUB-02 | data loss | 837558a13 | `core/autoClose.test.ts`: keeps a text edit typed offline before the close | fails |
| DS-09 | data loss | a515d87dd | `host/restore.test.ts`: saves the queued messages of every chat for a crash | fails |
| TEST-02 | data loss | b680e8a4b | `node/json.test.ts`: fails a test run that skipped the preload and still has the real home | fails |
| DS-03 | data loss | e597c24c1 | `workspace/backups.test.ts`: keeps the newest copy of each kind however old | fails |
| DS-03 | data loss | 0b0af7b65 | `integrations/backupPull.test.ts`: posts once when the newest hub copy is 3 days old | fails to load |
| DS-03 | data loss | 29821f948 | `backupPull.test.ts`: remembers the warned day across a restart | fails |
| DS-03 | data loss | 3ea223000 | `backupPull.test.ts`: removes a partial download older than an hour; starts no second download | fails |
| DS-03 | data loss | 060874864 | `backupPull.test.ts`: posts once when no hub copy has arrived 3 days after the first check | fails |
| DS-03 | data loss | 265b45030 | `backupPull.test.ts`: pulls the files after one that fails and names the failure | fails |
| DS-01 | data loss | fa49e8ba4 | `node/json.test.ts`: copies an unparseable file aside; refuses an update when the file cannot be read | fails |
| DS-02 | data loss | 2d9ad0c73 | `http/macLabel.test.ts`: refuses to save over a settings file that does not parse | fails |
| AND-03 | data loss | b3bfec5fa | `OfflineTest`: unreadableStoredListsAreKeptAsideBeforeTheFirstWrite | fails |
| DS-08 | data loss | 7569add67 | `integrations/travel.test.ts`: moves the trip receipts to the travel trash | fails |
| DS-06 | data loss | 7539d2272 | `core/db.test.ts`: keeps the hub database in ASSISTANT_DIR | fails |
| SEC-02 | data loss | c02749a64 | `node/ntfy.test.ts`: posts only the title and click link to a public ntfy.sh topic | fails |
| SEC-02 | data loss | 5d85122e3 | `node/ntfy.test.ts`: warns about a short public ntfy.sh topic without a token | fails |
| DS-11 | data loss | edfb2ba00 | `deploy/backup.test.ts`: --local on a Mac without the hub writes dated state and transcripts | fails |
| DS-11 | data loss | 28bcae6f6 | `deploy/backup.test.ts`: a run drops .tmp files a failed run left over an hour ago | fails |
| DS-11 | data loss | 841847a76 | `backupPull.test.ts`: posts once when the newest state tarball is 3 days old | fails to load |
| DS-11 | data loss | 32e8c674a | `backupPull.test.ts`: starts the first check clock when the backups folder was never made | fails |
| DS-11 | data loss | f9c96450d | `backupPull.test.ts`: watches the hub Mac | fails to load |
| DS-11 | data loss | 6b96a3912 | `backupPull.test.ts`: takes a Mac without the hub launch agent for a laptop | fails to load |
| DS-11 | data loss | ec70c9642 | `backupPull.test.ts`: runs only the Mac backup watch when no hub is configured | fails |
| SEC-04 | data loss | 7b1517d0c | `node/access.test.ts`: allows only the named peers when set, read on each call | fails to load |
| DS-10 | data loss | 6ed01b1e7 | `deploy/backup.test.ts`: a failed transcripts tarball leaves no daily marker | fails |
| AND-12 | data loss | e664878ee | `OfflineTest`: diskKeepsTheLastCopyWhenAWriteStopsPartway | fails to compile |
| HUB-11 | data loss | d1b529322 | `integrations/assistant.test.ts`: retries a shipped note after a 503 | fails |
| TEST-12 | data loss | 9a9880da1 | `scripts/hooks.test.ts`: a private name in the subject, an added path or an added line fails | fails |
| TEST-12 | data loss | c720c4cb8 | `scripts/hooks.test.ts`: the limit counts characters, not bytes, outside a UTF-8 locale | fails |
| DEP-01 | crash | 4273e23da | `src/manifest.test.ts`: every package the hub imports is declared in its package.json | fails |
| TEST-10 | crash | 5d01f14d8 | `agent/codex/driver.test.ts`: says the process ended instead of reading a property of null | fails |
| TEST-11 | crash | 332d84f16 | `claude/mcp/mcpControl.test.ts`: sends the servers to the process open after the settings read | fails |
| import cycle | crash | 99d50630e | `agent/loadOrder.test.ts`: the Claude strategy loads first without codex/strategy loading resume.ts | fails (test added in this task; the four older cases passed) |
| PROV-01, PROV-02 | wrong result | 70e086448 | `claude/accounts.test.ts`: counts a refused request as hitting the limit; `stream/limitText.test.ts`: reads the date of a weekly or model limit | fails |
| SR-01 | wrong result | 0b82da298 | `host/restore.test.ts`: saves every open chat for a crash with its scheduled jobs | fails |
| AND-02 | wrong result | 98bc84bd9 | `OfflineTest`: refusedPromptIsDroppedAndLaterOnesStillGo | fails to compile |
| PROV-03 | wrong result | 7040cb8e3 | `codex/approvals.test.ts`: names the latest reset among the full windows | fails |
| SR-04 | wrong result | ff0cddea1 | `host/restoreChats.test.ts`: says a restored queued message was not sent when its prompt fails | fails |
| HUB-01 | wrong result | 445a628ce | `core/sync.test.ts`: caps a field time from a clock that runs ahead at the hub clock | fails |
| DESK-05, DESK-06 | wrong result | 6240d6e79 | `web/desktopBuild.test.ts`: the desktop build writes to its own folder | fails |
| SR-03 | wrong result | 9e530e26c | `host/client.test.ts`: asks a connected host again until the call succeeds | fails |
| DS-04 | wrong result | 0376c7dcc | `node/json.test.ts`: keeps every key when two loaded copies update one file | fails |
| SR-02 | wrong result | 658b18975 | `host/persist.test.ts`: keeps writing the crash save while a restart waits | fails |
| SR-10 | wrong result | c71e1fafe | `session/session.test.ts`: says so when the findings cannot be saved | fails |
| HUB-03 | wrong result | 132843cbe | `assistant.test.ts`: starts the mirror over when a different hub answers | fails |
| DESK-01 | wrong result | 88e4a9e5d | `integrations/selfUpdate.test.ts`: copies the new app beside the installed one before it replaces it | fails |
| DESK-03 | wrong result | cdfe99734 | `selfUpdate.test.ts`: stops a build that hangs and says so | fails |
| DESK-02 | wrong result | cdfe99734, bed14bf8a | `selfUpdate.test.ts` as DESK-03; `main.swift`: the build-running watchdog cases | fails; fails to compile |
| SEC-03 | wrong result | b4bbf8f16 | `workspace/files.test.ts`: refuses the login files of other tools; refuses a write through a link that leaves the project | fails |
| TEST-03 | wrong result | 6b00c05ed | `scripts/lintBaseline.test.ts`: reports counts above the baseline and entries that can shrink | fails to load |
| DESK-18 | wrong result | f39c23a97 | `http/routes.test.ts`: answers the health probe with 200; `main.swift` (new with `Health.swift`) | fails; fails to compile |
| DESK-14 | wrong result | e9328a5fb, e5c269c28 | `host/pidFile.test.ts`: writes the pid and removes it on a clean exit; `main.swift`: the leader-first and group stop cases | fails to load; fails to compile |
| DESK-17 | wrong result | 1b6f09a7d | `scripts/barJob.test.ts`: a job loaded from a moved or other clone is stale | fails |
| DESK-12 | wrong result | ceaf4c20f, 0d6e0299e | `web/e2e/offline.e2e.ts`: shows the no-server panel while the stream is down | not rerun (e2e); the notes record it failing first. The Start button's Tauri command has no test (Rust) |
| DESK-20 | wrong result | fee640b73 | `selfUpdate.test.ts`: restarts for the start script the menu bar app runs | fails |
| TEST-06 | wrong result | d2ec7fac5 | `session/hooks.test.ts`: the `afterEach` guard that fails a test where `loadMeta` ran | the fix is the test file; the notes record the guard failing 2 of 6 tests before the fake query |
| TEST-09 | wrong result | d2649615b | `web/viteClientPatch.test.ts`: rewrites the installed Vite client | fails to load |
| TEST-07 | wrong result | ddb5f518f | `changes/gitStatus.test.ts`: drops the last status and shows an error when the request throws | fails |
| HUB-07 | wrong result | 3d6319edf | `assistant.test.ts`: starts the mirror over when the same hub comes back with a lower version | fails |
| HUB-08 | wrong result | 3c627cddc | `assistant.test.ts`: follows the hubUrl setting per call | fails to load |
| HUB-10 | wrong result | 000c440f8 | `assistant.test.ts`: retries a pull, a get and a push after a 503 | fails |
| SR-05 | wrong result | 5513b5f05 | `session.test.ts`: Stop ends the process after 15 s when the interrupt request never answers | fails |
| SR-06 | wrong result | 14e57cab4 | `session.test.ts`: sends both prompts when the connector pickup never answers | fails |
| DESK-04 | wrong result | a321f1575 | `selfUpdate.test.ts`: sees a build a restarted server left running, and drops a dead one | fails |
| SR-07 | wrong result | 6cf7b642f | `host/takeover.test.ts`: two hosts on one stale socket: exactly one serves | fails to load |
| PROV-06 | wrong result | 6ed1362d2, 18dcd897c | `accounts.test.ts`: a limit one process clears is cleared for the other; keeps both marks when two real processes mark at once | fails |
| DS-12 | wrong result | 405bf65ee | `node/pidLock.test.ts`: an old lock is stale even when its pid now belongs to a live process | fails |
| DS-13 | wrong result | a0a792e3c, f3e5f6b39, 03be84040 | `pidLock.test.ts`: two takers do not both win; three takers: only one wins; a taker stalled inside the guard | fails (each) |
| DS-14 | wrong result | 202f535b6 | `pidLock.test.ts`: a holder that ran past the stale age does not delete the lock that replaced its own | fails |
| DS-07 | wrong result | 5c74770dc | `deploy/restore.test.ts`: a restored hub has a new id | fails |
| DESK-16 (first half) | wrong result | 48368f394 | `selfUpdate.test.ts`: names the missing signing certificate when env.sh stops the build | fails to load |
| AND-11 (notice slice) | wrong result | 2f709b3b1 | `PausedNoticeTest` (later alarm commits: `PausedAlarmTest`) | fails to compile |
| DESK-10 | wrong result | b3b87d620 | none | open: a Tauri plugin in `lib.rs`; no harness launches two app copies; the bug was shown by a throwaway Rust test (desktop.md) |
| TEST-01 (in part) | wrong result | see row 30 | none | open: the fix is test isolation itself, measured by plain `bun test` fail counts (tests.md) |
| TEST-04 | wrong result | 9fd2f1716, a8915a597 | none | open: lint cleanup with no behaviour change; its one real bug is TEST-07 above |

## Left for the owner

- Push every commit ahead of origin/main, the range `4d8409ca2^..HEAD`; run `git log --oneline origin/main..HEAD` for
  the list. The ones that need a restart, a hook rerun or a rebuild are named in the lines below.
- Rerun `bun run hooks` so `.git/hooks` gets the TEST-12 `commit-msg` (9a9880da1, with the c720c4cb8 character count) and `pre-commit` (the installed copies matched
  `scripts/` before it).
- Restart the server (`curl -XPOST http://127.0.0.1:7777/api/restart`) so it runs the server and shared fixes it has not
  loaded since task 26, among them the DS-11 backup watches (841847a76, 32e8c674a, f9c96450d, 6b96a3912, ec70c9642),
  the PROV-05 zone fix (f47d83d9a), the relay frame type (b6dcf7d8c) and the TEST-10 and TEST-11 driver fixes
  (5d01f14d8, 332d84f16).
- Rerun `scripts/start.sh` so the menu bar watchdog and the backup agent are reinstalled.
- Rebuild the desktop app (`cd app && bun run build`) for DESK-19 (ede6f4d0e) and DESK-11 (3f3b81017). Since
  48368f394 the build stops unless the `AgentView Local` certificate exists or `AGENTVIEW_ADHOC=1` is set.
- Rebuild and install the phone app (`android/build.sh <serial>`) for AND-11: 2f709b3b1, a920535c5, 4d8409ca2,
  c29159c0e and 7cc0a0ea8, which also carries 9012e85d1 (AND-06 catches) and 7205f8908 (AND-06 unused parameters).
- Product choices: AND-11 still posts the paused notice up to about 26 minutes late in the inexact alarm window; a
  foreground service or push would close it ([specs/android.md](specs/android.md)). DESK-16 notarisation stays open.
- Frozen findings that wait for the freeze to end, by spec: [specs/data-safety.md](specs/data-safety.md) DS-05;
  [specs/performance.md](specs/performance.md) PERF-01, PERF-02 and the highlighter part of PERF-03;
  [specs/hub-sync.md](specs/hub-sync.md) the client half of HUB-01 and HUB-05; [specs/android.md](specs/android.md)
  AND-01, AND-04, the frozen part of AND-06, AND-08, AND-09 and AND-10; [specs/tests.md](specs/tests.md) the leaking
  test files behind TEST-01 and the frozen TEST-04 entries.
