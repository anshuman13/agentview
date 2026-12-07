# Dependencies and build findings

Scope: ran `bun outdated` in every workspace (`server`, `web`, `app`, `assistant`; `shared` has no `package.json`),
listed nested copies in `node_modules` and checked which of them reach the web bundle, timed `bun install` warm and
with an empty cache in a temp copy of the manifests, timed the web build into a temp folder (never `web/dist`, which
the live server serves), and looked for dead dependencies, dead files and dead exports with three small scripts (kept
outside the repo; the method is described per finding so it can be rerun). Every declared package was matched
against the import specifiers in all source, test and config files; every source file against the relative imports,
`index.html` entries, `package.json` scripts and path strings that start it; every top-level export against the word
appearing anywhere else in the repo (TypeScript, Kotlin, Swift, docs). Left out: Gradle dependencies on Android (their
age is in the version catalog and detekt covers the code) and Cargo crates (`bun run check:rust` was not needed and a
desktop build is off limits, DESK-05). Nothing touched `~/.agentview` or the hub; the web build went to
`/tmp/depaudit.*/webbuild`.

Machine: Mac16,8, Apple M4 Pro (14 cores), 48 GB, macOS 27.0.1, Bun 1.4.5.

## Measurements

| What | Number | Command | Notes |
| --- | --- | --- | --- |
| `bun install`, warm cache | 0.32 s, 397 packages | `bun install --frozen-lockfile` in a temp dir holding only the five `package.json` files, `bun.lock` and `bunfig.toml` | one run |
| `bun install`, empty cache | 28.1 s (user 4.8 s, sys 6.6 s) | same with `BUN_INSTALL_CACHE_DIR` set to a fresh temp dir | network bound; one run |
| `node_modules` size | 889 MB, 262 top-level entries | `du -sh node_modules` | Claude Code native binary 336 MB, mermaid 131 MB, biome 81 MB, pdfjs-dist 38 MB |
| Web build | 8.6 s wall, 13.5 s user, 281 assets, 9.3 MB | `bunx --bun vite build --outDir <tmp> --emptyOutDir` in `web/` | matches the 8.1 s in `performance.md`; bundle per route is there |
| Outdated, patch or minor in range | 21 packages; after the in-range updates (dc100ed2d in the workspaces, then the root's `concurrently` 9.2.5) `bun outdated` leaves 4, none in range: `@vscode/codicons` (latest is a prerelease), `typescript` 7 in `web/`, the agent SDK pinned at 0.3.325 in `server/` and `assistant/`, and `concurrently` 10 at the root | `bun outdated` per workspace | none with a known security note in the output; DEP-06 |
| Outdated, out of range | 8 packages | same | DEP-06 |
| Nested duplicate packages | 12 nested copies, 1 reaches the bundle | `find node_modules -type d -name node_modules -mindepth 2` | DEP-04; the rest are CLI or server-only (yargs under qrcode, content-type under express from the MCP SDK, d3-path/d3-shape under d3-sankey, layout-base under cose-base) |
| Dead source files | 0 | relative import scan, then a grep for each candidate's path | the 4 candidates are started by path, see below |
| Dead exports | 6 outside frozen paths, 2 inside, 17 public prop types in `web/src/ui/index.ts` | export scan, then a repo-wide grep per name | DEP-03 |

### Outdated packages

| Workspace | Package | Current | Latest | Gap |
| --- | --- | --- | --- | --- |
| server | `@anthropic-ai/claude-agent-sdk` | 0.3.325 (pinned exact) | 0.3.337 | 12 releases, DEP-05 |
| server, assistant | `typescript` | 5.9.3 | 7.0.2 | major |
| server, assistant | `@types/node` | 22.20.5 | 26.6.11 | major; the runtime is Bun |
| server, assistant | `@types/bun` | 1.4.4 | 1.4.5 | the installed Bun is 1.4.5 |
| server | `zod` | 4.6.5 | 4.6.7 | patch |
| web | `vite` | 6.4.4 | 8.4.1 | two majors |
| web | `@vitejs/plugin-react` | 4.7.0 | 6.3.1 | two majors |
| web | `@xterm/xterm`, `@xterm/addon-fit` | 5.5.0, 0.10.0 | 6.0.0, 0.11.0 | major |
| web | `@vscode/codicons` | 0.0.36 | 0.0.46 prerelease | prerelease only |
| web | react, react-dom, marked, mermaid, codemirror packages, fonts, Playwright, `@types/react` | patch or minor behind | in range | a plain `bun update` |
| app | `@tauri-apps/cli` | 2.12.3 | 2.13.0 | minor |

### Dead file candidates, and why each is live

| File | Started by |
| --- | --- |
| `server/src/relay.ts` | `app/menubar/AgentViewBar.swift:161` runs `bun server/src/relay.ts` |
| `server/src/agent/tools/stdio.ts` | `server/src/agent/codex/options.ts:7` passes its path to Codex as an MCP server |
| `server/src/agent/tools/codeRunner.ts` | `server/src/agent/tools/runCode.ts:7` runs it by path |
| `web/src/diagramPage.ts` | `web/diagram.html:10` |

## Findings

### DEP-01: the hub imports the agent SDK and zod without declaring them

- Status: `confirmed`, fixed 4273e23da; by reading `assistant/package.json` (dev dependencies only) and a grep: 19 files under
  `assistant/src` import `@anthropic-ai/claude-agent-sdk` and 18 import `zod`.
- Harm: `crash`, latent. Both resolve only because the `server` workspace declares them and Bun hoists them to the
  root `node_modules`. An install of the hub on its own fails at the first import, and a version change made for the
  server silently changes the hub's SDK too, with no line in the hub's manifest to review.
- Frozen: no (`assistant/package.json`), though some importers are under frozen paths (`assistant/src/slack`,
  `assistant/src/jobs`, `assistant/src/calendar/gmail.ts`); the fix does not touch them.
- Where: `assistant/package.json:10`, importers such as `assistant/src/core/claude.ts`
- Reproduce: `grep -rhoE "from '(@anthropic-ai/claude-agent-sdk|zod)'" assistant/src | sort | uniq -c` gives 19 and
  18; neither name is in `assistant/package.json`.
- Fix: add `"@anthropic-ai/claude-agent-sdk": "0.3.325"` and `"zod": "^4.0.0"` to `assistant/package.json`
  dependencies, the same specifiers as `server`, so `bun.lock` keeps one copy.
- Fixed: `4273e23da`, test first in `assistant/src/manifest.test.ts`.

### DEP-02: web declares the unused `codemirror` package and imports four packages it does not declare

- Status: `confirmed`, fixed 5b9fa6cce; by grep: no file imports `codemirror` itself (`grep -rn "codemirror['\"]" web/src` with
  `@codemirror` filtered out is empty), while `@codemirror/state` (4 files), `@codemirror/view` (4),
  `@codemirror/language` (2) and `@lezer/common` (1) are imported but not in `web/package.json`.
- Harm: `cosmetic`. They resolve through the `codemirror` meta package's dependencies (`bun.lock:587`); removing the
  unused line would break the editor build. The meta package also installs `@codemirror/autocomplete`, `lint` and
  `search`, which nothing imports.
- Frozen: no (`web/package.json`); the importers include `web/src/ui/code/codeHighlight.tsx` (frozen) and
  `web/src/workspace/Editor.tsx`, neither needs a change.
- Where: `web/package.json:35`
- Reproduce: `grep -rhoE "from ['\"](@codemirror|@lezer)/[a-z-]+" web/src | sort | uniq -c`, compared with
  `web/package.json`.
- Fix: replace `codemirror` with `@codemirror/state`, `@codemirror/view`, `@codemirror/language` and `@lezer/common`
  at the versions already in `bun.lock`.
- Fixed 5b9fa6cce: `web/package.json` declares `@codemirror/language` ^6.13.1, `@codemirror/state` ^6.7.6, `@codemirror/view`
  ^6.43.14 and `@lezer/common` ^1.5.3 instead of `codemirror`; the reproduce grep finds every imported package
  declared. `bun install` removed `@codemirror/search` only: `autocomplete` and `lint` stay as dependencies of the
  `lang-*` packages. `web/dist` is 9,085,750 bytes before and after, `codeHighlight` (the CodeMirror chunk) 282,736
  and `Editor` 35,955 bytes in both, so the bundle is unchanged.

### DEP-03: dead exports left behind by earlier removals

- Status: `confirmed`, fixed 501e42b4e; by an export scan and a repo-wide grep per name (TypeScript, Kotlin, Swift, docs, worktrees
  excluded): each name appears only at its own definition.
- Harm: `cosmetic`.
- Frozen: partly. Outside frozen paths: `AddFolderPick` (`web/src/chat/composer/AddFolder.tsx:9`, a 23 line component
  unused since the phone layout left the web app in e2b9eaaaf), `openFailures` (`web/src/chat/transcript/turns.ts:11`),
  `STATUS_GROUPS` (`web/src/ops/mcpHelpers.ts:244`), `TurnSteerParams` and `TurnSteerResponse`
  (`server/src/agent/codex/protocol.ts:122`, typed replies for a Codex call nothing makes), `AppCounts`
  (`shared/workspace/counts.ts:46`; the Kotlin class of the same name is separate). Frozen: `importFinance` and
  `addFinanceRows` (`web/src/finance/financeApi.ts:10`, `:12`). The 17 `*Props` types in `web/src/ui/index.ts` are the
  kit's public types and stay.
- Where: the lines above.
- Reproduce: for each name, `grep -rnw <name> server web/src shared assistant/src scripts app android/app/src` lists
  only the definition.
- Fix: delete the six outside frozen paths in one commit (`AddFolderPick` with its imports, which may let the file's
  `importGuard.baseline.json` entry shrink); the two finance ones go to a theme spec.
- Fixed: the six outside frozen paths deleted in one commit after the grep was rerun (`.claude` excluded, Android
  checked: only its own Kotlin `AppCounts`); `AddFolder.tsx` lost its `sessions` import, so the import guard baseline
  shrank. The two finance ones stay open (frozen).

### DEP-04: two versions of `marked` ship in the web bundle

- Status: `confirmed`, measured: the web build has marked 18.1.0 in `md-*.js` (49 KB) and mermaid's own nested marked
  16.4.2 inside `mermaid.core-*.js` (both chunks contain marked's "input parameter is undefined or null" error text).
- Harm: `slow`, small: an estimated 40 KB of duplicate parser in the diagram path only; the first screen is not
  affected.
- Frozen: no.
- Where: `web/package.json` (`marked ^18.1.0`), `node_modules/mermaid/node_modules/marked` (16.4.2, mermaid 12.4
  asks for `^16`)
- Reproduce: build into a temp dir, then `grep -l 'input parameter is undefined or null' <tmp>/assets/*.js`.
- Fix: none worth a commit now: forcing mermaid onto marked 18 with an override risks its label rendering for about
  40 KB on a lazy chunk. Recheck when mermaid moves to marked 18.
- Fixed: none, open: recheck when mermaid moves to marked 18.

### DEP-05: the agent SDK is pinned 12 releases behind

- Status: `suspicion`, closed without a bump. The gap is measured (`0.3.325` pinned exact, `0.3.337` latest). The
  upstream `CHANGELOG.md` (anthropics/claude-agent-sdk-typescript, read 2026-12-06) for 0.3.326 to 0.3.337 has no
  fix for the code behind PROV-01, PROV-06, PROV-09, SR-05 or SR-06. Entries touching rate limits, usage, resume or
  interrupt:
  - 0.3.326: `resumeSessionAt` no longer fails on an empty reply, and a resumed session keeps recent turns after a
    crash when the last turn ended with one. AgentView resumes by session id and never passes `resumeSessionAt`;
    no finding names lost turns after a crash.
  - 0.3.328: the model no longer says background agents are still running after an SDK interrupt stopped them. SR-05
    is Stop's own kill timer (fixed here), not the model's account of agents.
  - 0.3.334: `resume_target_not_found` added to `startup_failure_reason` (new field, no fix).
  - 0.3.335: `utilization_precise` added to the `get_usage` rate-limit windows, and an `Interrupt` hook event (new
    fields, no fix). The usage method PROV-09 guards is unchanged in name.
  - 0.3.337: `--replay-user-messages` now echoes a message whose turn a follow-up interrupted; AgentView does not
    use that flag.
  None touches limit notices (PROV-01), the limits file (PROV-06), an `interrupt` or `mcpServerStatus` request that
  never answers (SR-05, SR-06).
- Harm: none found; a bump today buys no fix for a finding.
- Frozen: no (`server/package.json:10`).
- Where: `server/package.json:10`
- Reproduce: `cd server && bun outdated`; the changelog lives in the SDK's GitHub repo, not in the npm package.
- Fix: none in this run. A later bump crosses three breaking changes: hook options must be arrays (0.3.327; ours
  already are), `mcpServersDelivery` defaults to `'initialize'` (0.3.333; we use the bundled Claude Code), and
  `setPermissionMode()` resolves with `{ mode }` (0.3.332; our callers ignore the value). Run the provider unit
  tests, the PROV-09 guard and one sandbox turn against `scripts/audit/stall.ts`'s fake API.

### DEP-06: build tools are one or two majors behind

- Status: `confirmed`, measured by `bun outdated`.
- Harm: `cosmetic` today: TypeScript 5.9 (7 is latest); vite is on 8, `@vitejs/plugin-react` on 6, `@types/node`
  on 26 and `@xterm/xterm` on 6 since their bumps. Nothing is broken; the cost is a larger jump later.
- Frozen: no.
- Where: `web/package.json`, `server/package.json`, `assistant/package.json`
- Reproduce: `bun outdated` in each workspace.
- Fix: spec-sized, one major per commit with `bun run check` and `bun run e2e` after each; TypeScript 7 first since
  every check runs it. Not in Part 3.
- Fixed: partly. Each upgrade below names its sha; TypeScript 7 in `web/` stays open.
- TypeScript 7 trial (2026-12-07, typescript 7.0.2 against 5.9.3): reverted, still open. `bunx --bun tsc` still
  finds the 7.0.2 binary, and before the bump `bun run check` took 12 s with 0 type errors in every workspace.
  After it: server 1, shared 0, web 30, assistant 0. By kind: 29 in `web/src/importGuard.test.ts` and
  `web/src/ui/enforce.test.ts`, which call the compiler API (`ts.preProcessFile`, `ts.Node`, `ts.isStringLiteral`)
  that the 7.0 package no longer exports (TS2339, TS2694 and two TS7006 that follow); 1 TS2882 for the
  `?used` side-effect CSS import in `web/src/app/main.tsx:4`; 1 TS2345 in `server/src/chrome/relay.ts:101`, where
  a `Buffer<ArrayBufferLike>` no longer fits `send`. The two small ones are fixed b6dcf7d8c: `web/src/env.d.ts`
  declares `*.css?used` and `relay.ts` sends a `Uint8Array` copy of a binary frame. `bunx -p typescript@7.0.2 tsc
  --noEmit -p .` now prints 0 errors in `server/` and `web/` (the two tests still load the installed 5.9.3 types
  there, so their errors only show after the bump). Errors left after that: 29, all compiler API; 1303ca4db
  moved `importGuard.test.ts` off it, so 28 remain, all in `web/src/ui/enforce.test.ts` (moving it off or onto a
  pinned `typescript@5` alias is the owner's choice, since it is frozen).
- `importGuard.test.ts` is off the compiler API, fixed 1303ca4db: it finds imports with a regex instead of
  `ts.preProcessFile`. Over every file in `web/src` the regex gives the same relative imports as `preProcessFile`
  except two test-string fixtures that cross no folder, so `importGuard.baseline.json` is unchanged and type-only
  imports still count (`Bun.Transpiler.scanImports` was rejected: it drops `import type` and `typeof import(...)`,
  and needs a per-extension loader). With `typescript@7.0.2` installed in `web/` for the check and then removed,
  `tsc --noEmit -p .` in `web/` prints 28 errors, all in the frozen `web/src/ui/enforce.test.ts` (the owner's
  call: rewrite it without the compiler API or pin `typescript@5` for it).
- Vite 7 (2026-12-07): vite 6.4.4 to 7.3.8 and `@vitejs/plugin-react` 4 to 5.2.0 (5 is the major that accepts
  Vite 7; 6 needs the Rolldown babel plugin), fixed 930f3b0c3. `vite build` to a temporary folder: 8.4 s
  before, 8.3 s after; 282 asset files both times; JS total 8,452,310 bytes before, 8,389,974 after; largest chunk
  `elk` 1,519,800 bytes before, 1,517,697 after. `bun run e2e`: 143 passed, 80 skipped before and after. Migration
  notes against `web/vite.config.ts`: the Node floor is 20.19 or 22.12 (this Mac runs 24.14.1, the server runs
  Bun); no removed option is used (`experimentalMinChunkSize` is a Rollup option and still applies); the default
  build target moves from `modules` to baseline widely available (Safari 16, Chrome 107), which the desktop
  WebView and phone browsers meet. One break: Vite 7 indents its client with tabs and moved `wait` inside a
  function, so the dev reload patch in `reloadOnlyOnChange` silently stopped matching; it now matches with a
  whitespace-agnostic pattern, sleeps with its own `setTimeout`, and warns when the lines are gone (checked on a
  dev server on port 5199: `/@vite/client` carries `reloadWhenChanged`). The rewrite now lives in `web/viteClientPatch.ts`,
  and its unit test runs it on the installed client, so the next Vite bump that renames these lines fails `bun run
  check` (TEST-09). The SEC-01 gate test `web/peerGate.test.ts`
  passes (4), the built `index.html` still has the CSP meta, and `cd app && bun run build:ui` builds.
- xterm 6 (2026-12-07): `@xterm/xterm` 5.5.0 to 6.0.0 and `@xterm/addon-fit` 0.10.0 to 0.11.0 (the fit release
  for 6), fixed 32f1e462e. Release notes against `web/src/workspace/terminal/TermPane.tsx`: it uses none of the
  removed options (`windowsMode`, `fastScrollModifier`, `overviewRulerWidth`) and no canvas renderer; the new
  viewport and scroll bar need no change. One break: 6 dropped the mapping that made Option+Left/Right send Esc b and
  Esc f (word jumps zsh binds by default), so `TermPane.tsx` now sends them itself. Terminal chunk
  (`TermPane-*.js`): 293,400 bytes before, 333,590 after; its CSS 2,527 to 3,621. New `web/e2e/terminal.e2e.ts`
  opens the terminal on the stub, types, checks Option+Left sends Esc b, narrows the window and expects fewer
  columns, and compares the pane background with `--surf-panel`. `bun run e2e`: 144 passed, 80 skipped (143 before,
  plus the new case); `bun run check` green (4587).
- `@types/node` 26 (2026-12-07): 22.20.5 to 26.6.11 in `server/package.json` and `assistant/package.json`
  (`undici-types` 6.21.0 to 8.9.0; `bun-types` keeps its own 6.21.0), fixed 4bfc04172. `tsc --noEmit -p .` errors before and after: server 0 and 0, assistant 0 and 0
  (shared and web, which do not list it, 0 and 0). No code change was needed; `bun run check` green (4590, 12 s).
- Vite 8 (2026-12-07): vite 7.3.8 to 8.4.1 and `@vitejs/plugin-react` 5.2.0 to 6.3.1 (07d784af8).
  `vite build` to a temporary folder: 10.4 s before, 0.4 s after (Rolldown); 289 asset files before, 271 after;
  JS total 8,431,313 bytes before, 8,310,457 after; largest chunk `elk` 1,517,697 before, 1,502,554 after.
  `bun run e2e`: 144 passed, 80 skipped before and after; `bun run check` green (4590); `cd app && bun run build:ui`
  builds and the built `index.html` keeps the CSP meta. TEST-09 passed on the Vite 8 client unchanged, and a dev
  server on port 5199 serves `/@vite/client` with `reloadWhenChanged`. Config: Rolldown rejects the Rollup option
  `output.experimentalMinChunkSize`, so it is gone and `build.rollupOptions` (deprecated) is now `rolldownOptions`.
  One cost: Rolldown has no switch to keep small shared chunks apart, so the `web/src/ui` kit (Badge, Dialog,
  Popover, charts and about 40 more modules that Vite 7 split into their own chunks) now sits in the entry chunk:
  `main` grows from 317,988 to 354,355 bytes, plus a 1,169 byte `rolldown-runtime` chunk. Vite also warns that the
  config's extensionless imports and `__dirname` in `codicons.ts` will not work with the future native config
  loader; that is not the default yet.
  Recheck of both (2026-12-07): the build time is not a warm cache. With `node_modules/.vite` removed, two cold
  `vite build` runs to a temporary folder took 11.7 s and 10.9 s at 0a6f7de02 (Vite 7) and 0.48 s and 0.49 s at
  e5d37cfdd (Vite 8); Rolldown keeps no build cache there. The larger entry chunk does not slow first paint:
  `scripts/audit/firstPaint.e2e.ts`, two runs of medians of 5 on the seven screens, gave 60 to 85 ms on Vite 7 and
  74 to 82 ms on Vite 8 (mean 76 and 78 ms, inside the run-to-run spread). So there is no chunk group in
  `web/vite.config.ts`: splitting the kit back out would add requests for no measured gain.
- TypeScript 7 outside web (2026-12-07): `typescript` ^5.7.0 to ^7.0.2 in `server/package.json` and
  `assistant/package.json` (a8ccad37b); `web/` stays on 5.9.3 for the frozen `web/src/ui/enforce.test.ts`.
  Bun hoists 7.0.2 to the root `node_modules` and keeps 5.9.3 in `web/node_modules`, so `bunx --bun tsc --version`
  prints 7.0.2 in `server/`, `shared/` and `assistant/` and 5.9.3 in `web/`; `shared/` has no `package.json` and
  needs no pin. Type errors before and after: server 0 and 0, shared 0 and 0, assistant 0 and 0 (web 0 on 5.9.3).
  `tsc --noEmit -p .`, two runs each: server 1.73 and 1.72 s to 0.27 and 0.26 s, shared 0.56 and 0.56 s to 0.06
  and 0.06 s, assistant 0.80 and 0.81 s to 0.11 and 0.11 s (web 3.7 s unchanged). `bun run build` exits 0 in
  `server/` (448 files in `dist/`) and `assistant/` (`noEmit`, a type check only); `bun run check` green (4590)
  in 9.3 s against 12 s.
- In-range updates (2026-12-07): `bun update` in `web/`, `server/` and `assistant/` moved 16 direct packages
  inside their ranges (react and react-dom 19.3.1, the CodeMirror packages, `@lezer/common` 1.5.7, marked 18.4.0,
  mermaid 12.4.1, Playwright 1.65.2, `@types/react` 19.3.3, zod 4.6.7, `@types/bun` 1.4.5) plus their
  transitive packages; `bun update` also raised each range's floor, so the `package.json` files were restored and
  only `bun.lock` changed (dc100ed2d). The agent SDK peer `@anthropic-ai/sdk` (range `>=0.93.0`) went
  0.131.0 to 1.17.0; it is only used for types in `sdk.d.ts` and type checks pass. Nothing was reverted:
  `bun run check` green (4590), `bun run e2e` 144 passed, TEST-09 passed, frozen.sh clean. `typescript` stays 5.9.3
  in `web/` and 7.0.2 at the root. `bun outdated` now lists only `@vscode/codicons` (latest is a prerelease),
  `typescript` 7 in `web/` and the agent SDK pinned at 0.3.325 (DEP-05).
- Root in-range update (2026-12-07): dc100ed2d ran in the three workspaces only, so the root's `concurrently` went
  9.2.4 to 9.2.5 (and `shell-quote` 1.9.0 to 1.12.0) in its own commit; `package.json` keeps `^9.1.0` and only
  `bun.lock` changed. `bun run dev` with a temporary `HOME` and `PORT=7893` started both the server and Vite.
  `concurrently` 10 is not worth its own commit now: its breaking changes (Node 22 or later, ESM only, automatic
  prefix colors, removed `--name-separator` and `killOthers`) do not touch the `dev` and `serve` scripts, which pass
  `-n` and `-c` only, and its fixes are for grouped output, Windows and Deno, none of which the scripts use. The
  `shell-quote` security fix is in 9.2.5 too.

### DEP-07: four helper worktrees from this run hold 1.05 GB and pollute repo-wide searches

- Status: `confirmed`, fixed 7974e6bdb; by `git worktree list` and `du -sh .claude/worktrees/*`: `agent-ae80dcf89fda3a675` (1.0 GB,
  with its own `node_modules`, at f6c68f9fc), `audit-android`, `audit-desktop`, `audit-hub` (18 MB each, at
  0ec0d7637).
- Harm: `cosmetic`: every grep from the root without an exclude returns each hit five times (seen while checking
  DEP-03), which makes dead-code and usage greps misleading.
- Frozen: no (untracked).
- Where: `.claude/worktrees/`
- Reproduce: the two commands above.
- Fix: the close-out task removes them with `git worktree remove` once their drafts have been compared (task 6 notes:
  the android worktree may hold a draft).
- Fixed: the three `audit-*` worktrees and their branches are removed, freeing 54 MB (18 MB each). Their three
  commits were already on main by patch (`git cherry main audit-hub`); the desktop draft had become `desktop.md`, and
  the android and hub drafts, which hold findings main lacks (AND-07..13 and the locked database finding), were copied
  to the run's local notes. `agent-ae80dcf89fda3a675` (1.0 GB) stayed at first: it might have belonged to a live chat.
  On 7 Dec `lsof +D` showed no process in it, its only change was an untracked `web/e2e/shots/`, its branch had no
  commits off main, and no chat list under `~/.agentview` pointed into it, so `git worktree remove --force` and
  `git branch -d` removed it, freeing 1.0 GB. `.claude/worktrees/` is now empty.

## Checked and found sound

- No dead source files: the four files no import reaches are each started by path (table above).
- `bun.lock` holds one version of every package the server and hub import; the nested copies are CLI tools or
  dependencies of the MCP SDK's express server.
- Only the darwin-arm64 build of the Claude Code binary is installed; the other seven platform packages are optional
  and skipped.
- Install from a warm cache takes 0.32 s, so the pre-push hook's `bun install` is not a cost; the build's 8.6 s is
  mostly Rollup on the mermaid and elk chunks (see `performance.md`).
