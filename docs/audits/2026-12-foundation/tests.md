# Tests and checks findings

Scope: timed `bun run check` step by step, `bun run e2e` (cold and warm build) and `android/check.sh` with a per-step
breakdown; reran the unit suites five times and the e2e suite three times for flakes; ran the unit suites without
`--parallel` and from a subfolder to test the rules in `AGENTS.md`; grouped `lint-baseline.json` by rule and area and
read a sample of the groups most likely to hide bugs. The detekt baseline was grouped in `android.md` (AND-06) and is
only referenced here. Left out: `bun run check:rust` (no Rust change in this run, and a desktop build is off limits,
see DESK-05). No check reached the live server or hub: the unit tests run with `test-setup.ts`, e2e on the stub
(:7788 and :5199); `~/.agentview` changed only in files the live server writes (`usage.db-wal`, `runs.json`,
`restore.json`, `attention.json`, `chat-accounts.json`, `subchats.json`).

Machine: Mac16,8, Apple M4 Pro (14 cores), 48 GB, macOS 27.0.1, Bun 1.4.5, Playwright WebKit, OpenJDK 17.

## Measurements

| What | Number | Command | Notes |
| --- | --- | --- | --- |
| `bun run check`, whole | 10.6 s | `time bun run check` | warm caches, green |
| Biome format | 0.1 s | `bunx biome format .` | 1367 files in 60 ms |
| Lint against the baseline | 0.4 s | `bun scripts/lint.ts` | 1503 findings, none new (1541 before the `noExplicitAny` review) |
| `tsc` server / shared / web / assistant | 1.7 / 0.6 / 3.7 / 0.8 s | `bunx --bun tsc --noEmit -p .` in each | web is the largest step |
| Hub tests | 1.3 s | `cd assistant && bun test` | 319 tests, 28 files |
| Server, shared and web tests | 1.9 s | `bun test --parallel ./server ./shared ./web` | 4488 tests, 341 files, 11.7 s of test time over 14 workers |
| Same, without `--parallel` | 195 fail of 880 in `server/` alone, 28.9 s | `cd server && bun test` | TEST-01 |
| `server/` with `--isolate` | 0 fail, 9.7 s | `cd server && bun test --isolate` | isolation alone fixes it |
| Slowest unit files | 1.35 s `http/runRoutes`, 1.09 s `tools/runCode`, 0.92 s `codex/rpc` | `bun test --parallel ... --reporter=junit` | slowest single test: 1.0 s, a script stopped at its timeout |
| `bun run e2e`, cold (Vite build) | 55.8 s | `cd web && time bun run e2e --reporter=line` | 140 passed, 80 skipped |
| `bun run e2e`, warm (build reused) | 45.2 s, 44.5 s | same, and `--reporter=json` | so the build is about 10 s |
| e2e test time per file | layout 231 s, design 33 s, board 19 s, panes 13 s, comments 4 s | `--reporter=json` | 7 workers (`workers: '50%'`); slowest test 8.1 s (`long chat and tree 1024x700`) |
| e2e skips | 80 | `grep skip web/e2e` | deliberate: `boardShots` without `BOARD_SHOTS`, and non-WebKit cases |
| `android/check.sh`, after a main change | 35.8 s | `time android/check.sh` | 959 tests, 0 fail |
| detekt alone | 5.6 s | `./gradlew -q :app:detekt --rerun` | |
| Android unit test time | 5.7 s | sum of `app/build/test-results` | screenshot tests 4.2 s of it; the rest of the 35.8 s is Gradle and Kotlin compile |
| `android/check.sh`, nothing changed | 0.4 s | same | Gradle up to date |
| Flakes, unit | 0 in 5 runs each | `bun test --parallel ./server ./shared ./web`, `cd assistant && bun test` | 4488 and 319 pass every run |
| Flakes, e2e | 0 in 3 runs | `bun run e2e` | Playwright reported `flaky: 0` |

Why the checks take what they take: `bun run check` is fast because tests run in parallel workers and only web `tsc`
passes 3 s. `bun run e2e` is bound by `layout.e2e.ts`, a screenshot and contrast pass over every screen (most tests
5 s each, about 75 % of e2e time). `android/check.sh` is bound by Gradle and the Kotlin compile, not by tests.

## Lint baseline groups

`lint-baseline.json`: 1840 findings in 928 entries (web 1442, server 297, assistant 39, shared 37, duplicate types 25).

