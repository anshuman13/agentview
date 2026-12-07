# Performance findings

Scope: the server measured in the audit sandbox (`scripts/audit/sandbox.sh --seed`, 150 generated chats) for cold
start, every read-only GET route, the session list and search, and memory under a simulated hour of an open web app;
the web app measured on the e2e stub for first paint and script bytes per screen; the production bundle built into a
temp folder. Left out: restoring open chats at start (it needs SDK calls that reach the API, so the sandbox has no open
chats), the hub (area 4) and Android (area 5). `~/.agentview` was listed before and after: only `attention.json`,
`restore.json`, `runs.json` and `usage.db` changed, all written by the live server's own use during the run.

Machine: Mac16,8, Apple M4 Pro, 48 GB, macOS 27.0.1, Bun 1.4.5.

## Measurements

Route times are medians of 9 calls after one warm-up call (`scripts/audit/measure.ts`), so they show the cached path.
"Large" means the 150 seeded transcripts grown to 116 MB in total (about 800 KB each), close to the 121 MB in
`~/.claude/projects` on this Mac, which was only sized with `du`, never read.

| What | Number | Command | Notes |
| --- | --- | --- | --- |
| Server cold start, first HTTP answer | 0.16 to 0.21 s | `scripts/audit/cold-start.sh <dir> 5` | 8 runs, 150 chats |
| Server cold start, agent host ready (`/api/state` 200) | 0.66 s (0.66 to 0.78) | same script | 8 runs; the same with 3 MB and 116 MB of chats |
| `/api/sessions`, 150 chats | 1.7 ms, 80.6 KB | `bun scripts/audit/measure.ts routes <url> 9` | listing is cached by stat signature |
| `/api/sessions` after one transcript changed | 32 to 39 ms | `curl -w %{time_total}` after appending a line | 3 runs, large |
| `/api/sessions/search?q=server queue`, 3 MB | 10.8 ms | `measure.ts routes` | 22 KB reply |
| `/api/sessions/search?q=server queue`, large | 190 ms | `measure.ts routes <url> 5` | PERF-01 |
| `/api/sessions/search?q=zzznomatch`, large | 30 ms | same | no hits, still reads every file |
| `/api/dev-servers` | 69 ms | `measure.ts routes` | three `lsof`/`ps` spawns, PERF-05 |
| `/api/search?q=index` (files) | 12.5 ms | `measure.ts routes` | empty demo folder |
| `/api/files` | 6.1 ms | `measure.ts routes` | empty demo folder |
| The other 19 GET routes | 0.1 to 0.9 ms each | `measure.ts routes` | state, settings, pins, seen, bin, runs, usage and so on |
| Server RSS, simulated hour | 91 MB at start, 436 MB at 10 min, 515 MB at 60 min | `bun scripts/audit/measure.ts memory <url> <pid> 60` | large; one tick is 48 polls and 1 search; PERF-02 |
| Server RSS, 180 more ticks | 635 to 655 MB, 670 MB after 20 s idle | `measure.ts memory <url> <pid> 180` | growth slows to about 0.1 MB per tick |
| Server RSS, 300 list and state polls only | 89 to 232 MB | curl loop on a fresh server | large |
| Server RSS, then 10 and 40 searches | 559 MB, then 723 MB | curl loop | large |
| Agent host RSS with the API server killed | 99 to 102 MB, 0 % CPU after 3.5 min | `ps -o etime=,rss=,%cpu=` | SR-08 not reproduced in that time |
| Web build | 8.1 s, 280 assets, 9.3 MB | `bunx --bun vite build --outDir /tmp/...` in `web/` | not `web/dist`, which the live server serves |
| Entry files (`index.html`) | main.js 287 KB (93 KB gzip), main.css 128 KB (24 KB gzip), util.js 4 KB | `wc -c`, `gzip -9c \| wc -c` | |
| Largest lazy chunks | elk 1.52 MB (465 KB gzip), mermaid.core 696 KB, mermaid-parser 657 KB, cytoscape 451 KB | `ls -S` of the build | diagram pane only |
| First paint, `/` (chat view) | 389 ms; load event 41 ms; 96 files, 1380 KB js and css; PERF-04 rerun 391 ms before, 74 ms after 05f9df6ec | `scripts/audit/firstPaint.e2e.ts` (run line in the file) | median of 5, WebKit, e2e stub; PERF-03, PERF-04 |
| First paint, `/?chat=c1` | 394 ms; 96 files, 1380 KB; PERF-04 rerun 392 ms before, 75 ms after 05f9df6ec | same | |
| First paint, `/?chat=c3` (mermaid reply) | 376 ms; 109 files, 3543 KB; PERF-04 rerun 385 ms before, 82 ms after 05f9df6ec | same | |
| First paint, `/?view=assistant` | 393 ms; 101 files, 1513 KB; PERF-04 rerun 393 ms before, 71 ms after 05f9df6ec | same | |
| First paint, `/?page=usage` | 393 ms; 101 files, 1715 KB; PERF-04 rerun 400 ms before, 72 ms after 05f9df6ec | same | |
| First paint, `/?page=mcp` | 397 ms; 101 files, 1436 KB; PERF-04 rerun 402 ms before, 72 ms after 05f9df6ec | same | |
| First paint, `/?page=sketches` | 399 ms; 100 files, 1725 KB; PERF-04 rerun 397 ms before, 77 ms after 05f9df6ec | same | |

