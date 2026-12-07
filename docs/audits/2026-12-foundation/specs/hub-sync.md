# Hub sync: client clocks, batched pushes, restore, one hub writer

Covers the client half of HUB-01, HUB-05, DS-07 and DESK-10 from [../hub.md](../hub.md),
[../data-safety.md](../data-safety.md) and [../desktop.md](../desktop.md). The sync engine is under the frozen
`web/src/hub`.

## Problem

Field times come from each device's clock, so a device that runs ahead wins every field it touches (HUB-01; the hub
side clamp is fixed in this run, the client stamping is frozen). While a device has queued batches, it throws away
the pages it pulled and reads them again later (HUB-05). Restoring the hub database from a backup keeps the old hub id,
so devices whose cache is ahead of the backup keep rows the hub no longer has (DS-07). Nothing stops a second desktop
copy opening the same hub database (DESK-10, fixed b3b87d620 with `tauri-plugin-single-instance`).

## Behaviour

- Clients stamp field times from the hub's clock offset learned at each pull, not the raw device clock, and show a
  hub rejection for a far future time.
- Each batch push applies its reply's changes as they come, so pulled pages are not discarded.
- A restore script deletes `meta.hub` so the restored hub gets a new id and every device drops its cache and pulls
  everything; `docs/assistant.md` names it. Done in 5c74770dc, which also carries the version counter on from the old database
  because the browser engine ignores the hub id.
- A second desktop app copy raises the first window instead of starting (single instance plugin). Done in b3b87d620.

## Acceptance criteria

1. A shared fixture case in `shared/fixtures/` for clock offset stamping, run by web and Android suites.
2. A unit test on the engine: a device whose clock is 10 minutes ahead loses to a later edit from a correct device.
3. A unit test on the engine: three queued batches with a pull in between apply every pulled change once.
4. A unit test on the hub: a database restored with the script gets a new hub id, and a device with a newer cache
   resets. Done: `assistant/deploy/restore.test.ts` (5c74770dc).
5. Opening the desktop app twice leaves one process (named check with `pgrep`). Fix in b3b87d620
   (`tauri-plugin-single-instance`). Not run: the installed app predates it, and the check needs a desktop rebuild,
   which waits for the owner (the `AgentView Local` certificate or `AGENTVIEW_ADHOC=1`).
6. `docs/assistant.md` describes the restore script and the clock rule.

## Non-goals

- Vector clocks or CRDTs.
- Android's offline store (Android spec).

## Touches

`web/src/hub/tasks/data/engine.ts` and its sync code, `assistant/src/core/sync.ts`, a restore script under
`assistant/deploy`, `app/src-tauri/src/lib.rs`.