| Rule | Count | Can it hide a bug? | Sample read |
| --- | --- | --- | --- |
| `style/noNonNullAssertion` | 404 (321 after the review: 129 in tests, 192 frozen) | rarely (a `!` on a value that can be missing throws) | all 83 non-test findings outside frozen paths read: 8 crashes (TEST-10, TEST-11); of the other 75, 47 typed and 28 marked `biome-ignore` with the reason the value exists (bfc486f0a) |
| `correctness/useExhaustiveDependencies` | 238 (75 after TEST-04, all frozen) | yes: a missing dependency is a stale value | all 163 outside frozen paths read: all deliberate, marked `biome-ignore` |
| `suspicious/noEmptyBlockStatements` | 231 (154 after TEST-04, all frozen) | yes: a swallowed error | all 77 outside frozen paths read: one bug (TEST-07), the rest commented or reporting |
| `complexity/noExcessiveCognitiveComplexity` | 168 | no | |
| `suspicious/noExplicitAny` | 102 (64 after the review: 30 in tests, 34 frozen) | rarely | all 38 non-test entries outside frozen paths read: none lets a missing or renamed field into a shown or saved value; 21 typed, 17 JSON-RPC, CDP, IB and hub reads marked `biome-ignore` |
| `suspicious/noImportCycles` | 77 (61 outside tests and frozen paths; 16 in frozen `web/src/hub`, `web/src/sessions`, `web/src/ui`, settings and `claude/sessions`) | yes: a module that reads a cyclic import at load throws `Cannot access before initialization` when the other side loads first | 99d50630e: all 61 read with a TypeScript scan of every top-level read of a cyclic import. Most cycles close only through a dynamic `import()` (`allChats` and `search`, `tools/chats` and `runCode` back to the registry, `lazy.tsx` and `pages.tsx`, `Diagram` and `DiagramEditor`), which runs after load. Six are static: the chat UI (13 files), the store and `newChat` (4), `FileSwitcher` and `composerLogic`, the hub head (3), `ui` overlays (3) and the provider registry (`registry`, `claude/strategy`, `claude/sessions/sessions`, `search`). Only the registry reads across its cycle at load: `claudeStrategy()` read `claudeResume` eagerly and loaded only because `codex/strategy` happens to import `resume.ts` first; without that import, `claude/strategy.ts` as the first import threw. Now read at call time; `server/src/agent/loadOrder.test.ts` loads each registry cycle member first in its own process, and (added in the goal trace, since those four cases passed with the fix reverted) loads `claude/strategy.ts` first with `codex/strategy` stubbed, which fails without the fix. The cycle stays (its `providerOf` import sits in frozen `claude/sessions`) |
| `suspicious/noConsole` | 72 | no | |
| `nursery/noFloatingPromises` | 24 (13 after the review, all frozen) | yes: an unhandled rejection | all 11 outside frozen paths read: each ends in a catch or calls a function that never rejects (`loadEarlier`, `languageFor`, `openConnectors`), marked `void` |
| `correctness/noUnusedImports` | 24 (19 after TEST-04, all frozen) | no, dead code | `biome lint --write` fixes them |
| `custom/duplicateType` | 23 (9 after the review below, each with a frozen side) | yes: two copies of a wire type drift | all 22 names read, below |
| `suspicious/noArrayIndexKey` | 60 (33 after the review, all frozen) | yes: row state moves to the wrong row when a list changes | all 27 outside frozen paths read: none moves state (lists are fixed, append-only or stateless rows; the review card's index is the server's hunk id), marked `biome-ignore` |
| small `suspicious/*` groups: `useIterableCallbackReturn`, `noGlobalIsFinite`, `noConfusingVoidType`, `noDuplicateProperties` | 46 (27 after the review, in tests, e2e or frozen paths) | rarely: a dead CSS value or a coerced number | c476bba32: all 19 non-test findings outside frozen paths read, no bug: 7 `forEach` callbacks that returned a value rewritten as loops; the 5 `isFinite` calls only ever see a number or `Infinity`, now `Number.isFinite`; `useCardKeys` takes `boolean \| undefined`; `command()` in `server/src/host/commands.ts` and 4 `vh` fallbacks before `dvh` marked `biome-ignore`; the dead `width: 100%` in `.mt-notes` removed |
| remaining correctness and suspicious groups: `noAssignInExpressions`, `complexity/noCommaOperator`, `noComponentHookFactories`, `useYield`, `noGlobalIsNan`, `noImplicitAnyLet`, `noUnusedVariables`, `noUnusedFunctionParameters` | 34 outside tests and frozen paths (0 after the review) | yes: a `=` meant as `===`, or a value a comma drops | 14a5edb7e: all 34 read, no bug: every assignment sits in an arrow body or a `??=`, every comma keeps the value it means (the diff and Read-output line counters advance on both branches); rewritten as plain statements, `csv.ts` uses `Number.isNaN`, `Chat.tsx` types `body` as `ReactNode`; the unused `bill` (dropped with WorkBox in dfedfc358), WorkPane `onBack` (the phone back button, gone in e2b9eaaaf), `openFile` in `App.tsx`, `running` in `ComposerStats.tsx` and `NativeButton` removed; `noPrompt` in `accounts.ts` (yields nothing on purpose) and `prefetch` in `lazy.tsx` (runs at module load) marked `biome-ignore`. `createStore.ts` and `useRowSlice.tsx` are in frozen `web/src/ui/` |
| `a11y/*` keyboard groups: `useKeyWithClickEvents`, `noStaticElementInteractions`, `useFocusableInteractive`, `useValidAriaRole`, `noNoninteractiveElementToInteractiveRole`, `useIframeTitle`, `noLabelWithoutControl`, `useAriaPropsSupportedByRole` | 63 in 35 entries outside tests and frozen paths (0 after the review) | yes: an action only a mouse can reach | 20c2825d7: all 63 read, one real gap: the other Macs in the Macs popover were `li` rows with only `onClick`, now `pressable` (Enter and Space pick one). The diagram source and the spoken-message mark got a role for their `aria-label`. The other 60 are marked `biome-ignore` with the reason: palette, composer and file switcher options driven by their field's arrows and Enter, delegated clicks from rendered links and buttons, backdrops Escape also closes, `stopPropagation` and selection-keeping `mousedown` wrappers, clicks that mirror a button beside them, the design pages' `Text` `role` style prop, labels around `TextField` or `input(f)`, static `role="table"` rows, and 3 iframes named by `aria-label` (`enforce.test.ts` bans `title=`) |
| `style/noProcessEnv` | 59 (54 outside tests and frozen paths; 5 in frozen `claude/sessions`, `session/build`, `assistant/src/slack` and `assistant/src/jobs`) | yes: a state path or port that follows a variable the test or sandbox did not set | e6bb23a39: all 54 read in 37 files. No state path is fixed at import before its variable is set: `test-setup.ts` is the preload and sets `HOME` and the state variables before any import, and `sandbox.sh` exports them before starting. One real gap: the preload never cleared what a shell started by the live server (an agent chat: `PORT=7777`, `AGENTVIEW_PORT`) or by the hub (a job: `ASSISTANT_DIR`) carries, so `bun run test` from such a shell with `ASSISTANT_DIR` set opened the live hub database since 7539d2272 moved it there, and `AGENTVIEW_NTFY`, `CODEX_HOME`, `AGENTVIEW_URL`, `ASSISTANT_PUBLIC`, `AGENTVIEW_ROOTS` and the chat's host socket also came through. The preload now points `ASSISTANT_DIR` at its temp folder and deletes the rest; `shared/testSetup.test.ts` runs a probe under the preload with those variables set and fails without it. fc39f56ab: the three `process.env.PORT ?? 7777` copies (`socket.ts`, `host/state.ts`, `index.ts`) read `PORT` from `server/src/config.ts`; the other 49 carry a `biome-ignore` with the reason (environment passed to child processes, values read per call, switches, standalone child processes, and the `BROWSER`/`AGENTVIEW_PORT` writes in `index.ts` and `host/main.ts`, which no test loads). Baseline 1304 to 1250 |
| last small groups: `complexity/useMathMinMax`, `style/useTemplate`, `complexity/noUselessFragments`, the last `style/noNonNullAssertion` | 8 outside tests and frozen paths | `useMathMinMax` yes: its fix turns a string comparison into `NaN` | a807f6cd3: all 8 read. The three in `shared/finance` (`tradeGap`, the dividend `lastDate`, the chart start in `market.ts`) compare ISO day strings, so `Math.min`/`Math.max` would return `NaN`; they are already right and carry a `biome-ignore` saying so. `selIndex` in `paletteLogic.ts` is numeric and now uses `Math.max`; the two string joins and the `McpDetailSections` fragment were rewritten; `test-setup.ts` dropped its `HOME!` while still following a test that moves `HOME`. Baseline 1250 to 1242 |

