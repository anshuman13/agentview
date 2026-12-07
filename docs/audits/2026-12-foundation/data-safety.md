# Data safety findings

Scope: every delete, overwrite and migration of user data that the server, agent host, hub and backup job do. Read end
to end: the JSON state store (`shared/node/json.ts`) and every `jsonFile` user, the chat bin and transcript archive
(`server/src/agent/claude/sessions/bin.ts`, `pins.ts`), Codex thread bookkeeping (`server/src/agent/codex/threads.ts`),
the restore file (`server/src/host/persist.ts`, `restoreChats.ts`), settings (`server/src/settings.ts`,
`migrateSettings.ts`), the hub database schema and migrations (`assistant/src/core/db.ts`), sync merge
(`assistant/src/core/sync.ts`), the backup job (`assistant/deploy/backup.sh`), the backup routes and the laptop's backup
pull (`assistant/src/routes/backups.ts`, `server/src/integrations/backupPull.ts`, `shared/workspace/backups.ts`), travel
receipts, memory files, sketches, the usage database and file saves from the code pane. Left out: the Android and web
local caches (areas 5 and 4), build run state under `server/src/session/build` (frozen, read only for its stores), and
security of the file routes (area 8). Measurements used throwaway files in `/tmp`, never `~/.agentview`.

## What is backed up

The full backup job runs on the hub Mac (`assistant/deploy/README.md` installs its launchd plist there). Every other
Mac pulls the hub Mac's dated copies and, since DS-11, backs up its own state and transcripts with `backup.sh --local`.

| Data | Where it lives | Backed up | Kept | Can be lost |
| --- | --- | --- | --- | --- |
| Hub database (tasks, meetings, wiki, jobs) | hub Mac `~/.agentview/assistant/assistant.db` | hourly `VACUUM INTO` in `state-*.tgz`, daily `assistant-<date>.db`, pulled to laptops | hourly 24 h, daily 3 days on the hub; laptop 3 days plus one per ISO week for 8 weeks | up to 1 hour; all laptop copies after 56 days without a new backup (DS-03) |
| Other `*.db` (usage) | `~/.agentview/*.db` | hourly and daily, inside `state-*.tgz` | as above | up to 1 hour |
| JSON state (pins, bin, sections, summaries, settings, runs, codex chat list) | `~/.agentview/*.json` | in `state-*.tgz` on every Mac (`backup.sh --local` into `~/.agentview/backups` on a Mac without the hub, DS-11) | as above; laptop dated copies by `keepBackups` | up to 1 hour; on any Mac a file overwritten by DS-01 |
| Finance (`finance.json`, uploads, payslips, personal) | hub Mac `~/.agentview/finance` | in `state-*.tgz` | as above | up to 1 hour; whole file by DS-01 |
| Travel (`travel.json`, receipt files) | hub Mac `~/.agentview/travel` | daily `travel-<date>.tgz` only, not hourly | 3 days on the hub, 8 weeks on laptops | receipts added since the last daily copy when a trip is deleted (DS-08) |
| Claude and Codex transcripts, archived transcripts | `~/.claude*/projects`, `~/.codex/sessions`, `~/.agentview/transcripts` | daily `transcripts-<date>.tgz` on every Mac (DS-11) | 3 days on the hub, 8 weeks on laptops | up to a day; a day's copy when its tarball fails (DS-10) |
| Binned chats | transcript stays in place for 7 days, then gzipped to `~/.agentview/transcripts` | as transcripts | archive kept forever | Empty bin and purge delete at once, by design |
| Queued messages | in memory, `restore.json` on a clean exit | no | until the next start | all queued messages on a crash (DS-09) |
| Memory files, sketches, project files | the project folder | not by AgentView (git, if committed) | n/a | n/a |
| Browser profile, logs | `~/.agentview/chrome`, `logs` | excluded on purpose | n/a | n/a |

## Findings

### DS-01: a JSON store it cannot read or parse is overwritten with its empty default

- Status: `confirmed`, fixed fa49e8ba4; measured. A throwaway `pins.json` holding `["a","b","c"` (truncated) became `["d"]` after one
  `update`; the same happened when the file was readable but not readable by the process (mode 0200), and `update` did
  not throw.
