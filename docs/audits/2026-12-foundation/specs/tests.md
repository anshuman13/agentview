# Tests: server tests that leak state, baseline review, noisy output

Covers TEST-01 (the leak behind it), TEST-04 and TEST-05 from [../tests.md](../tests.md). TEST-04's entries partly sit
under frozen paths, and finding every leaking test file is more than one commit.

## Problem

A plain `bun test` in `server/` fails 195 tests because test files leak module state into each other; only
`--parallel` passes, and Bun 1.4.5 ignores the bunfig `isolate` setting (TEST-01). The `useExhaustiveDependencies` and
`noEmptyBlockStatements` baseline groups (238 and 231 entries) may hide stale closures and swallowed errors nobody has
looked at (TEST-04). The session tests printed 39 `loadUsage failed` errors per run (TEST-05, now fixed).

Done so far: `server/` and `web/` have a `test` script of `bun test --parallel` and `AGENTS.md` says `bun run test`,
so agents no longer see the 195 false failures. What is left is the leak itself, so a plain `bun test` passes too.
Since then the leak fixes outside frozen paths are in (see TEST-01): plain `bun test` leaves 13 fail in `server/`,
64 in `web/` and none in `shared/`, every one caused by a test file under a frozen path (`agent/claude/sessions`,
`session/build`, `web/src/hub`, `web/src/sessions`).

## Behaviour

- Every test file in `server/` resets the module state it changes, so a plain `bun test` passes in each test root.
- Baseline entries that were reviewed and are deliberate carry a `biome-ignore` with the reason; the rest are fixed.
- Test output holds no expected error lines.

## Acceptance criteria

1. `cd server && bun test` (no flags) passes, run three times in a row.
2. `bun run check` time stays within 10 percent of 10.6 s.
3. The `useExhaustiveDependencies` and `noEmptyBlockStatements` groups in `lint-baseline.json` shrink to zero, each
   entry fixed or marked with a reasoned `biome-ignore`.
4. The 24 `noUnusedImports` entries are gone from the baseline.
5. `bun test server/src/session/session.test.ts` prints no `loadUsage failed` line (grep the output). Met by TEST-05.
6. `docs/architecture.md` tests section says plain `bun test` works in each root. Not met: the section now gives the
   real numbers (plain runs pass in `shared` and `assistant`, fail 13 in `server` and 64 in `web`), and it can only
   say every root works once the frozen `agent/claude/sessions`, `session/build`, `web/src/hub` and
   `web/src/sessions` tests restore their mocks and stop reading the home folder at load.

## Non-goals

- Moving off Bun's test runner.
- E2E and Android test speed.

## Touches

Test files under `server/src`, `lint-baseline.json` and the files its two groups name.