`custom/duplicateType` review: 23 findings in 22 names before, 9 in 9 after; no pair differed in a way that gives a wrong
result. Five wire types now have one copy in `shared/protocol.ts` (2abc332ab): `AppState`, `DevServer` and `SearchHit`
were identical; `Mac` and `MemoryFile` differed only in an optional `self` and `editable` on the web side, which the
server always sends (the two Macs the web app builds itself now say `self: false`). Eight names only shared a word
and were renamed on the side outside frozen paths (48a32c466): `MarkdownBlock`, `TreeEntry` (and the palette's `Entry`
alias dropped for `PaletteEntry`), `PermissionDecision`, `LearnedDecision`, `HubCtx`, `RunCommand`, `PersistedChat`,
`RouteReply`, `LearnChat`. Left, each with a frozen side: `Change`, `PulledChange`, `Paused`, `Parsed` and `Profile`
(identical, web copy in `web/src/hub`), `ImportResult` and `PayslipImport` (identical, web copy in `web/src/finance`),
`Unanswered` (identical, both sides frozen), `Turn` (different concepts: the Codex app-server turn and the web
transcript turn that frozen `web/src/sessions/brief` imports).

## Findings

### TEST-01: plain `bun test` fails 195 server tests; only `--parallel` passes

- Status: `fixed in part`: `server` and `web` have a `test` script of `bun test --parallel` and `AGENTS.md` says
  `bun run test` (`cd server && bun run test`: 902 pass, 0 fail, 1.6 s); the leak hunt stays open in the spec.