- Harm: `data loss`. Every `jsonFile` store goes through this: pins, bin, seen, sections, summaries, codex chat list,
  added folders, finance, personal, travel, market, world, feature use, nested and spawned runs. Any read error counts
  (EACCES, EMFILE under many open watchers, EIO), not only a bad file.
- Frozen: no.
- Where: `shared/node/json.ts:35` (`readJson` returns the fallback on every error) and `shared/node/json.ts:50`
  (`update` writes `fn(fallback)` over the file).
- Reproduce: `writeFileSync(f, '["a","b","c"'); await jsonFile(f, []).update((l) => [...l, 'd'])`, then read `f`.
- Fix: return the fallback only for `ENOENT`; for any other read or parse error make `update` throw and leave the file,
  copying an unparseable file aside to `<file>.bad-<time>` so it can be recovered.
- Fixed: `fa49e8ba4`, test first in `shared/node/json.test.ts`.

### DS-02: an unreadable settings file is replaced by defaults on the next settings save

- Status: `confirmed`, fixed 2d9ad0c73; code read end to end.
- Harm: `data loss`. Owner, hub URL, account labels, allowWrite and domains reset to empty; `migrateSettings` does not
  run again because the file exists.
- Frozen: no.
- Where: `server/src/settings.ts:93` (`loadSettings` reads through `readJsonSync` with `{}` as fallback),
  `server/src/http/openRoutes.ts:435` (`saveSettings({ ...loadSettings(), ... })`).
- Reproduce: truncate `settings.json` in the sandbox, then `PUT` any setting from the settings page: the file is
  rewritten with only `EMPTY_SETTINGS` and the one field.
- Fix: same rule as DS-01 in `readJsonSync` for writers: refuse to save when the file exists but does not parse, and
  say so in the reply.
- Fixed: `2d9ad0c73`, test first in `server/src/http/macLabel.test.ts`.

### DS-03: a laptop deletes every pulled backup once the hub stops making new ones for 8 weeks

- Status: `confirmed`, fixed e597c24c1, 0b0af7b65, 29821f948, 3ea223000, 060874864 and 265b45030; measured. `keepBackups` on three `assistant-2026-10-0[5-7].db` copies at 2026-12-06 keeps 0 of
  3, and `pullBackups` unlinks everything not kept.
- Harm: `data loss`. The case that matters is the one backups are for: the hub's backup job broke (it exits on the
  first failing command under `set -e`) or the hub Mac died while still answering `/backups` with old files. The hub
  keeps its last copies (its `find -delete` runs only after a successful backup), but each laptop wipes its own.
- Frozen: no.
- Where: `shared/workspace/backups.ts:28` (anything older than 56 days is skipped before the weekly pick),
  `server/src/integrations/backupPull.ts:39`.
- Reproduce: `keepBackups([{ name: 'assistant-2026-10-05.db', size: 1, mtime: Date.parse('2026-10-05') }], Date.parse('2026-12-06'))`
  returns `[]`.
- Fix: always keep the newest copy of each kind whatever its age, and notify when the newest copy is over 2 days old.
  Fixed in e597c24c1 (newest copy kept) and 0b0af7b65 (`backupAgeWatch` in
  `backupPull.ts` posts "Backups are N days old" at most once a day after each pull, failed or not, while the newest
  `assistant-*` copy is over 2 days old). Follow-up 29821f948: the warned day
  is kept in `.age-warned` beside the copies, so a server restart no longer posts the notice again the same day.
  Follow-up 3ea223000: a pull first removes `.tmp` partial downloads over an hour old, which a
  server restart mid-download left in `~/.agentview/mini-backups` for good since `BACKUP_NAME` never matches them,
  and a pull started while one runs joins it instead of writing the same `.tmp` twice.
  Follow-up 060874864: with no `assistant-*` copy in the folder the watch used to return early, so a
  laptop whose pulls failed from the first run never got a notice; it now records its first check time in
  `.age-warned` and posts "No hub backups pulled" once 2 days have passed since then.
  Follow-up 265b45030: a pull stopped at the first file that failed or passed its 300 s limit, and the
  hub lists files in `readdirSync` order, so one stuck `transcripts-*` tarball (or a file the hub pruned between list
  and fetch) kept every `travel-*` copy from arriving while the `assistant-*` copy did and the age notice stayed
  silent; each file is now pulled in its own try and the pull rejects at the end naming every failed file.

