# Android: offline hub edits, hub UI errors, detekt baseline

Covers AND-01, AND-04 and the frozen part of AND-06 from [../android.md](../android.md). All three sit under the
frozen `nativeapp/codex` (the hub UI).

## Problem

Hub edits made offline live only in memory until they are sent, so Android killing the app loses them (AND-01). The
FAQ bulk send catches every exception, cancellation included, and stops without saying why (AND-04). Detekt baseline
entries under the frozen packages include swallowed exceptions and broad catches that can hide bugs (AND-06).

## Behaviour

- Every local hub change writes the dirty row to its own outbox file at once; on start, the outbox is loaded over the
  cache and sent when online.
- The FAQ bulk send rethrows cancellation and shows the first error's text in the snack.
- Baseline entries under `nativeapp/codex` that swallow errors are fixed in code and removed from the baseline.

## Acceptance criteria

1. A unit test on `CodexStore`: an edit, then a new store instance from the same files, still holds the edit as dirty.
2. A unit test: the dirty edit is sent on the next sync and cleared from the outbox after the hub accepts it.
3. A unit test: a rejected dirty edit stays in the outbox with the reason.
4. A unit test on `ReplyLogic`: a cancelled bulk send rethrows; a failed one reports its error text.
5. `android/detekt-baseline.xml` has no `SwallowedException` or `TooGenericExceptionCaught` entry under
   `nativeapp/codex` (grep).
6. `android/check.sh` passes, and an emulator read-only run shows a queued edit survives `am kill`.

## Non-goals

- Changing the sync protocol (hub sync spec).
- Style-only detekt groups.

## Touches

`android/app/src/main/kotlin/no/pradhan/agentview/nativeapp/codex/` and `android/detekt-baseline.xml`.