- Harm: `wrong result`: `AGENTS.md` told agents to run `bun test` from the root or `server/`, and that run reports
  195 failures that are not real, so a real failure is hidden in the noise or a green fix is taken as broken.
- Frozen: no.
- Where: `package.json:17` (only the `test` script passes `--parallel`), `AGENTS.md:23`.
- Reproduce: `cd server && bun test` gives `685 pass, 195 fail` in 28.9 s (`market store`, `jobChat`, `buildChat`,
  `reviewJob` and others fail with state left by earlier files, and `host phone alarm` times out after 5 s);
  `bun test --isolate` in the same folder gives 0 fail in 9.7 s. The root without `--parallel` fails the same way.
  `isolate = true` in `bunfig.toml` is not honoured by Bun 1.4.5 (tried, 195 fail).
- Fix: give `server`, `web` and `shared` a `test` script of `bun test --parallel` and have `AGENTS.md` say
  `bun run test`; then find the files that leak module state so a plain run also passes.
- Leak hunt, first slice (2026-12-06): Bun 1.4.5 keeps a `vi.mock` for every later file, and neither
  `mock.restore()` nor `vi.restoreAllMocks()` undoes it. The biggest leaks were the `node:fs/promises` mocks in
  `restoreChats`, `notify` and `attention` tests (later files read `{ chats }` for every file), then the partial
  module mocks such as `lifecycle.test.ts` mocking `./chats.js` with only `closeChat`. All 22 server files that call
  `vi.mock` now copy the real module before mocking it and mock it back to that copy in `afterAll`.
  `financeRoutes.test.ts` now sets `HOME` before that copy loads the finance modules, and `routes.test.ts` mocks
  `savedChat.js` before the other copies load, since the Claude strategy copies `savedEvents` when it loads.
  Plain `cd server && bun test`: 715 pass, 205 fail, 1 error in 30.7 s before; 839 pass, 83 fail, 0 errors in
  16.9 s after. `cd server && bun run test`: 922 pass in 2.49 s before, 2.54 s after.
- Leak hunt, second slice (2026-12-06): finance, personal, market and world read `os.homedir()` once at load, so a
  file that stubs `HOME` later wrote to an earlier file's folder. They now share `financeDir()` from `finance.ts`,
  read per call, and `jsonFile` in `shared/node/json.ts` takes a path function. Plain `cd server && bun test`:
  839 pass, 83 fail in 17.1 s before; 885 pass, 37 fail in 17.1 s after. No finance, market, world or personal test
  fails any more.
- Leak hunt, third slice (2026-12-07), one commit per cause:
  - Read at import: `integrations/travel.ts` (4368942d8) and the workspace roots and ask folders in
    `workspace/files.ts` (679ba515b, now `workspaceDirs()` and `askFolder()`) are read per call; the worktrees test
    sets `AGENTVIEW_ROOTS` with `stubEnv` instead of leaving it set. `strategy.test.ts` set `CLAUDE_CONFIG_DIR` for
    every later file and wrote to a folder `history.ts` never reads once loaded; it now writes into `CLAUDE_DIR`
    (4c740115a), which also fixes the three `claude/driver` failures.
  - Shared state left set: `restoreChats` left live chats (16aa3e738), `persist` left `hub.restarting` truthy
    (a033e735d), `connection` left an API client whose socket never closes (2ceca7c61), `lifecycle` left
    `notify.post` spied (9a05a4eb1), and `codex/options` read the hub mirror `tools/wiki` had filled; it now starts
    from version 0, which empties the mirror (2f0962bf6).
  - Mock not restored: a module first imported by a later file can still get an earlier file's `vi.mock` factory
    after the `afterAll` mock back. The `data` tool test's hub mock and the two travel tests' receipts mocks now hand
    every call to the real module once their file ends (2f99a0278, b1ad31a25). The Claude strategy copied
    `savedEvents` and `firstCommit` into its transcript store, so a mock set after it loaded never reached it; it now
    calls them through (a9196ff85).
