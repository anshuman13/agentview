# Hub findings

Scope: read end to end, the hub's sync merge and paging (`assistant/src/core/sync.ts`, `core/db.ts`,
`routes/sync.ts`, `routes/http.ts`, `server.ts`), the access check in front of every route, the scan runner,
scheduler and stall watch (`core/scan.ts`, `core/once.ts`, `core/time.ts`, `routes/scan.ts`), the auto close the
scans write through (`core/autoClose.ts`), the hub backups route, the AgentView server's mirror and proxy of the hub
(`server/src/integrations/assistant.ts`), the client sync loop and merge the web, desktop and phone share
(`web/src/hub/tasks/data/engine.ts` `runSync`, `web/src/hub/data/sync.ts` `mergeIncoming`, both frozen), and the
desktop window's hub key handling (`app/src-tauri/src/assistant.rs` `hub_key`). Left out: the Slack, Gmail and jobs
code (frozen; only their calls into `autoClose` were followed), the Android twin of the client merge (area 5), and
the hub's attack surface (area 8). Already written up and not repeated: DS-06 (the hub database ignores
`ASSISTANT_DIR`) and DS-07 (a restore from backup keeps the hub id). One script ran the hub's merge against an
in-memory database from `/tmp`; nothing touched the live hub, its database or `~/.agentview`.

## Findings

### HUB-01: a device clock that runs ahead wins every field it touches, and any future time is accepted

- Status: `confirmed`, fixed 445a628ce; code read end to end and run against an in-memory database.
- Harm: `wrong result`. Field times come from the device that made the edit. The hub keeps a field only when the
  incoming time is greater than the stored one, so an edit from a phone whose clock is an hour fast blocks every real
  edit to that field for the next hour, and the hub's own writes (auto close, scans) lose too. A time far in the
  future (one bad client, or a clock set to the wrong year) locks the field for good: nothing can change it again.
- Frozen: no for the hub side; the client side that stamps times is frozen.
- Where: `assistant/src/core/sync.ts:50` (only `Number.isFinite` is checked), `assistant/src/core/sync.ts:118`.
- Reproduce: `applyChanges` with `updated_at: now + 1 h` then `now + 1 s` gives `applied 0` and keeps the first
  title; `updated_at: 1e300` is stored as `{"title":1e+300}`.
- Fix: clamp each incoming field time (and `updated_at`) to the hub's `Date.now()` plus a small allowance, and reject
  the change when it is further ahead, with the reason in `rejected` so the device sees it.
- Fixed: `445a628ce` on the hub side, test first in `assistant/src/core/sync.test.ts`; the client half is frozen (specs/hub-sync.md).

### HUB-02: an auto close replaces the task's whole text, so a note typed offline is lost

- Status: `confirmed`, fixed 837558a13; code read end to end (scan to `closeChange`, to `applyChanges`, to the client's
  `mergeIncoming`) and run against an in-memory database.
- Harm: `data loss`. `closeChange` writes `text` as the text the hub had plus the close note, stamped with the hub's
  time. A note the user typed on a phone that was offline (stamped earlier) arrives after it, is older than the hub's
  field time, and is dropped by the hub; the phone then takes the hub's text over its own. The user's words are gone
  with no conflict shown.
- Frozen: no (`autoClose.ts` is shared by the frozen scans but is itself outside the frozen list).
- Where: `assistant/src/core/autoClose.ts:43`, called from `assistant/src/jobs/doneCheck.ts:86` and the Slack and
  Gmail scans.
- Reproduce: run from `/tmp` against an in-memory database: store a task, apply `closeChange` at `t2`, then a text
  change stamped `t1 < t2`: `applied 0`, and the text holds only the old text and the close note.
- Fix: keep the close note out of `text` (a `closed_note` column, or the existing tags plus a reason field), so the
  close and the user's edit touch different fields.
- Fixed: `837558a13`, test first in `assistant/src/core/autoClose.test.ts`.

### HUB-03: the server's mirror of the hub never notices a different hub and keeps stale rows

- Status: `confirmed`, fixed 132843cbe; code read end to end.
- Harm: `wrong result`. The mirror the server's chat tools read keeps a `since` version and ignores the `hub` id that
  every hub reply carries. When the hub database is replaced by one whose version is already past the mirror's
  `since` (a restore, a move to another Mac, DS-07), the mirror skips every row up to that version and keeps rows the
  new hub never had, until the server restarts.
- Frozen: no.
- Where: `server/src/integrations/assistant.ts:91` (`since`), `:135` (`applyPage`), `:140` (`pull`).
- Reproduce: unit test with a fake fetch: pull from hub A to version 50, then answer as hub B with rows at versions
  1 to 80 and `since > head` false: rows 1 to 50 never arrive.
