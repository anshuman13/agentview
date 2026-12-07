# Data safety: shared stores and backups on every Mac

Covers DS-04, DS-05, DS-10, DS-11 and PROV-06 from [../data-safety.md](../data-safety.md) and
[../providers.md](../providers.md). DS-05 is under the frozen `server/src/agent/claude/sessions`; the others need more
than one commit.

## Problem

The API server and the agent host both rewrite `codex-chats.json`, pins, seen marks and `limits.json` with a lock that
only holds inside one process, so one side can drop the other's update (DS-04, PROV-06). Deleting a Codex chat skips
the bin and drops the thread entry even when the archive fails (DS-05). A Mac without the hub backs up nothing of its
own (DS-11). DS-10 (a failed transcripts tarball not retried that day) is fixed in 6ed01b1e7.

## Behaviour

- Each shared JSON store has one writer at a time across processes: a lock file next to the store, taken in
  `jsonFile.update` and `clear`, stale when its pid is dead, waited on up to 5 s (DS-04, done; 50471294c tests it with
  two real processes).
- `limits.json` marks go through the same lock file. The per-process copy holds only marks whose write failed, each
  write changes one key (PROV-06, 6ed1362d2), and the read and write hold `limits.json.lock`, waiting up to 500 ms
  since the callers are sync (PROV-06, done; a561b1ba6 tests it with two real processes).
- A deleted Codex chat goes to the bin like a Claude chat and is archived when it expires; a failed archive keeps the
  thread entry and shows the error.
- Every Mac writes a daily state and transcripts backup into `~/.agentview/backups`, kept by the same rules as pulled
  backups (DS-11, done edfb2ba00: `backup.sh --local`, launch agent from `scripts/start.sh`).

## Acceptance criteria

1. A unit test runs two processes that each apply 200 updates to one `jsonFile` store; all 400 land. Done: 50471294c
   ("keeps every key when two real processes update one file" in `shared/node/json.test.ts`) spawns two `bun`
   processes on a temp file; all 400 keys land with no lock error and no `.lock` or `.takeover` file left, in about
   0.6 s. No fix was needed.
2. A stale lock older than the timeout is taken over, shown by a unit test. Done: 405bf65ee ("an old lock is stale
   even when its pid now belongs to a live process" in `shared/node/pidLock.test.ts`).
3. `markLimited` from two processes keeps both marks (unit test). Done: a561b1ba6 ("keeps both marks when two real
   processes mark at once" in `accounts.test.ts`) spawns two `bun` processes with a temp `HOME` that each mark their
   own account 50 times; `markLimited` now returns whether the mark reached the file, none of the 100 fell back to
   memory and both last marks are in `limits.json`, in about 1 s. No fix was needed; with no lock wait the test fails.
4. Deleting a Codex chat puts it in the bin; restoring it brings it back to the list (unit test).
5. A failed `codexArchive` keeps the thread entry and returns the error (unit test with a failing archive stub).
6. On a sandbox Mac with no hub, one backup run writes a dated state and transcripts file under
   `~/.agentview/backups` (named check in the sandbox; done: the `--local` case in `backup.test.ts`).
7. A tar failure on the hub leaves that day's transcripts file missing and the next run writes it (script test with a
   failing `tar` stub). Done: 6ed01b1e7 ("a failed transcripts tarball leaves no daily marker" in
   `assistant/deploy/backup.test.ts`, failing `tar` through an unreadable file rather than a stub).
8. `docs/features/` pages for the bin and backups describe the new behaviour.

## Non-goals

- Moving the stores into a database.
- Off-site backups or encryption.
- The jsonFile unreadable-file overwrite (DS-01), fixed in its own commit in this run.

## Touches

`shared/node/json.ts` and its callers' store files, `server/src/agent/claude/sessions/bin.ts`,
`server/src/agent/claude/accounts.ts`, `shared/workspace/backups.ts`, `assistant/deploy/backup.sh`.