- Plain `cd server && bun test`: 885 pass, 37 fail in 17.1 s before; 909 pass, 13 fail in 11.2 s after.
  `cd server && bun run test`: 922 pass in 2.54 s before and after.
- Left (13 fail, open): only frozen victims. `agent/claude/sessions` (pins 5, bin 2, resolved 1, history 1) and
  `session/build` (subChats 3, spawned 1) read `os.homedir()` or `CLAUDE_DIR` when their module first loads, and both
  the modules and their tests are under frozen paths.
- Leak hunt, web and shared (2026-12-07), one commit per cause:
  - `shared`: `node/access.test.ts` mocked `./exec.js` with a promise that never settles and never put it back, so
    the `exec` tests that ran after it waited out their 5 s timeouts. It now restores the real module in `afterAll`
    (873b06a68). Plain `cd shared && bun test`: 4 fail in 15.4 s before; 1103 pass, 0 fail in 0.7 s after.
  - `web`, module mocks: the 11 non-frozen test files that call `vi.mock` (`react`, `app/store`, `chat/chatActions`,
    `hub/data`, `ui/util` and others, mostly partial) now copy the real module first and mock it back in `afterAll`
    (b168f5bbf). This fixed `sessionCache` 17, `Palette` 6, `newChat` 4, `workFold` 3 and `pages.smoke`, and the
    `Export named 'forgetMemory' not found` errors.
  - `web`, globals: 12 test files stubbed `document`, `window` or `localStorage` and left them set; a later file
    that loaded CodeMirror then threw at import (`doc.documentElement.style`). They now call `unstubAllGlobals` in
    `afterAll` (45ddcc4cb).
  - Plain `cd web && bun test`: 2337 pass, 150 fail, 11 errors, 2487 of 2523 run before; 2456 pass, 64 fail,
    1 error, 2520 run after. `bun run test`: 2523 pass, 0 fail before and after.
  - Left (64 fail, open): all from frozen `web/src/hub` and `web/src/sessions` test files. 57 fail in hub and sessions
    files themselves; the other 7 (`design/guides` 3, `chat/cards/MemoryPick` 3, `chat/transcript/Transcript` 1)
    fail because frozen `hub/NeedsYou.test.tsx` mocks `ui/ListRow` and never restores it (each passes alone). The one
    error is frozen `hub/meetings/MeetingPage.test.tsx` loading a partial `ActionRow` mock (`confirmAll` missing),
    which also stops its last 3 tests. The fix is the same copy-then-restore in those files once they thaw.
- Plain runs per root at 60a31c170 (2026-12-07), one run each: `server` 918 pass, 13 fail in 11 s (the frozen
  victims above); `web` 2460 pass, 64 fail, 1 error in 1.5 s (the same 64 and the `MeetingPage` error); `shared`
  1103 pass, 0 fail in 0.4 s; `assistant` 330 pass, 0 fail in 1.6 s. `assistant` was never measured before: its
  `test` script is plain `bun test` with no `--parallel`, and it does not leak. `AGENTS.md` and the tests section of
  `docs/architecture.md` now give these numbers instead of the old 195.

### TEST-02: tests run from any other folder use the real home folder

- Status: `confirmed`, fixed b680e8a4b; measured with a one-line probe test (deleted after).
- Harm: `data loss`: the rule "elsewhere tests delete live state in `~/.agentview`" lives only in `AGENTS.md`; nothing
  stops it.
- Frozen: no.
- Where: `test-setup.ts:1` is preloaded only through the `bunfig.toml` of the folder `bun test` starts in (root,
  `server`, `web`, `shared`).
- Reproduce: a probe test in `server/src` printing `HOME`, `AGENTVIEW_SETTINGS` and `ASSISTANT_HUB` prints the real home,
  `unset`, `unset` when run with `cd server/src && bun test zzprobe`, and the temp home, temp settings and
  `http://127.0.0.1:1` when run from `server/`.
- Fix: refuse to run without the preload: the state path helpers in `shared/node` throw when `NODE_ENV` is `test` and
  `HOME` is not under the temp dir, so a wrong folder fails at once instead of writing live state.
- Fixed: `b680e8a4b`, test first in `shared/node/json.test.ts`. The guard sits in `shared/node/json.ts`, not `test-setup.ts`.

### TEST-03: the lint baseline never has to shrink, so freed slack lets new findings in

- Status: `confirmed`, fixed 6b00c05ed; code read.
- Harm: `wrong result`: when a file's count of a rule falls, the old count stays in the baseline and a later new
  finding of that rule in that file passes the check.