### DS-04: two processes rewrite the same JSON files with only an in-process lock

- Status: `confirmed`, code read end to end (the race window was not measured). Fixed in 0376c7dcc: `jsonFile`
  `update` and `clear` hold `<file>.lock` (pid, taken with a hard link, dead pid is stale, `shared/node/pidLock.ts`
  shared with the host takeover) and wait up to 5 s for a live holder, then fail instead of writing unlocked.
  50471294c tests it across two real `bun` processes (own pid, own `held` map): 2 x 200 updates all land, no lock
  error, no lock or takeover file left, about 0.6 s. No fix was needed.
- Harm: `wrong result`. A lost update: a Codex chat noted by the host while the API server deletes another can drop the
  new entry or bring the deleted one back; the same holds for pins and seen, which `removeChat` changes from both
  processes.
- Frozen: no for the store; the callers in `server/src/agent/claude/sessions` are frozen.
- Where: `shared/node/json.ts:40` (the `serial` lock is per `jsonFile` call, per process);
  `server/src/agent/codex/threads.ts:17` (`noteThread`, called by the Codex driver in the host) and `:23`
  (`forgetThread`, called by `removeSession` from `server/src/http/openRoutes.ts:12` in the API server and from
  `server/src/host/chats.ts:13` in the host). `archiveOnClose.ts:26` and `automerge.ts:53` make a new store, so a new
  lock, on every call.
- Reproduce: in the sandbox, start a Codex chat and delete another Codex chat in the same second; the import graphs of
  `server/src/index.ts` and `server/src/host/main.ts` both reach `threads.ts`, `pins.ts` and `seen.ts`.
- Fix: make one process own each file (route API server writes through the host), or take an `O_EXCL` lock file next
  to the JSON file in `update`.

### DS-05: deleting a Codex chat skips the bin and ignores a failed archive

- Status: `confirmed`, code read end to end.
- Harm: `wrong result`. The chat leaves the list at once with no bin entry and no Restore; when the Codex
  `thread/archive` call fails the result is the same and nothing is shown. The rollout file stays in `~/.codex/sessions`.
- Frozen: yes.
- Where: `server/src/agent/claude/sessions/bin.ts:44` (`forgetThread` first, `codexArchive` result unused, then
  `{ purged: true }`); `server/src/agent/codex/transcripts.ts:78` maps any error to `false`.
- Reproduce: delete a Codex chat with `codex` not on `PATH` in the sandbox; the chat is gone and the bin is empty.
- Fix: put Codex chats in the bin like Claude chats and archive on expiry; keep the thread entry when archiving fails.
  Goes to the data safety theme spec.

### DS-06: the hub database ignores ASSISTANT_DIR while the backup job and backup routes honour it

- Status: `confirmed`, fixed 7539d2272; code read end to end. Latent: the hub's plist does not set `ASSISTANT_DIR` today.
- Harm: `data loss`. With `ASSISTANT_DIR` set, `backup.sh` runs `sqlite3 "$ASSISTANT_DIR/assistant.db" "VACUUM INTO ..."`,
  and the sqlite3 shell creates a missing database, so every backup would silently be an empty database while the hub
  writes to `~/.agentview/assistant`.
- Frozen: no.
- Where: `assistant/src/core/db.ts:7`, against `assistant/deploy/backup.sh:7` and `:19` and
  `assistant/src/routes/backups.ts:7`. Task 1 found the same split.
- Reproduce: read the three lines; `sqlite3 /tmp/none.db "VACUUM INTO '/tmp/out.db'"` exits 0, creating an empty `none.db` and a 4096 byte `out.db` (checked).
- Fix: derive `DB_DIR` from `ASSISTANT_DIR` like the routes, and make `backup.sh` fail when the database file is
  missing.
- Fixed: `7539d2272`, test first in `assistant/src/core/db.test.ts`.

### DS-07: restoring the hub database from a backup can leave devices missing rows