## Findings

### PERF-01: chat search reads every transcript in full on every query

- Status: `confirmed`, measured (190 ms at 116 MB, 10.8 ms at 3 MB) and code read end to end.
- Harm: `slow`
- Frozen: yes
- Where: `server/src/agent/claude/sessions/search.ts:58` (the loop at :76 reads each file with `readFile`)
- Reproduce: seed the sandbox, grow the transcripts, run `measure.ts routes`. The sidebar search fires 300 ms after the
  last key (`web/src/sessions/OpenChatsParts.tsx:123`) and an earlier request is never aborted, so typing a word sends
  several full scans. Time grows linearly with the bytes in `~/.claude/projects`.
- Fix: serve `/api/sessions/search` from the mtime and size keyed index that `searchChats` already keeps in the same
  file (`refreshIndex`, :151) instead of rereading every file.

### PERF-02: server memory climbs to about 650 MB under normal polling and search

- Status: `confirmed` growth (measured); the cause is a `suspicion`: each search reads about 116 MB of strings and Bun
  keeps the heap high afterwards, rather than a reference that is never released.
- Harm: `slow`
- Frozen: yes (the search code of PERF-01 is the main driver)
- Where: `server/src/agent/claude/sessions/search.ts:78`
- Reproduce: `bun scripts/audit/measure.ts memory <url> <pid> 60` on the large sandbox: 91 MB to 515 MB in 60 ticks,
  655 MB after 240. Searches alone took a fresh server from 232 MB to 723 MB in 40 calls; list and state polls alone
  reached 232 MB.
- Fix: the PERF-01 index removes the per-search reads; then rerun the memory command to see whether the list polls
  still grow, and add a heap snapshot route behind a debug flag if they do.

### PERF-03: the chat view loads 96 script and style files, including the code highlighter

- Status: `confirmed`, measured on the e2e stub (the list of files loaded by `/`).
- Harm: `slow`
- Frozen: partly: the highlighter is `web/src/ui/code/codeHighlight.ts` (frozen); its static importers are not.
- Where: `web/src/chat/Chat.tsx:10`, `web/src/chat/transcript/rows/StepRows.tsx:2`, `web/src/chat/cards/Pending.tsx:24`
- Reproduce: open `/` on the stub and list responses: the highlighter chunk (283 KB) and about 90 other chunks load
  before first paint, 1380 KB in all.
- Fix: import the highlighter lazily where a code block first renders, and check the chunk graph so the first screen
  pulls only the shell, the list and the transcript.
- Fixed: none. The fix splits the frozen `codeHighlight.tsx`, so it is left to specs/performance.md.
- Open (performance spec): every route to the fix goes through `web/src/ui/code/codeHighlight.tsx`, which is frozen.
  Its static `@codemirror/language` and `@lezer/highlight` imports pull the 283 KB chunk into any importer, and the
  chat view's importers use its components and hook synchronously; a lazy wrapper outside the file would have to copy
  the shell and diff colouring. Splitting the file into a light part and a lazy parser part is the fix once it thaws.

### PERF-04: first paint comes about 340 ms after the load event on every screen

- Status: `confirmed` and `fixed 05f9df6ec`. First paint median of 5 on the stub, same script: 385 to 402 ms before,
  71 to 82 ms after, on all seven screens.
  After the Vite 8 bump (07d784af8), which moved the `web/src/ui` kit into the entry chunk (318 kB to 354 kB),
  two runs per build gave 60 to 85 ms at 0a6f7de02 (Vite 7) and 74 to 82 ms at e5d37cfdd (Vite 8): no measurable
  change, so the kit stays in the entry chunk (DEP-06).
- Harm: `slow`
- Frozen: no
- Where: `web/src/app/main.tsx:16`. The cause was not the chunk graph or data: every app chunk was in by about 80 ms.
  The root `lazy(App)` suspended at about 47 ms and showed its `null` fallback, and React 19 then holds back the
  revealed content until 300 ms after a fallback was shown (`globalMostRecentFallbackTime + 300` in
  `react-dom-client`). Timers logged from an init script showed those 300 ms timeouts set by react-dom and `#root`
  filling at about 380 ms.