- Frozen: no.
- Where: `scripts/lint.ts:65` prints `N entries can shrink` and still exits 0.
- Reproduce: `bun scripts/lint.ts` today prints `1 entries can shrink`.
- Fix: fail with the list of shrinkable entries (the pre-push hook then asks for `--update`), or rewrite the baseline
  down automatically when the check runs.
- Fixed: `6b00c05ed`, test first in `scripts/lintBaseline.test.ts`.

### TEST-04: `useExhaustiveDependencies` and `noEmptyBlockStatements` baseline entries may hide real bugs

- Status: `fixed`: every `noEmptyBlockStatements`, `noUnusedImports` and `useExhaustiveDependencies` entry outside the
  frozen paths is gone.
  The 5 unused imports were removed (9fd2f1716). Each of the 77 empty blocks was read: 1 hid a wrong result and is
  fixed with a test (TEST-07, ddb5f518f); 2 now report the error (`ops/Findings.tsx` dismiss and the first terminal
  in `workspace/terminal/Terminal.tsx` show a notice, `http/openRoutes.ts` logs a failed job worktree cleanup); the
  rest are stub and story callbacks, now one commented `noop` per file, or best effort calls that got a one-line
  comment saying why ignoring is right. Baseline before and after: `noEmptyBlockStatements` 231 entries in 86 keys
  (77 in 41 keys outside frozen paths) to 154 in 45 keys, `noUnusedImports` 24 in 17 keys to 19 in 13, all findings
  1838 in 926 keys to 1756 in 881. What is left is under frozen paths. `useExhaustiveDependencies`, first slice: the
  67 entries in the eight files with the most (`FindBar.tsx`, `useWorkbenchCommands.ts`, `Committed.tsx`,
  `Transcript.tsx`, `Announcer.tsx`, `McpStatus.tsx`, `Terminal.tsx`, `useComposerEvents.ts`) were read. None shows a
  stale value: each is a deliberate trigger list (run on a query, a click counter or new events only), a mount-once
  window listener that uses refs and setters, or a handler that only calls setters. Each of the 20 hooks got a
  one-line `biome-ignore` reason. Baseline: `useExhaustiveDependencies` 238 entries in 88 keys to 171 in 80, all
  findings 1756 in 881 keys to 1689 in 873. Second slice: the other 96 entries in 42 keys outside frozen paths were
  read (75 hooks). None shows a stale value either: the extra dependencies are triggers (a new API base, another
  repo or server, new text to measure), the missing ones are read from the render that runs the effect, or are refs,
  setters or helpers that only use those, and the two views that fetch once on mount (`PullDetail`, the file tree)
  are keyed by pull request number and cwd. Each hook got a one-line `biome-ignore` reason. Baseline:
  `useExhaustiveDependencies` 171 entries in 80 keys to 75 in 38, all findings 1689 in 873 keys to 1593 in 831.
  What is left is under frozen paths.
- Harm: `wrong result` if any is a stale closure or a swallowed error.
- Frozen: partly (entries under `web/src/hub`, `web/src/ui`, `web/src/sessions`, `web/src/finance`, `web/src/travel`).
- Where: `lint-baseline.json`, the `useExhaustiveDependencies` keys outside the frozen paths.
- Reproduce: `bunx biome lint --only=correctness/useExhaustiveDependencies <file>`.
- Fix: review the rest the same way and mark deliberate trigger lists with a `biome-ignore` reason, so the baseline
  holds only what nobody has looked at.

### TEST-05: the session tests print 39 `loadUsage failed` errors per run

- Status: `fixed a3142f93f`: `claudeSession` (`server/src/agent/claude/testSession.ts`) gives its driver a `loadUsage` that does
  nothing, so the fake queries are never asked for plan usage; `queryInfo.test.ts` still covers `loadUsage`. Lines per
  `bun run check`: 44 before (39 from `session.test.ts`, 5 from `hooks.test.ts`, which reached the real CLI binary),
  0 after.
- Harm: `cosmetic`: real errors in the test output are harder to spot.
- Frozen: no.
- Where: `server/src/session/session.test.ts` (its stub query has no
  `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`), logged at `server/src/agent/claude/stream/queryInfo.ts:54`.
- Reproduce: `bun test --parallel server/src/session/session.test.ts 2>&1 | grep -c 'loadUsage failed'` gives 39.
- Fix: give the stub query a `usage_...` method that resolves, as `queryInfo.test.ts:7` does.

### TEST-06: the hooks tests start the real Claude CLI

- Status: `fixed d2ec7fac5`: `loaded()` in `server/src/session/hooks.test.ts` gives the driver a fake query, so `start()` returns
  early, and its `send` spy no longer calls through. An `afterEach` guard fails the test if `loadMeta` ran, which only
  happens after a real `query()`; before the fix it failed 2 of the 6 tests.