- Status: `fixed 5c74770dc` (confirmed, code read end to end).
- Harm: `wrong result`. A restore keeps the backup's `meta.hub` id and rolls `meta.version` back. A device whose saved
  version is still at or below the restored hub's new head after new writes is not reset, so it never pulls rows
  written in the new timeline between the backup's head and its saved version, and the hub never sees the device's
  rows it already pushed. There is no written restore procedure.
- Frozen: no.
- Where: `assistant/src/core/sync.ts:252` (reset only when `since > head`), `assistant/src/core/db.ts:204` (hub id kept
  in the database itself).
- Reproduce: hub at version 1000, restore a backup at 900, write 60 rows (head 960); a device saved at 950 asks for
  `since=950` and receives only 951 to 960.
- Fix: give the hub a new `meta.hub` id whenever it opens a database restored from backup (a restore script that
  deletes the key, documented in `docs/assistant.md`), so every device drops its cache and pulls everything.
- Done: `assistant/deploy/restore.sh <backup.db>` refuses while the hub answers, moves the old database
  and its `-wal`/`-shm` aside, deletes `meta.hub` (the phone, which reads the id, drops its cache) and carries
  `meta.version` on from the old database, because the browser client (frozen `web/src/hub`) ignores the id and keeps
  its saved version. `assistant/deploy/restore.test.ts`: backup at 900, live at 950, restore, 60 writes; the new id
  differs, a pull from 0 returns all 960 rows and a pull from `since=950` returns all 60 new ones. Left: the browser
  keeps rows from the lost 901 to 950 stretch that the hub no longer has, until its cache is cleared.

### DS-08: deleting a trip deletes its receipt files at once

- Status: `confirmed`, fixed 7569add67; code read end to end.
- Harm: `data loss`. Receipt files are removed with no undo; travel is backed up once a day, so receipts added since
  the last daily copy are gone.
- Frozen: no for the server code; the travel page that calls it is frozen.
- Where: `server/src/integrations/travel.ts:105` and `:118`.
- Reproduce: in the sandbox, add a trip and a receipt, `DELETE` the trip, list `travel/files`.
- Fix: move the files to a `travel/trash` folder kept 7 days, as the chat bin does.
- Fixed: `7569add67`, test first in `server/src/integrations/travel.test.ts`.

### DS-09: queued messages are lost when the host crashes

- Status: `confirmed`, fixed a515d87dd; code read end to end. The comment at the save says this is deliberate.
- Harm: `data loss`. Messages typed while a turn runs exist only in memory until a clean exit writes `restore.json`;
  the crash save drops them.
- Frozen: no.
- Where: `server/src/host/persist.ts:46` (`saveSoon` writes `crashSaved` chats without `queued`), against `:32`.
- Reproduce: in the sandbox, queue a message behind a running turn, `kill -9` the host, start again: the message is
  gone.
- Fix: write queued messages in the crash save too and show them back as drafts rather than sending them.
- Fixed: `a515d87dd`, test first in `server/src/host/restore.test.ts`.

### DS-10: a failed transcripts tarball is not retried that day

- Status: `fixed 6ed01b1e7`. Reproduced in a sandbox `HOME` with one unreadable file under `.claude/projects`: the
  first run failed in the transcripts tar with `state-<date>.tgz` already written, so the next run skipped the day. The
  state tarball is now written last as the day's marker; `backup.test.ts` covers the retry and failed before the fix.
- Harm: `data loss`. The daily copy is written only when `state-<date>.tgz` is missing; it is written before the
  transcripts tarball, so if that tar fails, later hourly runs skip the whole daily block and the day has no transcripts
  copy.
- Frozen: no.
- Where: `assistant/deploy/backup.sh:39`, `:46` and `:51`.
- Reproduce: make one file under `~/.claude/projects` unreadable in a sandbox `HOME` and run `backup.sh` twice.
- Fix: key the daily block on each file of the day separately, or write the state tarball last.

### DS-11: nothing on a Mac without the hub is backed up