- Fix: remember the hub id from the first reply and, when it changes, clear `rows` and pull again from 0, as the
  clients already do.
- Fixed: `132843cbe`, test first in `server/src/integrations/assistant.test.ts`.

### HUB-04: the hub database module creates the live hub folder even when given another file

- Status: `confirmed`, fixed 3a5edea71; code read.
- Harm: `cosmetic`. `openDb(file)` always creates `~/.agentview/assistant` (the folder of the default path), not the
  folder of `file`. A test or script that opens a temp database writes into the real home, and a temp path whose
  folder does not exist fails to open.
- Frozen: no.
- Where: `assistant/src/core/db.ts:185`
- Reproduce: with `HOME` set to a temp dir, `openDb('/tmp/.../nope/y.db')` fails with `unable to open database
  file` and leaves `$HOME/.agentview/assistant` behind (run from `/tmp`).
- Fix: fixed 3a5edea71. `openDb` creates `path.dirname(file)`; `assistant/src/core/db.test.ts` opens a database
  under a missing temp folder and checks the hub folder under the test `HOME` stays absent (failed first).

### HUB-05: pushing a large batch discards the pulled pages and re-reads them later

- Status: `suspicion` for the cost; the code path is confirmed.
- Harm: `slow`. While a device still has queued batches, each hub reply (up to 1000 rows) is dropped and `since`
  does not move, so a device that comes back with many edits pulls the same rows once per batch.
- Frozen: yes (`web/src/hub/tasks/data/engine.ts`, under `web/src/hub`).
- Where: `web/src/hub/tasks/data/engine.ts` (`if (queue.length) continue;` in `runSync`)
- Reproduce: not measured; count requests while syncing 2000 dirty rows against the sandbox hub.
- Fix: push all batches with `since` set to the current hub head, or apply each reply's changes as they come.

### HUB-06: the backups route answers 500 on a hub with no backups folder yet

- Status: `confirmed`, fixed e84c60920; code read.
- Harm: `cosmetic`. `readdirSync` throws when `backups` does not exist (a new hub before its first nightly backup),
  the route catch turns it into `internal error`, and the other Macs' backup pull logs a failure instead of "none
  yet".
- Frozen: no.
- Where: `assistant/src/routes/backups.ts:10`
- Reproduce: start the sandbox hub (`scripts/audit/sandbox.sh --hub`) and `GET /backups`.
- Fix: fixed e84c60920. `backupFiles` returns an empty list when the folder is missing;
  `assistant/src/routes/backups.test.ts` lists a temp dir with no `backups` (failed first).

### HUB-07: the server's hub mirror loops forever after a restore that lowers the hub's head

- Status: `confirmed`, fixed 3d6319edf; unit test (`server/src/integrations/assistant.test.ts`, failed first).
- Harm: `wrong result`. The mirror kept `since = Math.max(since, r.version)`. A hub restored from backup with the same
  hub id (DS-07) and a lower head answers a `since` above its head from 0, one page of 1000 versions at a time; the
  mirror kept its old `since`, asked for the same first page again and never finished, and every `hubRows` caller
  waited on the shared `syncing` promise.
- Frozen: no.
- Where: `server/src/integrations/assistant.ts` (`applyPage`, `pull`)
- Fix: fixed. A reply below the asked version clears the mirror and takes the reply's version, and a page with
  `hasMore` that does not advance throws, as `web/src/hub/tasks/data/engine.ts` does.

### HUB-08: the server ignores the hubUrl setting wherever a hub database is left

- Status: `confirmed`, fixed 3c627cddc; sandbox `HOME` with an empty `.agentview/assistant/assistant.db` and `hubUrl` set to another
  Mac: `/api/assistant/debug` fetched `http://localhost:7790/debug`. Unit test in
  `server/src/integrations/assistant.test.ts` failed first.
- Harm: `wrong result`. `HUB` was fixed at import and chose localhost whenever the hub database existed, so a Mac
  where the hub ran once talked to a dead port forever, and a changed `hubUrl` needed a server restart.
- Frozen: no.
- Where: `server/src/integrations/assistant.ts` (`hubBase`), its callers in `finance.ts`, `selfUpdate.ts`,
  `backupPull.ts`.
- Fix: fixed. `hubBase()` is read per call: `ASSISTANT_HUB`, then localhost when the hub's launch agent
  (`~/Library/LaunchAgents/no.pradhan.assistant.plist`) is installed, then `hubUrl`, then localhost. The hub Mac
  keeps localhost because its `hubUrl` holds the address phones use.

### HUB-09: a locked hub database stalls every device, then answers 500, which no client retries

