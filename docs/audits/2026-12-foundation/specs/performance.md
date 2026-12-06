# Performance: chat search from an index, server memory, highlighter chunk

Covers PERF-01, PERF-02 and the frozen part of PERF-03 from [../performance.md](../performance.md). The search code
is under the frozen `server/src/agent/claude/sessions` and the highlighter under the frozen `web/src/ui`.

## Problem

Chat search rereads every transcript in full on each query: 190 ms at 116 MB of chats, growing with history (PERF-01).
Under normal polling and search the server's memory climbs to about 650 MB (PERF-02), and the search reads are the main
driver. The chat view pulls the code highlighter on first paint because `web/src/ui/code/codeHighlight.ts` is imported
statically (PERF-03).

## Behaviour

- `/api/sessions/search` answers from the mtime and size keyed index that `searchChats` already keeps
  (`refreshIndex`), rereading only files that changed.
- The highlighter loads on the first code block that renders, not with the chat view.
- If memory still grows after the index, a debug-only heap snapshot route shows what holds it.

## Acceptance criteria

1. A unit test shows a second search over unchanged files reads no transcript (spy on the file read).
2. A changed transcript is picked up by the next search (unit test).
3. `scripts/audit/measure.ts routes` in the sandbox with 150 chats shows search under 30 ms (before: 190 ms), recorded
   in `performance.md`.
4. `scripts/audit/measure.ts memory` over the simulated hour stays under 300 MB RSS (before: about 650 MB), recorded in
   `performance.md`.
5. `scripts/audit/firstPaint.e2e.ts` shows the chat view without the highlighter chunk until a code block renders.
6. Search results match the current ones for the seeded queries (unit test on a fixture set).

## Non-goals

- A full text search engine or a database.
- Changing what search matches.

## Touches

`server/src/agent/claude/sessions/search.ts` and `web/src/ui/code/codeHighlight.ts` with its importers.