- Status: `fixed edfb2ba00`. `backup.sh --local` skips the hub database and writes to `~/.agentview/backups`, pruned by
  `keepBackups` (`assistant/deploy/prune.ts`); `scripts/start.sh` installs its hourly launch agent
  `no.pradhan.agentview.backup` on a Mac without the hub plist. The new `backup.test.ts` case (sandbox `HOME`, no hub
  database) failed first. Was: `confirmed`, code read (`assistant/deploy/README.md` installs the backup plist on the hub Mac only;
  `backupPull.ts` only copies down). Follow-up 28bcae6f6: under `set -e` a failed `tar` or `cp` left its
  `.tmp` behind, and no later day's name, the `-mtime +2` find, `prune.ts` nor `BACKUP_NAME` ever matched it, so each
  failed day kept a transcripts-sized file on the hub and on `--local` Macs. Each run now first deletes `.tmp` files over
  an hour old in `backups` and `quarter`; the new `backup.test.ts` case (a two-hour-old and a fresh `.tmp`) failed first.
  Follow-up 841847a76: a failing `backup.sh --local` (full disk, a moved repo path in the plist, a
  `sqlite3` error) wrote only to `~/.agentview/logs/backup.log`, and the age watch looked only at pulled hub copies, so a
  laptop's own backups could stop for weeks unseen. `backupAgeWatch` now takes the file prefix and titles, and
  `startBackupPull` also runs it over `~/.agentview/backups` by the newest `state-*.tgz` ("Mac backups are N days old",
  "No Mac backups made"); the new `backupPull.test.ts` cases (3 days old, 1 day old, empty folder) failed first.
  Follow-up 32e8c674a: a missing `~/.agentview/backups` (the backup agent never ran, or `start.sh`
  skipped it without `bun`) made the watch return silently forever. A missing folder now counts as no copy yet and is
  made, so the first check mark is written and "No Mac backups made" follows; the new test case failed first.
  Follow-up f9c96450d: `startBackupPull` returned at once on the hub Mac, and nothing in the hub watched
  `~/.agentview/assistant/backups`, so a one-Mac setup never heard of a failing `backup.sh`. The hub Mac now runs the
  same `state-*.tgz` age watch over its own backups every hour (`backupChecks`); the new test case failed first.
  Follow-up 6b96a3912: the server took any Mac whose `hubBase()` host was `localhost` for the hub Mac,
  and `hubBase()` falls back to localhost when no `hubUrl` is set, so a fresh laptop watched (and created) a hub
  backups folder and posted a false "No Mac backups made" while its own backups went unwatched. `startBackupPull` now
  asks `hubRunsHere()` (`assistant.ts`), the launch agent plist test `scripts/start.sh` uses; the new test case failed
  first.
  Follow-up ec70c9642: with no hub launch agent, no `hubUrl` and no `ASSISTANT_HUB`, `hubBase()` falls
  back to a localhost where nothing listens, so after 6b96a3912 such a laptop logged a failed pull every hour and
  posted a false "No hub backups pulled" 2 days later. `startBackupPull` now asks `hubWhere()` each run and, when no
  hub is configured (`hubConfigured()` in `assistant.ts`), skips the pull and the hub copy watch and watches only its
  own backups; the new test case failed first.
- Harm: `data loss`. A laptop's own transcripts, pins, bin, sections, settings and Codex chat list have no copy.
- Frozen: no.
- Where: `assistant/deploy/backup.sh:1`, `server/src/integrations/backupPull.ts:65`.
- Reproduce: on a laptop, list `~/.agentview/mini-backups`: only the hub Mac's files.
- Fix: run the state and transcripts part of `backup.sh` on every Mac into `~/.agentview/backups`, or send them to the
  hub. Goes to the data safety theme spec.

### DS-12: a lock file left by a crash blocks its store when the pid is reused

- Status: `fixed 405bf65ee`. `shared/node/pidLock.test.ts` failed first: an old lock whose pid answered alive, and a lock
  holding this process's own pid that nothing here held, were both refused. A lock is now also stale when it is older
  than 30 s by mtime (no caller holds one longer) or holds our own pid while this process does not hold it.
- Harm: `wrong result`. A `<store>.lock` left by a SIGKILL or power loss was stale only when its pid was dead. After a
  reboot launchd starts the same jobs in the same order, so the server or host can get that very pid back; then every
  `jsonFile` update of that store (pins, bin, seen, threads) and every `limits.json` mark waited and failed with
  `is locked by another process` until someone deleted the file.