- Status: `confirmed`, fixed eacefe159; unit test (`assistant/src/routes/sync.test.ts` holds `BEGIN IMMEDIATE` from a second
  connection, failed first with 500); the 5 s stall itself was not measured.
- Harm: `slow`. The hub runs sqlite synchronously on its one thread with `busy_timeout = 5000`, so while another
  process holds the write lock (a hand-opened `sqlite3` shell, a second hub during `launchctl kickstart`) every
  request waits up to 5 s. The timeout then becomes a 500 `internal error`, and the web and Android clients retry
  quietly only on 0, 502, 503 and 504, so the user sees a sync error until the next poll.
- Frozen: no for the hub side; the clients' retry lists are under frozen `web/src/hub/` and `nativeapp/codex/`.
- Where: `assistant/src/core/db.ts:191`, `assistant/src/routes/http.ts:54` (`fail`), `web/src/hub/data/hubFetch.ts:21`,
  `android/.../codex/CodexStore.kt:105`.
- Fixed: `fail` answers 503 `database busy` for `SQLITE_BUSY`, so clients retry quietly; `docs/assistant.md` says
  tools outside the hub open the live file read only. The up to 5 s wait per request stays.

### HUB-10: the server's own hub calls fail on a locked hub instead of retrying

- Status: `confirmed`, fixed 000c440f8; unit tests in `server/src/integrations/assistant.test.ts` with a fetch that answers 503 then
  200 for a pull, a get and a push failed first.
- Harm: `wrong result`. After HUB-09 a locked hub answers 503, but `pull` (`hubRows`), `hubGet` and `hubPush`
  threw on the first non-ok reply, so an agent's task tools, the build-to-card link and Find in calendar failed
  while another process held the write lock.
- Frozen: no.
- Where: `server/src/integrations/assistant.ts` (`pull`, `hubGet`, `hubPush`); callers in
  `server/src/agent/tools/data.ts`, `server/src/board/link.ts`, `server/src/integrations/travel.ts`.
- Fix: fixed. One helper, `hubFetch`, tries a 503 again after 100, 300 and 900 ms, then returns the reply. A repeated
  push is safe: a 503 wrote nothing (the merge runs in one transaction) and `mergeChange` in
  `assistant/src/core/sync.ts` only takes a field whose time is newer than the stored one.

### HUB-11: a merged PR's shipped note is lost when the hub database is locked

- Status: `confirmed`, fixed d1b529322; a unit test in `server/src/integrations/assistant.test.ts` with a fetch that answers 503 then
  200 for `hubShipped` failed first.
- Harm: `data loss`. HUB-10 left `hubShipped` on a plain `fetch`. The auto merge `shipped` hook in
  `server/src/index.ts` posts it once per merged PR and only logs a failure, so a 503 dropped the PR from the wiki
  updates, the task context and the done check for good.
- Frozen: no.
- Where: `server/src/integrations/assistant.ts` (`hubShipped`).
- Fix: fixed. `hubShipped` goes through `hubFetch`. A repeat cannot write twice: `saveShippedPr` in
  `assistant/src/wiki/wikiUpdates.ts` skips a profile and url it already holds. `hubLearn` is retried on the next
  pass and `hubUsed` is best effort, so both stay as they are.

## Checked and found sound

- Paging: versions are unique across tables and each page ends at exactly the limit-th version after `since`, so a
  page never splits a version and `hasMore` is right (`sync.ts:250`).
- A device ahead of the hub (`since > head`) gets every row from 0 (`sync.ts:220`, `:253`).
- Hub writes cannot interleave: every merge runs in one synchronous `db.transaction`, and `nextVersion` bumps the
  counter inside it.
- Field names and tables are checked against `TABLES` before they reach SQL, so a change cannot inject a column.
- One bad change does not block a batch: `applyValid` returns it in `rejected`, and the client parks a row after
  repeated rejections instead of retrying forever.
- Client clean up after a push matches on `updated_at` and `field_times`, so an edit made during the sync stays dirty.
- Database locked: the hub is the only writer (`backup.sh` uses `VACUUM INTO`, a reader under WAL), and
  `busy_timeout` is 5 s, so a locked database is not a normal case.
- Hub down: the server proxy answers 502 with "Assistant hub unreachable" and a time limit per route; the mirror
  keeps its last rows.
- Scans: `once` joins a second call to a running scan, `loop` skips a tick while the last one runs, and failures back
  off at 2, 5 and 10 minutes inside work hours.
- Key handling: `hub_key` only creates a key on a definite "not found", never after a failed or timed-out Keychain
  read, and deletes the old key file only after the Keychain returns the same key; an unreadable database is moved
  aside, not deleted.