- Reproduce: `scripts/audit/firstPaint.e2e.ts` on the stub.
- Fix: `main.tsx` imports `./shell/App` before the first render and renders it once the import resolves (a failed
  import still reaches `Guard`), so the root never shows a fallback. Lazy panes inside `App` keep their own
  boundaries; PERF-07 measured them.

### PERF-07: lazy panes show about 300 ms after their chunk arrives

- Status: `confirmed` and `fixed 7bac72388`, `f45704810`, `8a16e4f78`, `af35d4547`. Open to content, median of 5
  on the stub, page settled 2 s first (before, after):

  | Pane | Before | After | How it mounts |
  | --- | --- | --- | --- |
  | Explorer | 318 ms | 19 ms | prefetched (7bac72388) |
  | RepoPicker | 316 ms | 13 ms | prefetched (f45704810) |
  | WorkPane | 317 ms | 21 ms | prefetched (f45704810) |
  | BrowserPane | 317 ms | 19 ms | prefetched (f45704810) |
  | McpPage | 324 ms | 25 ms | prefetched (8a16e4f78) |
  | Sketches | 317 ms | 23 ms | prefetched (8a16e4f78) |
  | Terminal | 36 ms | 46 ms | mounts with `App` |
  | Palette | 13 ms | 12 ms | mounts with `App` |
  | FileSwitcher | 10 ms | 11 ms | mounts with `App` |
  | Shortcuts | 10 ms | 9 ms | mounts with `App` |
  | CodePane | chunk in 2.8 s before | same | mounts with `App`, renders once a file opens |
  | Usage (frozen) | 316 ms | 318 ms | `lazy()`, recorded only |
  | Settings (frozen) | 320 ms | 319 ms | `lazy()`, recorded only |

  Each slow pane's chunk was in by 13 to 29 ms; the rest of the wait was the throttle. Brief mounts with `App`;
  AgentsPane only renders for a chat with subagents and no stub chat has one, so it was not timed.
- Harm: `slow`
- Frozen: no (Usage and Settings are frozen and stay `lazy()`)
- Where: `web/src/app/lazy.tsx`: a plain `lazy()` pane behind its own Suspense boundary showed its fallback and
  React 19 held the reveal 300 ms (the PERF-04 throttle).
- Reproduce: the "open to content per lazy pane" test in `scripts/audit/firstPaint.e2e.ts` (3e2256f68, all panes in
  10057e837).
- Fix: those panes use `prefetch()`, which loads them on idle and renders them without suspending. WebKit (Safari and
  the desktop window) has no `requestIdleCallback`, and the old fallback started 1.5 s after render: with the page
  settled only 300 ms, Explorer, RepoPicker and McpPage still took 318 to 322 ms. af35d4547 starts the load 200 ms
  after the `load` event instead; with 300 ms and 100 ms settles all three open in 12 to 25 ms.

### PERF-05: the dev servers list spawns three processes per call

- Status: `confirmed`, measured (69 ms) and code read.
- Harm: `slow`
- Frozen: no
- Where: `server/src/workspace/devServers.ts:127`
- Reproduce: `measure.ts routes`. It is only called when the browser pane's servers menu opens, so a user waits on it
  once per open.
- Fix: none needed now; cache the result for a few seconds if the menu gains polling.
- Fixed: none needed now (see Fix).
- Open, no fix in this run: 69 ms once per menu open, and nothing polls it; the cache only pays off with polling.

### PERF-06: Claude Code deletes transcripts older than 30 days when the agent host starts the SDK

- Status: `confirmed`, fixed 318fe3041; measured: a sandbox seeded with 150 chats dated 29 to 35 days back kept 18 after the server
  started, and `~/.claude/.last-cleanup` appeared at the same second. The SDK's own cleanup removes them
  (`cleanupPeriodDays`, default 30).
- Harm: `data loss`
- Frozen: no
- Where: `server/src/agent/claude/options.ts:152` (sessions load the user's settings, where `cleanupPeriodDays` is
  not set on this Mac); no AgentView code sets or warns about it. Chats in the bin or pinned are deleted the same way.
- Reproduce: seed a sandbox with dates older than 30 days (the previous `seed-chats.ts` did), start it, count files in
  `.claude/projects`.
- Fix: set `cleanupPeriodDays` to a large value in the settings AgentView passes to the SDK, or show a setting for it;
  data-safety.md should take this into its backed-up table. `seed-chats.ts` now dates chats within the last 10 days.
- Fixed: `318fe3041`, test first in `server/src/agent/claude/driver.test.ts`.