- Harm: `wrong result`: each run spawned the CLI binary from `node_modules` (it failed to launch here); with an API
  key in the environment it could make a paid call from a unit test.
- Frozen: no.
- Where: `server/src/session/hooks.test.ts`, `vi.spyOn(s.driver, 'send')` on a session with no query.
- Reproduce: `cd server && bun test src/session/hooks.test.ts 2>&1 | grep -c 'failed to launch'` gave 2, now 0.
- Fix: done as above.

### TEST-07: the Changes view keeps the last chat's git status when the status request throws

- Status: `fixed ddb5f518f`: `refresh()` in `web/src/workspace/changes/gitStatus.tsx` now clears the status and shows the error
  when the request throws, as it already did for a non-2xx answer. Found while reading the `noEmptyBlockStatements`
  baseline (TEST-04).
- Harm: `wrong result`: switching chats while the server is unreachable (or a fetch that fails) left the previous
  chat's changed files and badge count on screen with no error.
- Frozen: no.
- Where: the empty `catch {}` at the end of `refresh()`.
- Reproduce: `cd web && bun test src/workspace/changes/gitStatus.test.ts` failed before the fix (status still held
  one file).
- Fix: done as above.

### TEST-08: a layout test saves a screenshot into the repo on every e2e run

- Status: `fixed` f65d41da4: the Mac name test in `web/e2e/layout.e2e.ts` no longer calls `screenshot()`; its
  `toContainText('Studio')` assertion already proves the label. `web/.gitignore` now ignores `e2e/shots/`, so ad hoc
  shots stay out of commits. The untracked files already in `web/e2e/shots/` are left for the owner to delete.
- Harm: `cosmetic`: each `bun run e2e` left an untracked `e2e/shots/settings-mac-name.png`, which a `git add -A` in a
  build run would commit; the file header says "No screenshots".
- Frozen: no.
- Where: the `.st-group` screenshot added in 2f376b53e.
- Reproduce: `bun run e2e`, then `git status --short web/e2e` listed `web/e2e/shots/`; now it lists nothing.
- Fix: done as above.

### TEST-09: nothing fails when a Vite bump breaks the dev reload patch

- Status: `fixed` d2649615b: the rewrite moved from `reloadOnlyOnChange` in `web/vite.config.ts` to
  `patchViteClient` in `web/viteClientPatch.ts`, and `web/viteClientPatch.test.ts` runs it on the installed
  `vite/dist/client/client.mjs` (asserts the output differs and carries `reloadWhenChanged`), on the Vite 6 shape,
  and on a renamed shape (returns undefined).
- Harm: `wrong result`: Vite 7 changed the client's indentation and the patch stopped matching without a failure,
  so the dev page reloaded on every reconnect (found in DEP-06, task 122).
- Frozen: no.
- Where: `web/vite.config.ts` `reloadOnlyOnChange`.
- Reproduce: the test run against the old space-indented rewrite fails 2 of 3 cases on the installed Vite 7.3.8
  client; with `patchViteClient` all 3 pass, and a dev server on port 5199 serves `/@vite/client` with
  `reloadWhenChanged`.
- Fix: done as above.

### TEST-10: a Codex chat whose process ends mid-request shows "null is not an object"

- Status: `fixed` 5d01f14d8: a private `live()` in `server/src/agent/codex/driver.ts` waits for the process and throws
  "The codex process ended" when `detach()` has cleared it; `compact`, `clear`, `mcpStatus`, `reconnectMcp`,
  `toggleMcp`, `addMcp`, `loginMcp` and `deliver` all go through it. Found in the `noNonNullAssertion` review.
- Harm: `crash`: the app-server exiting between `start()` and the request made each of those calls read `request` of
  `null`; the user saw "null is not an object (evaluating 'this.rpc.request')" as the compact or clear error, and the
  MCP panel calls rejected with it.
- Frozen: no.
- Where: `this.rpc!.request` after `await this.ready` at `driver.ts:466`, `:480`, `:600`, `:626`, `:632`, `:639`, `:649`.
- Reproduce: the two "process ending while a request waits for it" cases in `driver.test.ts` failed before the fix
  (compact reported the null read).
- Fix: done as above. `addMcp` now also returns a process start failure as `{ error }` instead of throwing.
- Fixed: 5d01f14d8 (`driver.test.ts` "process ending while a request waits for it").

### TEST-11: adding an MCP server to a Claude chat whose process just exited throws a null read

- Status: `fixed` 332d84f16: `McpControl.add` in `server/src/agent/claude/mcp/mcpControl.ts` sends the servers through
  `open()` after the settings read, which starts the process again, instead of `current()!`. Found in the same review.
