# Android: draft writes per keystroke, refetches per reconnect

Covers AND-07 and AND-13 from [../android.md](../android.md). Both are `slow`, outside frozen paths, and were not
measured in this run, so they were left open. They are split from [android.md](android.md) because they touch
different files (`net/`, `chat/composer/`, `app/hub/`) and that spec already holds seven criteria.

AND-13 is done in 7c635c9e8: criterion 3 (`ReconnectRefreshTest`) and its request counts in criterion 4 (80 before,
16 after, in `android.md`). AND-07 is closed without a fix: the gfxinfo numbers in `android.md` show no
difference between one draft and 30 long drafts, so criteria 1 and 2 (the debounce) are dropped.

## Problem

Every changed character in the composer rewrites the whole drafts map (AND-07). `ComposerState.set`
(`chat/composer/ComposerState.kt:28`) calls `Hub.setDraft` (`app/hub/Hub.kt:516`) on each change, and `Drafts.set`
(`net/Offline.kt:53`) encodes all of up to 30 drafts (`MAX_DRAFTS`) to JSON on the main thread and writes the string
with `SharedPreferences.apply()`. With 30 long drafts held, each keystroke encodes and writes all 30.

Every stream reconnect refetches settings, the workspace and the MCP groups (AND-13). The stream's `onConnected(true)`
(`app/hub/Hub.kt:322` to `:330`) launches `refreshSettings`, `refreshWorkspace(force = true)` and `refreshMcpGroups`
each time, and the reconnect backoff is 1, 2, 4, 8, 15 s (`net/EventStream.kt:13`). A link that keeps dropping
refetches three routes every few seconds on top of the stream's own `init`.

## Measure first

- AND-07: `dumpsys gfxinfo <pkg> reset`, type 100 characters with `adb shell input text`, read janky frames and the
  90th percentile frame time; once with 30 drafts of 2000 characters held and once with one short draft.
- AND-13: against `scripts/audit/sandbox.sh`, toggle airplane mode ten times on the emulator and count the
  `/api/settings`, workspace and MCP group requests in the sandbox server log.
- Fix only what the numbers show; record before and after in the finding.

## Behaviour

- A draft is written on a short debounce (about 500 ms) after the last change, and at once when the composer leaves
  the screen or the app goes to the background, so no typed text is lost on a kill.
- The three refreshes on reconnect are skipped when the last one finished under 30 s ago, the way `workspaceAt`
  already guards build retries (`app/hub/Hub.kt:468`). The outbox flush still runs on every reconnect.

## Acceptance criteria

1. A unit test: ten `setDraft` calls inside the debounce write the drafts key once, holding the last text.
2. A unit test: leaving the composer before the debounce ends writes the draft at once.
3. A unit test: two reconnects 5 s apart fetch settings, workspace and MCP groups once; a reconnect 31 s later fetches
   them again; the outbox flushes on all three.
4. The gfxinfo and request counts from "Measure first", before and after, are in `android.md` under each finding.
5. `android/check.sh` passes.

## Non-goals

- One preference key per chat (a storage format change; the debounce removes most of the cost).
- Changing the stream backoff.

## Touches

`android/app/src/main/kotlin/no/pradhan/agentview/nativeapp/net/Offline.kt`, `chat/composer/ComposerState.kt` and
`app/hub/Hub.kt`, with their tests.
