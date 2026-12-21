# Coding harness coverage, 21 Dec 2026

Coverage of the native OpenRouter runtime (`server/src/agent/openrouter/`) against the Claude SDK, Codex app-server and
legacy SDK-backed OpenRouter routes. One agent ran everything serially on the Mac mini (macOS 26.3.1, Bun 1.4.4).

## Commands

| Command | Result |
| --- | --- |
| `bun run check` | passed, 5179 tests in 439 files |
| `bun test server/src/agent/harness/providers.test.ts` | passed, 2 tests, each in fresh Bun processes with a temporary home |
| `bun run e2e` | passed, 318 passed and 82 skipped (80 board shots, 2 live Pyright checks), 2.7 min, local headless WebKit |
| `GRADLE_USER_HOME=/private/tmp/av7gradle android/check.sh` | passed (detekt and unit tests, including `SharedCasesTest`) |

WebKit launched directly in this chat, so the `/api/webkit` runner was not needed.

## Live versus simulated

- Live: one read of the public catalog through `GET /api/openrouter/native` on the running server. 480 IDs, 15 free;
  `deepseek/deepseek-v4.1-flash` and `mistralai/mistral-5-flash` are listed as paid.
- Simulated: every inference, stream, tool, build and recovery case below. Paid paths use scripted HTTP only.
- Skipped: the gated free smoke. The live server reports no saved native key (`hasKey: false`), and the legacy SDK key
  is never used for native requests. Saving a native key and a free default, then running one text-only turn through
  an isolated host, closes this gap.
- Blocked or failed: none.

## Matrix

| Area | Native OpenRouter | Claude SDK | Codex app-server | Legacy OpenRouter |
| --- | --- | --- | --- | --- |
| Start and settings | simulated: `settings.test.ts`, harness `native.ts` | simulated: harness `baseline.ts` | simulated: harness `baseline.ts` | simulated: harness `baseline.ts` |
| Stream and errors | simulated: `turn.test.ts` (byte-split UTF-8, interleaved calls, malformed frames, EOF, 401, 429, retries) | existing `claude/driver.test.ts` | existing `codex/stream.test.ts`, `rpc.test.ts` | covered by Claude SDK path |
| Tools and permissions | simulated: `tools.test.ts`, harness denial | existing `claude/*.test.ts`, vendor enforced | existing `codex/approvals.test.ts` | covered by Claude SDK path |
| Conversation | simulated: `turn.test.ts`, harness restart | existing `session/*.test.ts` | existing `codex/driver.test.ts` | harness reopen and fork |
| Builds | simulated: `openrouter/build.test.ts` | existing `session/build/*.test.ts` | existing `session/build/*.test.ts` | rejected route checks |
| Client parity | web unit and WebKit settings screens, Android shared fixtures | same | same | same |

The CLI-free proof is `native.ts`: `PATH` holds neither `claude` nor `codex`, SDK `query` and all sockets and
non-OpenRouter fetches throw, and the host runs a tool batch (read allowed, edit denied with no file change), a
follow-up, and a restart in a second process that resumes from the journal. It also scans the temporary home for the
key sentinel outside `openrouter-private/`.

## Remaining gaps

- No live inference ran (no native key saved).
- Claude and Codex rows rely on their existing per-provider tests; no single scripted scenario runs all three providers
  through the same tool, conversation and build cases.
- Native shell is limited to `pwd` and `wc -l`; macOS denied `sandbox-exec`, so native agents cannot run checks or
  create files, and external MCP servers and run-code stay disabled.
- `start_build` from a native caller uses the saved default model instead of the caller's.
- No test measures memory or child process cleanup for the native driver under a real host crash; crash recovery is
  simulated from journal snapshots.