- Harm: `crash`: the CLI process exiting during the `inSettings` file read left `current()` null, so Add to chat failed
  with "null is not an object" and the server was not added.
- Frozen: no.
- Where: `this.current()!.setMcpServers` at `mcpControl.ts:53`.
- Reproduce: `mcpControl.test.ts` (new) failed before the fix.
- Fix: done as above.
- Fixed: 332d84f16 (`mcpControl.test.ts`).

### TEST-12: the commit hooks let private names in messages and paths through

- Status: `fixed` 9a9880da1; the character count in c720c4cb8.
- Harm: `data loss` for a public repo: `scripts/commit-msg` never read `~/.agentview/denylist.txt`, so a private name in
  a subject passed; `scripts/pre-commit` grepped only `^+[^+]` diff lines, so a name in an added path or on an added
  line starting with `+` passed; `commit-msg` refused the em dash but not the en dash or a ` -- ` clause separator.
- Frozen: no.
- Where: `scripts/commit-msg`, `scripts/pre-commit`.
- Reproduce: `scripts/hooks.test.ts` runs both hooks in a temp git repo with a temp `HOME` holding a denylist and stub
  `bun` and `bunx`; four of its seven cases failed before the fix.
- Fix: `commit-msg` checks the subject against the denylist and refuses en dashes and ` -- `; `pre-commit` checks the
  added paths (`--name-only --diff-filter=ACR`) and every added line, skipping the diff headers by position. The
  installed copies in `.git/hooks` change only after `bun run hooks`.

## Rules with no test

| Rule (source) | Test or guard | Gap |
| --- | --- | --- |
| Run `bun test` only from the listed folders (`AGENTS.md`) | `shared/node/json.ts` refuses live state when `NODE_ENV` is `test` and `HOME` is not a temp folder, `shared/node/json.test.ts` | covered (TEST-02, fixed b680e8a4b): a test started from any other folder fails at once instead of writing `~/.agentview` |
| `bun run test` passes in those folders (`AGENTS.md`) | the `test` scripts pass `--parallel` | gap only for plain `bun test`: 13 server and 64 web failures from the frozen leaking test files (TEST-01) |
| Lint baseline only shrinks (`AGENTS.md`) | `scripts/lint.ts` fails on rises and on entries that can shrink, `scripts/lintBaseline.test.ts` | covered (TEST-03, fixed 6b00c05ed) |
| Commit subject 50 characters, no body, no trailers, no em or en dash, no ` -- ` (`AGENTS.md`, global rules) | `scripts/commit-msg`, `scripts/hooks.test.ts` | covered (TEST-12): dashes, 50 and 51 characters, a body line, a trailing period, and characters not bytes under `LC_ALL=C` |
| No private names in commits (`AGENTS.md`) | `scripts/pre-commit` and `scripts/commit-msg`, `scripts/hooks.test.ts` | covered: subject, added paths and added lines (TEST-12) |
| A folder over 25 source files fails (`AGENTS.md`) | `shared/folderSize.test.ts` | covered |
| A new hub column is in `tables.json` and `SYNCED_FIELDS` (`AGENTS.md`) | `web/src/sharedCases.test.ts:2245`, `SharedCasesTest.kt:3419` | covered |
| e2e never uses :7777 (`AGENTS.md`) | `web/playwright.config.ts:9`, `web/e2e/liveGuard.test.ts` | covered |
| Unit tests never reach the live hub (`AGENTS.md`) | `test-setup.ts` sets `ASSISTANT_HUB` to port 1 | covered when preloaded (TEST-02) |
| No frozen path changes in this run (spec) | `scripts/audit/frozen.sh`, run by hand | by design not in hooks |

## Checked and found sound

- No flaky test in 5 unit runs per suite and 3 e2e runs.
- e2e skips are deliberate (`BOARD_SHOTS` unset, non-WebKit cases), not hidden failures.
- The e2e build is reused while its inputs are unchanged (`web/playwright.config.ts:23`), worth about 10 s per run.
- `noFloatingPromises` is off only in tests and e2e (`biome.json:140`); the 11 production entries outside frozen paths were all handled and now say `void`.
- `noArrayIndexKey`: the lists that change under an index key (composer chips on removal, CSV rows on sort, markup undo) render rows with no state of their own, so no row state can land on the wrong item.
- `noExplicitAny`: every non-test `any` outside frozen paths that holds wire, file or child process data either checks each field it keeps (`num()`, `typeof`, `?? 0`) or now has a type: the Claude MCP config reads, the Agent tool result, the Codex rollout payload, saved chats, Chrome input and socket messages, and the web MCP calls.
