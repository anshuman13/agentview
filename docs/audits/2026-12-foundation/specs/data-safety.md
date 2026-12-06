# Data safety: shared stores and backups on every Mac

Covers DS-04, DS-05, DS-10, DS-11 and PROV-06 from [../data-safety.md](../data-safety.md) and
[../providers.md](../providers.md). DS-05 is under the frozen `server/src/agent/claude/sessions`; the others need more
than one commit.

## Problem

The API server and the agent host both rewrite `codex-chats.json`, pins, seen marks and `limits.json` with a lock that
only holds inside one process, so one side can drop the other's update (DS-04, PROV-06). Deleting a Codex chat skips
the bin and drops the thread entry even when the archive fails (DS-05). A Mac without the hub backs up nothing of its
own (DS-11), and on the hub a failed transcripts tarball is not retried that day (DS-10).

## Behaviour

- Each shared JSON store has one writer at a time across processes: an `O_EXCL` lock file next to the store, taken in
  `jsonFile.update`, with a stale lock timeout.
- `limits.json` marks go through the same locked update; the per-process copy is dropped in favour of the file.
- A deleted Codex chat goes to the bin like a Claude chat and is archived when it expires; a failed archive keeps the
  thread entry and shows the error.
- Every Mac writes a daily state and transcripts backup into `~/.agentview/backups`, kept by the same rules as pulled
  backups.
- The hub's backup job marks each daily file done on its own, so a failed tarball is retried on the next run.

## Acceptance criteria

1. A unit test runs two processes that each apply 200 updates to one `jsonFile` store; all 400 land.
2. A stale lock older than the timeout is taken over, shown by a unit test.
3. `markLimited` from two processes keeps both marks (unit test).
4. Deleting a Codex chat puts it in the bin; restoring it brings it back to the list (unit test).
5. A failed `codexArchive` keeps the thread entry and returns the error (unit test with a failing archive stub).
6. On a sandbox Mac with no hub, one backup run writes a dated state and transcripts file under
   `~/.agentview/backups` (named check in the sandbox).
7. A tar failure on the hub leaves that day's transcripts file missing and the next run writes it (script test with a
   failing `tar` stub).
8. `docs/features/` pages for the bin and backups describe the new behaviour.

## Non-goals

- Moving the stores into a database.
- Off-site backups or encryption.
- The jsonFile unreadable-file overwrite (DS-01), fixed in its own commit in this run.

## Touches

`shared/node/json.ts` and its callers' store files, `server/src/agent/claude/sessions/bin.ts`,
`server/src/agent/claude/accounts.ts`, `shared/workspace/backups.ts`, `assistant/deploy/backup.sh`.
