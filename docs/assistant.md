# Assistant

A personal assistant for the phone: a task tracker fed by Slack, meetings, mail and Linear, personal meeting notes,
and a scheduler that runs jobs. It must open instantly on the phone, work offline, keep data on my own devices and
cost nothing per month.

## Layout

| Device | Role |
| --- | --- |
| Mac mini | Hub: the main SQLite database, the sync API and the scheduler, running as launchd services |
| Phone | Full local copy in SQLite, the Assistant screen, voice capture transcribed on the phone |
| Laptop | Client like the phone, keeping its copy in the browser's IndexedDB, plus copies of the mini's backups (database and Travel files) |

Devices reach the mini over NetBird. The phone reads and writes its own copy and syncs when the mini is reachable,
so a power cut, an outage or a reboot at home only pauses scans and sync.

## Stack

- Bun with `bun:sqlite`, one database file, in the `assistant/` workspace of this repo
- Sync: every row carries a version; clients push their changes and pull "changes since N"; last edit wins per field
  (an edit is always timed after the value it replaces, so a device with a slow clock still wins, and the hub caps a device's times at its own clock, so one that runs ahead
  does not lock a field). A device whose
  saved version is past the hub's, as after a restore from backup, pulls everything again, and so does the phone app
  when an update adds a synced table. The browser saves its version only together with the rows of that pull
- Backups: every hour `assistant/deploy/backup.sh` snapshots all AgentView data (every database via `VACUUM INTO`, a reader under WAL; the hub database lives in `$ASSISTANT_DIR`, default `~/.agentview/assistant`, and a missing one stops the run; the JSON state in `~/.agentview`, minus the Chrome profile, logs and `claude-ref`) into `~/.agentview/assistant/backups/quarter`, kept 24 hours. The first run of each day also writes the dated hub database, a tarball of `~/.agentview/travel`, a full `state-<date>.tgz` and a `transcripts-<date>.tgz` of every `~/.claude*/projects`, `~/.codex/sessions`, `~/.agentview-last.json` and the archived `~/.agentview/transcripts` (which the state tarballs skip), with `state-<date>.tgz` written last as the day's marker so a failed tarball is retried on the next hourly run, and each run first deletes `.tmp` files over an hour old that a failed `tar` or `cp` left in `backups` or `quarter`; both state tarballs hold `~/.agentview/finance` (`finance.json`, `uploads/`, `market.json`, `world.json`, `history/`, `personal.json` and `payslips/`; finance data lives only on the mini), kept 3 days in `~/.agentview/assistant/backups`. A Mac without the hub also backs up its own data: `scripts/start.sh` installs the `no.pradhan.agentview.backup` launch agent there (when `~/Library/LaunchAgents/no.pradhan.assistant.plist` is missing), which runs `backup.sh --local` every hour: the same hourly snapshot and daily `state-<date>.tgz` and `transcripts-<date>.tgz` (and `travel-<date>.tgz` if `~/.agentview/travel` exists), without the hub database, into `~/.agentview/backups`, logged to `~/.agentview/logs/backup.log`, with the dated copies kept by `keepBackups` (`assistant/deploy/prune.ts`). The AgentView server on any Mac without the hub that has one configured (`hubUrl` or `ASSISTANT_HUB`) checks the hub every hour (`GET /backups`, `GET /backups/file`) and copies new ones to `~/.agentview/mini-backups`, so the laptop catches up whenever it is awake. A pull first removes `.tmp` partial downloads over an hour old (left by a restart mid-download) and never runs beside another pull; each file is fetched on its own, so one that fails or times out does not stop the rest, and the pull then logs every failed name. The laptop keeps every copy 3 days and the newest copy of each kind per ISO week for 8 weeks (`keepBackups`), and runs `PRAGMA integrity_check` on each newly pulled hub database, with a notification if it fails. After every pull, failed or not, it checks the newest pulled hub database and posts "Hub backups are N days old" at most once a day while that copy is over 2 days old; with no copy at all it posts "No hub backups pulled" once 2 days have passed since its first check (kept in `.age-warned`), so a broken hub backup job or an unreachable hub does not go unseen. The same check runs over the Mac's own `~/.agentview/backups`, by the newest `state-*.tgz` (with its own `.age-warned` there): "Mac backups are N days old", or "No Mac backups made" when none has appeared 2 days after the first check (a missing folder is created and counts as empty), since a failing `backup.sh --local` writes only to its log. The hub Mac (the Mac with `~/Library/LaunchAgents/no.pradhan.assistant.plist`, the same test `scripts/start.sh` uses, not the `hubUrl` host) pulls nothing but runs the same hourly check over its own `~/.agentview/assistant/backups`, so a failing `backup.sh` is seen on a one-Mac setup too. A Mac with no hub configured pulls nothing and watches only its own `~/.agentview/backups`, so it never posts "No hub backups pulled" for a hub that was never set up. No Time Machine.
- Restore: stop the hub (`launchctl bootout gui/$(id -u) no.pradhan.assistant`), run `assistant/deploy/restore.sh <backup.db>` with a daily `assistant-<date>.db` or the `databases/assistant.sqlite` from a state tarball, then load the hub again. The script refuses while the hub answers on its port, checks the backup with `PRAGMA integrity_check`, moves the old database and its `-wal`/`-shm` aside as `assistant.db.before-restore-<time>`, deletes the `hub` meta key so the hub mints a new id (the phone drops its cache and pulls everything) and carries the version counter on from the old database, so the browser, which keeps its saved version, still gets every row written after the restore.
- Database lock: the hub is the only writer of its database. Anything else (a `sqlite3` shell, a script) opens the live file read only (`sqlite3 -readonly`); a writer holding the lock past the 5 s `busy_timeout` makes every request answer 503 `database busy`, which the clients retry quietly.