- Frozen: no.
- Where: `shared/node/pidLock.ts`, used by `shared/node/json.ts:74` and `server/src/agent/claude/accounts.ts:77`.
- Reproduce: write a lock file holding a live pid with an mtime a minute old, then run any update of that store.
- Fix: the mtime bound and the own-pid check above. The read, unlink, take race between two takers is DS-13.

### DS-13: two takers of one stale lock can both win

- Status: `fixed a0a792e3c`, remainder `fixed f3e5f6b39`, guard stall `fixed 03be84040`. The first race test in `shared/node/pidLock.test.ts` failed
  first: a hook ran B's whole takeover after A read the dead pid, and both `lock()` calls returned true. a0a792e3c
  renamed the lock aside and linked a fresh one back; the three-taker test (C links a lock the moment A moves the file)
  then failed with two winners. f3e5f6b39 drops the rename: only the taker holding the O_EXCL `<file>.takeover` guard
  judges and removes a stale lock, and a guard older than 5 s is removed as abandoned.
- Harm: `wrong result`. `lock()` read the pid, then unlinked, then took. When A and B both read the same dead pid, B
  could unlink and take, then A unlinked B's fresh lock and took: both held it and DS-04's lost update came back.
- Frozen: no.
- Where: `shared/node/pidLock.ts` `lock()`.
- Reproduce: the two- and three-taker race tests (the `afterRead` hook and a `renameSync`/`unlinkSync` spy).
- Fix: the takeover guard, above. Under the guard nobody else removes the lock, so the file removed is the one judged
  stale, and any taker may link a new lock once it is gone: the link decides the single winner. A taker stalled over
  5 s inside the guard (laptop sleep) could lose it to C, then unlink C's fresh lock and take too; 03be84040 makes it
  recheck, just before the unlink, that the guard still holds its token and the lock its content and inode, and give
  up otherwise. The test ages A's guard in the `afterRead` hook and runs C's whole `lock()`; it failed first with two
  winners. `unlock()` now also drops this taker's `held` entry when the lock was taken over (`held` maps the file to
  the token, so a lock with our pid but another token is judged stale). Left: the recheck and the unlink are still two
  calls, so a stall in that gap alone could still race; no caller has shown it.

### DS-14: a holder that outlives the stale age deletes its successor's lock

- Status: `fixed 202f535b6`. The new test in `shared/node/pidLock.test.ts` failed first: A took the lock, it aged
  past 30 s, B took it over, and A's `unlock()` deleted B's lock. Each take now writes the pid and a random token, and
  `unlock()` removes the file only if it still holds that token (and leaves the `held` set alone otherwise).
- Harm: `wrong result`. `unlock()` unlinked the lock whatever it held. A holder that ran past `STALE_LOCK_MS` (a large
  `emptyBin` or `listBin` update inside `jsonFile.update`, or a process stopped by sleep or `kill -STOP`) lost the lock
  to B, then deleted B's lock on unlock, so C got in beside B and one update was lost.
- Frozen: no (the long holders live in the frozen `server/src/agent/claude/sessions/bin.ts`; the fix is in the lock).
- Where: `shared/node/pidLock.ts` `unlock()`.
- Reproduce: the takeover test (age the lock with `utimes`, take it over, unlock the first holder).
- Fix: the token check above. The read and unlink in `unlock()` are two calls, so a takeover landing between them still
  loses its lock; that needs the holder to finish at the very moment its 30 s lock is taken over.

## Checked and fine

- Atomic writes: `writeJson` and `writeJsonSync` write a temp file and rename; memory files and backup pulls do the
  same.
- Hub migrations only add tables, columns and indexes; the FTS tables they drop are external-content indexes rebuilt
  from their tables. The usage database drops only the retired `steps` and `turns` tables.
- Sync deletes are soft (`deleted` with its own field time); nothing purges rows.
- Bin expiry archives transcripts (gzip written before the original is removed) rather than deleting them.
- Code pane saves refuse a file changed on disk since it was read unless forced.
- The restore file keeps chats that failed to reopen (`hub.unrestored`) for the next start.

## Rules for every finding

- Ids run `DS-01`, `DS-02` and are never reused.
- No secret values, work names, channels, addresses or private data. A secret found in a file is named by its key and
  path only.