## Profiles and accounts

Everything shows in one merged view; each row has a `profile` (work or personal) shown as a tag and usable as a filter.

Collection stays per account. claude.ai connectors belong to the Claude account, so the account picks the connectors:

| Profile | Claude account | Connectors |
| --- | --- | --- |
| work | work account | Slack, Gmail, Calendar, Drive, Linear |
| personal | personal account | Gmail, Calendar, Drive |

Each profile has its own Claude config folder on the mini (nothing linked to `~/.claude`) and its own MCP list.
Jobs are pinned to their account with no fallback: at a usage limit they wait and retry. A job runs on its profile's account
unless its page picked one (the jobs `account` column: `main`, `alt` or `alt2`); a repo job sends the picked account to
`/api/jobs/start`, whose chat switches to it before the first prompt. Questions that need both
sides run on the personal account.
Before a Claude call, and before a job or scan is skipped for a limit, the hub checks the limit mark against live
usage the same way chats do (see [features/models.md](features/models.md#personal-and-work-claude-accounts)).

## Data

| Table | Contents |
| --- | --- |
| items | Tasks, notes, captures, meeting notes, Slack and mail snippets: title, text, source link, people, time, status |
| facts | Memory and wiki claims: one-sentence statements with their sources, page and heading; a contradicting fact supersedes the old one, and a claim can be contested |
| pages | Wiki pages grouped in sections |
| meetings | Calendar meetings with my notes, the summary and decisions |
| shipped_prs | Pull requests the server's auto-merge merged, with repo, URL and time; hub only, kept 14 days, one row per URL, read by the wiki update pass |
| slack_decisions | Decisions the Slack scan saw in watched channels, with channel, permalink and time; hub only, kept 14 days, read by the wiki update pass |
| transcripts | The Gemini transcript text of each summarized meeting, kept on the hub only (not synced; the apps search it and read it through the hub) |
| actions | Proposed Slack messages and Linear issues from a meeting; synced but unused, since meeting actions are items with `meeting_id` |
| jobs, runs | Scheduled jobs (one with a `repo` starts a worktree chat on the AgentView server instead of running here, see autopilot.md) and their run history; a job with Only push when it found something on sends no push for a reply starting with `NOTHING NEW`; a day after a job is deleted its runs are deleted too |
| chats | Slack channels and DMs the scan read, each with a running summary |
| briefs | Morning briefs (kind `morning`, title line in `text` whose "N need you" counts what waits on my reply: open or suggested Slack and Gmail asks, not You said rows, rolled fewer than 3 times, one JSON `rows` entry per line: `section, title, meta, item, meeting`), Slack summaries (`slack`) and the unanswered sent mail list (`waiting`). A profile's morning brief goes out weekdays from 08:00, but before 09:00 it waits until that day's done check has finished or failed (its `donecheck:<profile>:<ymd>` key is set and `scan:donecheck:<profile>` has an `ok` or `failed` time from today, or meta `paused:donecheck:<account>` has an `until` later than now), so what the check closes or calls Maybe done is in the same morning's brief |
| people, links, embeddings | Planned: people merged across sources, item links and vectors; nothing fills them yet |

## Slack and Gmail scans

On weekdays from 07 to 19 the hub reads the work account with Haiku and read-only connector tools. Slack is read
every 15 minutes (DMs, mentions, my own messages including thread replies, and the watched channels), Gmail every 30 minutes (the inbox, without promotions,
social, updates and forums). Slack reads page through to the last result, so a long gap misses nothing. Slack messages that ask me to act become open tasks, one per thread (the id hashes the thread: channel and `thread_ts`, or the whole DM), with the sender, a link back, `group_name` (the channel's name, or Direct messages) and up to 3 reply suggestions in `solutions` (JSON `{label, draft}`; `draft` keeps the first). A DM still waiting on me and a linked bullet under the Slack summary's Needs you heading open the same thread's task when it has none yet, and a task of a thread in any state (dismissed included) is never added again; a hold or escalate ask also carries up to 4 steps, written once when it is first saved as `- [x]` (read-only work the scan did) and `- [ ]` (what waits for me) lines after the quote in its text, so they also show as a checklist on the task; an open ask stays open until the thread is answered or I close it. Mail that asks me to act becomes an open task in the group Mail, one per Gmail thread, with the same `solutions`. A failed job run opens the task "Fix: <job>" (`job-fix:<job id>`, group Routines, closed by the next good run, a dismissed one stays closed), and a meeting whose actions reminder fires opens "Review actions: <meeting>" once (`meeting-review:<meeting id>`, group Meetings); the done check skips both. A Slack ask closes as done when the scan sees I replied (in the thread, the DM or anywhere in my own messages); what my reply promises comes back as a You said task. An ask someone else already answered in its thread is not added. A DM waits on me when the other person's last message asks me something I have not answered (thanks, greetings and FYIs do not); the scan opens its task then and stores no waiting flag on the chat (`chats` has no `waiting` column and `briefs` no `dismissed` column since 6 Dec 2026; a client that still writes them gets that change rejected). A task the Slack summary suggests is skipped when an open, suggested, or 30-day closed task of any source already has the same ask. Every new Slack ask is pushed (in away mode only urgent ones, escalations and follow-ups) inside the push hours (08 to 17 by default; ones found earlier, or whose push failed, wait in meta for the next in-hours scan); during a calendar meeting
with other attendees they are held and sent as one push when it ends.
Scan slots follow the hub's local clock, so half hours start at :00 and :30 in any time zone.
While a Claude account is at its usage limit, the Slack and Gmail scans and the calendar import of its profiles skip
their runs, and the scans catch up from their last read afterwards. The hub logs the pause once per limit, and each sync reply lists the paused scans so the apps can show them
until the limit ends. A job whose account is at its limit is skipped the same way and stays queued, with the pause `jobs:<profile>` in the same list (`jobs:<profile>:<account>` for a job with a picked account); the Jobs list and job page show "Usage limit until 14:20" for it in place of "Queued", and it runs at the next tick after the limit ends.
Each Slack and Gmail run, and each profile's calendar import (`calendar:work`, `calendar:personal`), records its last success with counts and its last error in meta `scan:<name>`, and
the sync reply returns them as `scans`. A pushed change that fails validation is skipped while the rest of the batch applies; the reply lists the skipped ones as `rejected` (table, id, reason), and the app keeps those rows dirty and shows the first reason as its sync error. `POST /scan?name=slack|gmail` runs one scan now outside its slot; it still
honors the usage-limit pause and joins a scan that is already running.
The Slack scan also lists the DMs and mentions it read but did not add as asks (`ignored`: link, sender, one-line gist), kept for the day in one `briefs` row of kind `slack-ignored` (the `rows` column, newest 50, older days and entries that became asks dropped). The Slack counts include `messages`, the new messages the scan read, so a run with no asks still shows it read something. The scan prompt lists every open or suggested Slack ask (newest 60) and every open "You said" promise (newest 40), whatever their age, so an old one is still checked: an ask I have since answered closes and a promise the scan sees I have done is marked done. It also lists items of any source closed or deleted in the last 30 days (newest 40) so they are not added again.
A failed run is retried after 2, 5 and 10 minutes inside work hours, then waits for its slots. When a set-up source has
had no success for 45 minutes of work hours, the hub sends one push with the last error or the pause, and arms again after a success.

The same scan call writes a reply draft for each new ask, in my voice, 2 to 4 sentences in the language of the ask,
kept in the item's `draft` column. For it the model reads the ask's thread and calls a local `ask_context` tool, which
returns up to 3 current wiki claims, ranked by relevance, and 3 meeting decisions of the last 30 days that share at least two key words
with the ask. Nothing is sent: the ask row has Copy draft next to the source link. My own promises get no draft.

Both scans also pick up my own promises ("I'll send it tomorrow") from what I wrote, as tasks (open from Slack, suggested from Gmail) labelled
"You said" with the link and a due date when I named one. The Slack scan skips messages that only report something
already done or give an opinion. When a thread is answered the Gmail scan closes its ask whether it is suggested, unassigned or
open (taken with Mine), and its `fulfilled` list closes my open Gmail promises I have since kept. Once a day the Gmail scan also looks at mail I sent in the
last 14 days and keeps the threads where I asked something and nobody replied for 3 workdays, in one `briefs` row of
kind `waiting`. An entry drops when a reply arrives or after 14 days. The weekly review lists them under Waiting on.
The Slack scan also notes decisions settled in the watched channels, kept on the hub for 14 days; the wiki update
pass proposes the claims they change for Review (see [codex-wiki.md](codex-wiki.md)). Every proposer, the Slack FAQ, corrections,
voice and people runs included, passes each claim through the proposal gate and logs one line per run with what it skipped
(see codex-wiki.md, Proposal gate).

Each scan is off until its config file exists in `~/.agentview/assistant`:

```json
// slack.json
{ "me": "<my Slack user id>", "domain": "<workspace>.slack.com", "channels": ["<channel>"], "push": { "from": 8, "to": 17 } }
// gmail.json
{ "me": "<my work address>", "push": { "from": 8, "to": 17 } }
```

### Cross-source dedupe

One hub check (`core/seen.ts`) runs before a new Slack ask, Gmail ask, Slack or Gmail promise, job task (`add_task`) or
meeting action is added. It compares the title with the open, suggested and unassigned items of every source of the profile and with
those done or dismissed in the last 30 days (the chat `data_write` check uses the same statuses): at least two key words in common and most words of the shorter title in the
other, the person matching when both have one; promises of mine are only matched with promises, everything else with
everything but promises. A match is
not added, and `add_task` answers "Already tracked: <title>". The check is per profile, so a calendar meeting that exists
(not deleted) in both profiles, because the personal calendar lists work events, is read in work only: the transcript
import skips the personal copy and saving notes for it adds no personal actions. Once at hub start (meta
`twin-actions-dropped`), unassigned personal actions saved earlier for such a meeting are deleted through sync, so the
apps drop them; open, done and dismissed ones stay.

### Done check

Once a day (work on weekdays only, personal every day), at the first minute tick from 07:00 to 19:00, each profile gets one done check (meta
`donecheck:<profile>:<ymd>` holds the tries, the start time while a pass runs and the failure time; a run that failed without saving a verdict gets one
more try at least an hour later, two tries a day at most, and a pass cut off by a hub restart (started before this hub process or over 30 minutes ago) counts as failed at its start, for the retry and the brief's wait), skipped while its account is at the
usage limit, and recorded per profile as `scan:donecheck:work` and `scan:donecheck:personal`. It starts at 07:00 so it runs before the morning brief, which waits for it until 09:00 at the latest. It picks up to 40 open and suggested tasks of every source but
calendar and points, and unassigned meeting actions changed in the last 30 days (a done verdict dismisses them with `auto-done` and `was-unassigned`, which keeps them out of Done today and the brief's Closed by Codex list, and Restore puts them back to unassigned), that I have not touched since before local midnight of the run's day, so a task touched any time yesterday is checked this morning (rollover moves, and the rollover's demotion of a thrice-rolled task to suggested, do not count as touches), the ones checked longest ago first (meta `donecheck:seen`,
task id to time). A task whose source or text holds a PR URL from `shipped_prs` closes without the model, and so does one holding a
GitHub PR URL that `gh pr view <url> --json state,title` reports as MERGED (one call per URL, reason "PR merged:
<title>"; a failing call leaves the task for the model); the rest go to
one Haiku pass with read-only Slack, Gmail and Linear tools of the profile's account and a local `task_context` tool (up
to 3 current wiki claims, Slack decisions and shipped PRs of the last 14 days sharing two key words, up to 3 decision or
summary lines sharing two key words from meetings that started after the task was made (last 14 days, not the task's own
meeting) with each meeting's `calendar_url`, and my notes on the task). The prompt names only the sources whose claude.ai connector the profile's account loads (`connectedServers` in
`core/claude.ts`): my Slack messages as `from:<@ID>` with the id from `slack.json` (only with Slack connected and that
file), my Gmail as `in:sent` and Linear issues; with none of the three it skips the pass and counts `connectors: 0`. It saves a verdict per task with `save_checks`: `done` closes the task only with an evidence URL that exactly matches a link a tool result
of the pass returned (trailing punctuation trimmed); the task's own source link counts only when a tool result returned it, such as a Linear issue from `get_issue` or a PR from the lookup, so a meeting action citing its notes doc stays open, and a meeting action's own notes doc never counts even when a tool returned it (a recurring meeting reuses the doc); a Gmail thread link of the form `https://mail.google.com/mail/u/0/#all/<id>` (the fallback the Gmail scan uses) also counts when a tool result named that thread id, and a Slack permalink counts when a tool result showed the same message's permalink with or without its `?thread_ts` query (tool results arrive JSON-escaped, so `\/` is undone before matching; the prompt asks for the found message's permalink from `slack_search_public_and_private`) (any other URL leaves the task open; open becomes done, suggested becomes dismissed, the text gains "Closed by the done check: <reason> <url>", stamped just after the text's last change so a text edit typed offline still wins over it, and the
tag `auto-done`); `open` and `unsure` change only the checked time. Haiku calls `save_checks` after every 10 tasks
(verdicts merge by id); whatever came in is saved when the pass ends, even without a final save or on an error, and every
sent task gets its checked time either way, except a `done` verdict the evidence rule turns down: it is logged with its task id, link and reason, keeps its old checked time so the next pass picks it first (until its third rejection in a row, which marks it checked as usual), and counts as `rejected`. Its link, reason, time and run of rejections (`count`) are kept per task in meta `donecheck:rejected:<profile>` (dropped when a later pass gives the task another verdict, or after 30 days), and the morning brief lists those since the last brief whose task is still open, suggested or unassigned under "Maybe done · N", after "Closed by Codex"; each row opens its task in the web and phone morning cards, with the reason and link as its meta. While the entry exists the task carries the `maybe-done` tag and one "Maybe done: <reason> <url>" line in its text (shared `maybeDone`/`maybeDonePatch` in `shared/build/autoDone.ts`); both go when the entry does. Task rows, the web task editor and the Android task sheet show "Maybe done · <reason>" with the link, Done closes the task as usual, and Not done beside it drops the tag and line and adds `keep-open` (shared `notDonePatch`), so the check leaves it alone for 14 days. The next pass deletes the entry of a task that lost the tag, never tags a kept-open task, and the brief lists only tasks still tagged. These text and tag writes, stamped at the task's checked time or its entry's time, do not count as a touch in `pickTasks`. The scan counts are `checked`, `closed`, `saved`, `unsaved` and `rejected`. `POST /scan?name=donecheck:<profile>&dry=1` (`dryCheck`) runs the same pick, PR lookup and Haiku pass but writes nothing (no closes, checked times, day key or scan row) and answers each task's verdict, url, reason and `kept` (whether the evidence rule would close it). When I reopen an auto-closed task the apps swap
`auto-done` for `keep-open`, and the check skips it for 14 days; closing it again drops `keep-open`. The apps show such a task as "Closed by Codex" (see
[history/codex-flows.md](history/codex-flows.md)). The Slack and Gmail scans close the same way (`autoClose` in `core/autoClose.ts`, always
to done): "Answered in Slack", "Replied in the DM", "Done in Slack", "Answered by mail" or "Done by mail" with the message,
DM or thread link, and they leave a `keep-open` task younger than 14 days open. An answer the autopilot sent itself closes the
same way with "Autopilot replied" and the reply link (its note stays); my own Send is a plain done, unless someone else answered
first, which closes as "Answered in Slack" with the ask's link.

## Autopilot

With the "Reply for me in Slack" switch on at the top of Jobs, the push of a new Slack ask with a draft has Send reply, which posts
the draft as a thread reply through the Slack connector and closes the ask (`POST /slack/reply?id=`). Inside the away
window the scan answers itself: the draft step also sets a tier (answer, hold, escalate) and a confidence; a sure answer
goes out with an auto-reply marker, the rest get one holding note per person per 3 days naming the backup, escalated
people, other channels and anything over 10 an hour or 40 a day get nothing. Dry run, on by default, logs the reply on the
ask instead of sending. See [autopilot.md](autopilot.md).

## Devices and access

There are no keys to copy. NetBird is the identity: each device has its own WireGuard key enrolled through SSO, and a
device cannot send traffic as another one's address. The hub answers only NetBird peers, names each request by its
peer (`phone`, `laptop`, `desktop`) and records which device changed an item. Removing a device in the NetBird
dashboard cuts it off, and `~/.agentview/peers.json` (a list of NetBird names, see [macs.md](macs.md)) narrows
access to the named devices. AgentView and the hub share this check (`shared/node/access.ts`). The hub also refuses
requests from web pages other than the phone app (an Origin or cross-site Sec-Fetch-Site header), so a page open in a
browser on a peer cannot write to it. A Host header that names neither this Mac nor a NetBird peer is refused too.

The phone's copy is encrypted with an Android Keystore key behind fingerprint unlock. If that key is lost, the app
resets the copy and downloads it again from the hub.

The desktop window's copy is encrypted with a key kept in the macOS Keychain (generic password, service
`no.pradhan.agentview`, account `assistant-db`; `hub_key` in `app/src-tauri/src/assistant.rs`). A key file left by an
older build (`dev-key` in the app data folder) is moved into the Keychain on first run and deleted only after the
Keychain reads it back unchanged; if the Keychain fails or takes longer than 3 seconds, the file stays and its key is
used, so existing data still opens. Only a definite "not found" creates a new key: a read that fails or times out (a
Keychain prompt still open) with no key file is an error, so the real key is never replaced. The locked page then
shows the reason and Retry within seconds, and says what to do (choose Always Allow in the Keychain prompt, then
Retry) instead of staying on "Unlocking" while the prompt is open. When the key is read but the local copy does not open with it
(a wrong key or a damaged file), the app moves the file aside as `assistant-unreadable-<date>-<time>.db` in the app
data folder, opens an empty copy, syncs everything from the hub and says so in one toast. Nothing unsent is lost that
could be read: a file the key cannot open holds no readable changes, and the kept file still opens with its old key.

## One app

The web UI is bundled into the phone app, so it opens without a Mac. The Assistant is an activity bar entry next to
Chats and Code. The editor connects to the Mac picked in the Macs switcher and shows offline when none is reachable;
the Assistant is the same everywhere: on the phone it reads the encrypted local copy and syncs with the hub, on a Mac
it goes through the AgentView server to the hub. Its lists are Overview, Tasks, Meetings, Jobs and Wiki (see
[features/hub.md](features/hub.md)); a share target and a widget come later.
