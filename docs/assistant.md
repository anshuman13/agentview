# Assistant

A personal assistant for the phone: a task tracker fed by Slack, meetings, mail and Linear, personal meeting notes,
and a scheduler that runs jobs. It must open instantly on the phone, work offline, keep data on my own devices and
cost nothing per month.

## Layout

| Device | Role |
| --- | --- |
| Mac mini | Mordin: the main SQLite database, the sync API and the scheduler, running as launchd services |
| Phone | Full local copy in SQLite, the Assistant screen, voice capture transcribed on the phone |
| Laptop | Client like the phone: the desktop app keeps its copy in `assistant.db` in its app data folder (`desktop/hubstore`), plus copies of the mini's backups (database and Travel files) |

Devices reach the mini over NetBird. The phone reads and writes its own copy and syncs when the mini is reachable,
so a power cut, an outage or a reboot at home only pauses scans and sync.

## Stack

- Bun with `bun:sqlite`, one database file, in the `assistant/` workspace of this repo
- Sync: every row carries a version; clients push their changes and pull "changes since N"; last edit wins per field
  (an edit is always timed after the value it replaces, so a device with a slow clock still wins, and Mordin caps a device's times at its own clock, so one that runs ahead
  does not lock a field, see Thread for the one exception). A device whose
  saved version is past Mordin's, as after a restore from backup, pulls everything again, and so does the phone app
  when an update adds a synced table. The desktop app saves its version only after the rows of that pull
- Backups: once a day the Mac with `hubBackup: true` in its settings saves the data of Mordin's Mac in `~/.mekk/hub-backup`
  (`server/src/integrations/hubBackup.ts`). No other Mac keeps or makes a backup, and Mordin's Mac runs no backup job.
  `GET /backups` on Mordin reads every database whole into memory and lists them with the files of `~/.mekk` (finance, travel and archived transcripts included;
  the Chrome profile, logs and the phone's push registration left out) and the Claude and Codex transcripts; `GET /backups/file` serves a listed file.
  Files with the size and time of the day before are not fetched. The rest are cut in parts (4 MB, databases 64 KB), compressed and stored once
  under their sha256 in `parts/`, so a transcript that grew writes only its last part. `days/<date>.json` lists each
  day's files and parts. Days are kept 8 weeks, the newest always, and parts no day uses are deleted. After each save 
  Mordin's database is restored to a temp folder and checked with `PRAGMA integrity_check`. A failed backup saves no day and
  is tried again each hour, with one notice a day once the newest is 2 days old. No Time Machine.
- Restore: on the Mac that keeps the backup run `bun scripts/restore-backup.ts <day|latest> <folder>`, which writes that day's files as `databases/`, `state/` (`~/.mekk`) and `home/` and checks every part against its hash. For Mordin's database, copy `databases/assistant.sqlite` to Mordin's Mac, stop Mordin (`launchctl bootout gui/$(id -u) no.pradhan.assistant`), run `assistant/deploy/restore.sh <backup.db>` with it, then load Mordin again. The script refuses while Mordin answers on its port, checks the backup with `PRAGMA integrity_check`, moves the old database and its `-wal`/`-shm` aside as `assistant.db.before-restore-<time>`, deletes the `hub` meta key so Mordin mints a new id (the phone drops its cache and pulls everything) and carries the version counter on from the old database, so a client that keeps its saved version still gets every row written after the restore.
- Database lock: Mordin is the only writer of its database. Anything else (a `sqlite3` shell, a script) opens the live file read only (`sqlite3 -readonly`); a writer holding the lock past the 5 s `busy_timeout` makes every request answer 503 `database busy`, which the clients retry quietly.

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
Before a Claude call, and before a job or scan is skipped for a limit, Mordin checks the limit mark against live
usage the same way chats do (see [features/models.md](features/models.md#personal-and-work-claude-accounts)).

## Data

| Table | Contents |
| --- | --- |
| items | Tasks, notes, captures, meeting notes, Slack and mail snippets: title, text, source link, people, time, status |
| facts | Memory and wiki claims: one-sentence statements with their sources, page and heading; a contradicting fact supersedes the old one, and a claim can be contested |
| pages | Wiki pages grouped in sections |
| meetings | Calendar meetings with my notes, the summary and decisions |
| slack_decisions | Decisions the Slack scan saw in watched channels, with channel, permalink and time; Mordin only, kept 14 days, read by the wiki update pass |
| transcripts | The Gemini transcript text of each summarized meeting, kept by Mordin only (not synced; the apps search it and read it through Mordin) |
| actions | Proposed Slack messages and Linear issues from a meeting; synced but unused, since meeting actions are items with `meeting_id` |
| jobs, runs | Scheduled jobs (one with a `repo` starts a worktree chat on the Mekk server instead of running here, see autopilot.md) and their run history; a job with Only push when it found something on sends no push for a reply starting with `NOTHING NEW`; a day after a job is deleted its runs are deleted too |
| chats | Slack channels and DMs the scan read, each with a running summary |
| briefs | Morning briefs (kind `morning`, see [Morning brief](#morning-brief)), Slack summaries (`slack`) and the unanswered sent mail list (`waiting`). |
| thread | The thread with Mordin: one row per question, task card, longer job, proposed routine or routine result, see Thread |
| people, links, embeddings | Planned: people merged across sources, item links and vectors; nothing fills them yet |

## Thread

`thread/` answers the questions of the thread. The phone writes a row with `kind` `question`, `text`, `at` and `state` `asked` and
syncs it; there is no route of its own. A pushed `thread` change wakes the answerer, and so does a tick each minute, which also
picks up what a restart cut off. Each profile answers one question at a time, the oldest first.

| Field | Meaning |
| --- | --- |
| `kind` | `question`, `task` for a task card, whose task is `item_id`, or `job`, `routine`, `routine_run` and `tell`, see below; a kind Mordin does not know is left alone |
| `state` | `asked` and `stopped` from the phone, `answering`, `done` and `failed` from Mordin |
| `step` | What Mordin is doing while it answers, such as "Looking in your meetings…" |
| `answer`, `sources` | The answer, and a JSON list of up to 3 `{type, id, title, url}`; `type` is `task`, `meeting`, `page`, `link` or `finance` |
| `error`, `until` | One line on why it failed, and when the usage limit ends if that was why |
| `tries` | Runs started since it was asked: one that a restart cut off runs once more, a second cut fails it |

- Stop writes `stopped`: the run ends and an answer that still comes is dropped. Try again writes `asked`.
- Both sides write `state` in turn, so each write is timed just after the one it answers, and sync keeps the phone's own time
  for this table up to a day ahead of Mordin's clock. A phone whose clock is off can still stop a question and never asks it twice.
- An answer runs on Sonnet on its profile's account, for 3 minutes at most. It does not start with API credentials set,
  signed out or at the usage limit, stops before extra usage and never moves to the other account.
- `thread/tools.ts` lists the tools per profile, all read only: Slack, Gmail, Calendar and Linear for work; Gmail,
  Calendar and web search for personal; and `search`, `list` and `read` over the profile's tasks, meetings, transcripts and
  Library. Any other tool is refused, and the account's other connectors are not loaded. The local tools take the
  profile from the row, so the model cannot ask for the other one.
- The model gets the last 6 answered questions, finished jobs and proposed routines of the same profile from the last 24 hours, at most 12,000 characters.
- No tool reaches Finance. A question about my own money, such as "my portfolio" or "how much did I spend", gets a link to
  Finance without a run (`aboutMoney` in `thread/prompt.ts`), and the prompt refuses the ones that rule misses.
- A source shows only when its row exists in the profile or its link stood in a tool result.
- `list` with `what_waits` gives everything open and when it comes up, for "what else waits?".
- Rows older than 90 days are emptied and deleted, but what you told Mordin stays until you take it back.

### Longer jobs and routines

The phone always writes a `question`. The run that answers it can hand it over with a tool of `thread/handoff.ts`, and the same
row then changes its `kind`. An app that does not know the new kind skips the row. `step` holds the card as JSON (`thread/card.ts`).

| `kind` | `state` | What the row holds |
| --- | --- | --- |
| `job` | `asked`, `answering`, `waiting`, `done`, `failed`, `stopped` | `step` has `title`, `steps` (`{text, done}`), `now`, `ask` (`{text, choices}`), `said` (answered questions), `session` (`{title, prompt}`), `started_at` and `ended_at`. `answer` and `sources` have the result, whose first paragraph is the outcome |
| `routine` | `proposed`, `started`, `stopped`, `failed` | `step` has `name`, `prompt`, `schedule`, `when` (the time in words, null for a cron line), `quiet` and `tells`. `item_id` is the saved routine |
| `routine_run` | `done`, `failed`, `asked`, `answering`, `stopped` | `text` is the name of the routine, `item_id` its id, `at` the time of the run, `answer` what it found, `error` why it failed |
| `tell` | `done`, `undone`, `stopped`, `replaced` | `step` has `about`, `when` (in words), `after` (HH:MM or null), `never` and `replaces` (the row it changes). `answer` says how Mordin understood it. See What comes up when |

- A job runs beside the questions, one at a time per profile, with the account, limits and reading tools of an answer. It has 20 minutes
  of running time; waiting for you does not count. Its own tools only change its card: `show_steps`, `ask_me` and `offer_session`.
- To ask you something a job ends its run with its notes on the card and `state` `waiting`. The phone answers by writing the choice or the
  typed text in `answer` with `state` `asked`, and a new run goes on from the notes. A job asks at most 3 times, and not in its last 5 minutes.
- A photo in an answer goes first with `POST /photo` (`thread/photos.ts`), which keeps it 90 days in `photos` beside the database and
  gives its name. The answer names it as `[Image: <name>]`, and each later run of the job sees the photo. One that is gone is said to be.
- Stop writes `stopped` and Try again writes `asked`, as for a question. A job stopped while it waited asks its question again. A job that a
  restart cut off starts again once; a second cut fails it.
- Work on code is not run. It gives a `job` that is `done` with a `session` to start on the Mac.
- A `routine` is only a proposal. The phone's Start writes `started`, and Mordin then saves the routine as `thread:<row id>` and puts that in
  `item_id`. When the routine form saved it instead, the phone writes `started` with the `item_id` of its own row, and Mordin saves nothing.
- A scheduled routine that found something or failed has one `routine_run` row, `routine:<job id>`, which its next runs update. With Only push
  when it found something on, a `NOTHING NEW` run makes no row and only clears a failure. A run that starts a coding session shows
  only when it failed. Try again writes `asked`, which makes the routine due now.

### What comes up when

`focus/` decides when each open ask and task to confirm comes up. The apps read it from two columns of `items`:

| Column | JSON |
| --- | --- |
| `focus` | `at` (when it comes up), `why`, `ask` (the question in one line), `by` (when the answer is needed), `told` (the `tell` row it follows) and `judged` |
| `same_ask` | `key`, `name`, `ask`, `reply` and `more` (1 when the person asks for something else too), for people who can get one reply. `{"alone":1}` is written by an app for somebody left out of that reply |

- A Haiku pass (`focus/judge.ts`) looks at new asks after each Slack and mail scan, before the pushes go, and at the rest each minute.
  What is held is looked at again each morning from 06:00. When the model fails nothing is held: urgent asks come up at once, the rest an
  hour after they came in.
- What you told Mordin (`focus/tell.ts`) goes before what the model thinks. "Never" is a time in the year 2100.
- A push waits until its ask comes up, and one that never does gets none (`slack/hold.ts`).
- Undo in the thread writes `undone`, which brings back the row it replaced. Remove writes `stopped`. What waited for it then comes up at once.

### Morning brief

`assistant/src/morning/`. From 08:00 each day, or later that day when the hub was down, `morning` makes one brief and sends one
notification, to the phone and as a banner on the hub's Mac. The weekend leaves out work. When nothing waits there is a brief without rows
and no notification.

- `pick.ts` takes at most three things, whatever is open: who needs an answer today first, else each kind gets its first before any
  gets its second (asks, tasks due today or late, chats that wait on this Mac, meetings that left something for me in the night).
  Each has why it matters today. The `reason` keeps it out of the next brief unless there is a new one
- Each profile has a `briefs` row `morning:<ymd>`. `rows` is a JSON list with per thing its `key` (the card in the apps), `n` (its place over both
  profiles), `title`, `why`, `slot` (free time a task fits in) and `chats`. The chats are in both rows, so an app shows them once
- The server gives the chats and the features built in the night (`GET /api/morning?since=`)
- What the scans, the reminders and the held asks would have sent in the night waits for this notification and is dropped with it.
  An urgent ask that comes up later that day keeps its own push (`dropNight` in `slack/hold.ts`).
  Only the phone's push is tried again, with the same words

### Changing a draft and sending a mail reply

Both routes take a JSON body with the `profile` and the `id` of the ask in `items`, and answer an error as `{error, until}`
with a line the phone can show. `until` is when the usage limit ends, else null.

- `POST /draft/change` with `draft` (as it reads on the phone) and `text` ("make it the 18th") answers
  `{kind: "changed", draft, note}`, or `{kind: "question"}` or `{kind: "task"}` when the text is not about the draft. It works on
  open Slack and Gmail asks and saves nothing: the phone writes the new draft to the task. It runs like an answer, for 1
  minute at most, with only `search`, `list` and `read` and no connector (`thread/changeDraft.ts`).
- `POST /gmail/reply` with `text` is the tap on Send for a drafted mail reply (`calendar/mailReply.ts`). A Haiku run on the
  account of the profile reads the mail's thread and answers in it with the Gmail connector's `reply` tool, to the sender
  only. Code checks that call: it goes out at most once, with the exact text and a message id read in that thread. The
  answer is `{status, url, at}`: `sent` closes the ask, `answered` closes it because I had already replied, `changed` leaves it open.
- The same text for the same mail is sent once; a second call gets the first answer. The state is in meta
  `mailreply:<profile>:<id>`, written before the mail goes out. After a run that was cut off, the next call looks for the text in
  the thread before it sends.
- Nothing else sends Gmail. A routine is refused every Gmail tool that is not for reading, drafts or labels, also when its tools name
  one, and it cannot go to Gmail in the browser (`jobs/jobs.ts`). Any other message to people, such as Slack or a Linear comment, needs its exact
  tool named in the routine: a name that ends in `*` does not cover it.
- A routine works through connectors (MCP) and has no browser. Only one I said may use it has `browser` in its tools, or Chrome ticked
  under Allowed tools. When a connector is missing, its result names it.
- A connector that may not send gives 403 and "The work Gmail connection may not send mail, so nothing was sent."

## Slack and Gmail scans

On weekdays from 07 to 19 Mordin reads the work account with Haiku and read-only connector tools. Slack is read
every 15 minutes (DMs, mentions, my own messages including thread replies, and the watched channels), Gmail every 30 minutes (the inbox, without promotions,
social, updates and forums). Slack reads page through to the last result, so a long gap misses nothing. Slack messages that ask me to act become open tasks, one per thread (the id hashes the thread: channel and `thread_ts`, or the whole DM), with the sender, a link back, `group_name` (the channel's name, or Direct messages) and up to 3 reply suggestions in `solutions` (JSON `{label, draft}`; `draft` keeps the first). A DM still waiting on me and a linked bullet under the Slack summary's Needs you heading open the same thread's task when it has none yet, and a task of a thread in any state (dismissed included) is never added again; a hold or escalate ask also carries up to 4 steps, written once when it is first saved as `- [x]` (read-only work the scan did) and `- [ ]` (what waits for me) lines after the quote in its text, so they also show as a checklist on the task; an open ask stays open until the thread is answered or I close it. Mail that asks me to act becomes an open task in the group Mail, one per Gmail thread, with the same `solutions`. A failed job run opens the task "Fix: <job>" (`job-fix:<job id>`, group Routines, closed by the next good run, a dismissed one stays closed), and a meeting whose actions reminder fires opens "Review actions: <meeting>" once (`meeting-review:<meeting id>`, group Meetings); the done check skips both. A Slack ask closes as done when the scan sees I replied (in the thread, the DM or anywhere in my own messages); what my reply promises comes back as a You said task. An ask someone else already answered in its thread is not added. A DM waits on me when the other person's last message asks me something I have not answered (thanks, greetings and FYIs do not); the scan opens its task then and stores no waiting flag on the chat (`chats` has no `waiting` column and `briefs` no `dismissed` column since 6 Dec 2026; a client that still writes them gets that change rejected). A task the Slack summary suggests is skipped when an open, suggested, or 30-day closed task of any source already has the same ask. Every new Slack ask is pushed (in away mode only urgent ones, escalations and follow-ups) inside the push hours (08 to 17 by default; ones found earlier, or whose push failed, wait in meta for the next in-hours scan); during a calendar meeting
with other attendees they are held and sent as one push when it ends.
Scan slots follow Mordin's local clock, so half hours start at :00 and :30 in any time zone.
While a Claude account is at its usage limit, the Slack and Gmail scans and the calendar import of its profiles skip
their runs, and the scans catch up from their last read afterwards. Mordin logs the pause once per limit, and each sync reply lists the paused scans so the apps can show them
until the limit ends. While every account is at its limit the reply also has `full`: until when, how many accounts, and what waits in the order it will run, each with since when or when it is due (`jobs/full.ts`). It is null while one has room. A job whose account is at its limit is skipped the same way and stays queued, with the pause `jobs:<profile>` in the same list (`jobs:<profile>:<account>` for a job with a picked account); the Jobs list and job page show "Usage limit until 14:20" for it in place of "Queued", and it runs at the next tick after the limit ends.
Each Slack and Gmail run, and each profile's calendar import (`calendar:work`, `calendar:personal`), records its last success with counts and its last error in meta `scan:<name>`, and
the sync reply returns them as `scans`. A pushed change that fails validation is skipped while the rest of the batch applies; the reply lists the skipped ones as `rejected` (table, id, reason), and the app keeps those rows dirty and shows the first reason as its sync error. `POST /scan?name=slack|gmail` runs one scan now outside its slot; it still
honors the usage-limit pause and joins a scan that is already running.
The Slack scan also lists the DMs and mentions it read but did not add as asks (`ignored`: link, sender, one-line gist), kept for the day in one `briefs` row of kind `slack-ignored` (the `rows` column, newest 50, older days and entries that became asks dropped). The Slack counts include `messages`, the new messages the scan read, so a run with no asks still shows it read something. The scan prompt lists every open or suggested Slack ask (newest 60) and every open "You said" promise (newest 40), whatever their age, so an old one is still checked: an ask I have since answered closes and a promise the scan sees I have done is marked done. It also lists items of any source closed or deleted in the last 30 days (newest 40) so they are not added again.
A failed run is retried after 2, 5 and 10 minutes inside work hours, then waits for its slots. When a set-up source has
had no success for 45 minutes of work hours, Mordin sends one push with the last error or the pause, and arms again after a success.

The same scan call writes a reply draft for each new ask, in my voice, 2 to 4 sentences in the language of the ask,
kept in the item's `draft` column. When the ask needs my own decision, the draft is the reply for the likeliest choice, and `why` names what it assumes. For it the model reads the ask's thread and calls a local `ask_context` tool, which
returns up to 3 current wiki claims, ranked by relevance, and 3 meeting decisions of the last 30 days that share at least two key words
with the ask. The scan sends nothing: the ask row has Copy draft next to the source link. My own promises get no draft.

A draft only says that something was done with a record of it (`slack/truth.ts`, also for mail). The model names the message or
`ask_context` line that shows it, and the hub looks for those words in what the tools gave back. A claim without one becomes
what will be done: "I asked Alan" reads "I will ask Alan", and that ask is never answered by itself. The verbs are a list in English
and Norwegian; other wording is left to the prompt. A draft you change with a line keeps what the line says you did.
When a Slack reply waits on a question to one person, the item's `ask_first` has who, the question and both wordings.
`POST /slack/ask?id=` with `text` (the reply as the phone shows it) sends the question as a direct message, and only after that changes the
reply and sets `at`. It asks once. A reply or question counts as sent only with a link to the message.

Both scans also pick up my own promises ("I'll send it tomorrow") from what I wrote, as tasks (open from Slack, suggested from Gmail) labelled
"You said" with the link and a due date when I named one. The Slack scan skips messages that only report something
already done or give an opinion. When a thread is answered the Gmail scan closes its ask whether it is suggested, unassigned or
open (taken with Mine), and its `fulfilled` list closes my open Gmail promises I have since kept. Once a day the Gmail scan also looks at mail I sent in the
last 14 days and keeps the threads where I asked something and nobody replied for 3 workdays, in one `briefs` row of
kind `waiting`. An entry drops when a reply arrives or after 14 days. The weekly review lists them under Waiting on.
The Slack scan also notes decisions settled in the watched channels, kept by Mordin for 14 days; the wiki update
pass proposes the claims they change for Review (see [codex-wiki.md](codex-wiki.md)). Every proposer, the Slack FAQ, corrections,
voice and people runs included, passes each claim through the proposal gate and logs one line per run with what it skipped
(see codex-wiki.md, Proposal gate).

Each scan is off until its config file exists in `~/.mekk/assistant`:

```json
// slack.json
{ "me": "<my Slack user id>", "domain": "<workspace>.slack.com", "channels": ["<channel>"], "push": { "from": 8, "to": 17 } }
// gmail.json
{ "me": "<my work address>", "push": { "from": 8, "to": 17 } }
```

### Cross-source dedupe

One Mordin check (`core/seen.ts`) runs before a new Slack ask, Gmail ask, Slack or Gmail promise, job task (`add_task`) or
meeting action is added. It compares the title with the open, suggested and unassigned items of every source of the profile and with
those done or dismissed in the last 30 days (the chat `data_write` check uses the same statuses): at least two key words in common and most words of the shorter title in the
other, the person matching when both have one; promises of mine are only matched with promises, everything else with
everything but promises. A match is
not added, and `add_task` answers "Already tracked: <title>". The check is per profile, so a calendar meeting that exists
(not deleted) in both profiles, because the personal calendar lists work events, is read in work only: the transcript
import skips the personal copy and saving notes for it adds no personal actions. Once at Mordin start (meta
`twin-actions-dropped`), unassigned personal actions saved earlier for such a meeting are deleted through sync, so the
apps drop them; open, done and dismissed ones stay.

### Done check

Once a day (work on weekdays only, personal every day), at the first minute tick from 07:00 to 19:00, each profile gets one done check (meta
`donecheck:<profile>:<ymd>` holds the tries, the start time while a pass runs and the failure time; a run that failed without saving a verdict gets one
more try at least an hour later, two tries a day at most, and a pass cut off by a Mordin restart (started before this Mordin process or over 30 minutes ago) counts as failed at its start, for the retry), skipped while its account is at the
usage limit, and recorded per profile as `scan:donecheck:work` and `scan:donecheck:personal`. It starts at 07:00 so it is most often done before the morning brief. It picks up to 40 open and suggested tasks of every source but
calendar and points, and unassigned meeting actions changed in the last 30 days (a done verdict dismisses them with `auto-done` and `was-unassigned`, which keeps them out of Done today, and Restore puts them back to unassigned), that I have not touched since before local midnight of the run's day, so a task touched any time yesterday is checked this morning (rollover moves, and the rollover's demotion of a thrice-rolled task to suggested, do not count as touches), the ones checked longest ago first (meta `donecheck:seen`,
task id to time). A task whose source or text holds a
GitHub PR URL that `gh pr view <url> --json state,title` reports as MERGED closes without the model (one call per URL, reason "PR merged:
<title>"; a failing call leaves the task for the model); the rest go to
one Haiku pass with read-only Slack, Gmail and Linear tools of the profile's account and a local `task_context` tool (up
to 3 current wiki claims and Slack decisions of the last 14 days sharing two key words, up to 3 decision or
summary lines sharing two key words from meetings that started after the task was made (last 14 days, not the task's own
meeting) with each meeting's `calendar_url`, and my notes on the task). The prompt names only the sources whose claude.ai connector the profile's account loads (`connectedServers` in
`core/claude.ts`): my Slack messages as `from:<@ID>` with the id from `slack.json` (only with Slack connected and that
file), my Gmail as `in:sent` and Linear issues; with none of the three it skips the pass and counts `connectors: 0`. It saves a verdict per task with `save_checks`: `done` closes the task only with an evidence URL that exactly matches a link a tool result
of the pass returned (trailing punctuation trimmed); the task's own source link counts only when a tool result returned it, such as a Linear issue from `get_issue` or a PR from the lookup, so a meeting action citing its notes doc stays open, and a meeting action's own notes doc never counts even when a tool returned it (a recurring meeting reuses the doc); a Gmail thread link of the form `https://mail.google.com/mail/u/0/#all/<id>` (the fallback the Gmail scan uses) also counts when a tool result named that thread id, and a Slack permalink counts when a tool result showed the same message's permalink with or without its `?thread_ts` query (tool results arrive JSON-escaped, so `\/` is undone before matching; the prompt asks for the found message's permalink from `slack_search_public_and_private`) (any other URL leaves the task open; open becomes done, suggested becomes dismissed, the text gains "Closed by the done check: <reason> <url>", stamped just after the text's last change so a text edit typed offline still wins over it, and the
tag `auto-done`); `open` and `unsure` change only the checked time. Haiku calls `save_checks` after every 10 tasks
(verdicts merge by id); whatever came in is saved when the pass ends, even without a final save or on an error, and every
sent task gets its checked time either way, except a `done` verdict the evidence rule turns down: it is logged with its task id, link and reason, keeps its old checked time so the next pass picks it first (until its third rejection in a row, which marks it checked as usual), and counts as `rejected`. Its link, reason, time and run of rejections (`count`) are kept per task in meta `donecheck:rejected:<profile>` (dropped when a later pass gives the task another verdict, or after 30 days). While the entry exists the task carries the `maybe-done` tag and one "Maybe done: <reason> <url>" line in its text (shared `maybeDone`/`maybeDonePatch` in `shared/build/autoDone.ts`); both go when the entry does. Task rows, the web task editor and the Android task sheet show "Maybe done · <reason>" with the link, Done closes the task as usual, and Not done beside it drops the tag and line and adds `keep-open` (shared `notDonePatch`), so the check leaves it alone for 14 days. The next pass deletes the entry of a task that lost the tag and never tags a kept-open task. These text and tag writes, stamped at the task's checked time or its entry's time, do not count as a touch in `pickTasks`. The scan counts are `checked`, `closed`, `saved`, `unsaved` and `rejected`. `POST /scan?name=donecheck:<profile>&dry=1` (`dryCheck`) runs the same pick, PR lookup and Haiku pass but writes nothing (no closes, checked times, day key or scan row) and answers each task's verdict, url, reason and `kept` (whether the evidence rule would close it). When I reopen an auto-closed task the apps swap
`auto-done` for `keep-open`, and the check skips it for 14 days; closing it again drops `keep-open`. The apps show such a task as "Closed by Mordin".
The Slack and Gmail scans close the same way (`autoClose` in `core/autoClose.ts`, always
to done): "Answered in Slack", "Replied in the DM", "Done in Slack", "Answered by mail" or "Done by mail" with the message,
DM or thread link, and they leave a `keep-open` task younger than 14 days open. An answer the autopilot sent itself closes the
same way with "Autopilot replied" and the reply link (its note stays); my own Send is a plain done, unless someone else answered
first, which closes as "Answered in Slack" with the ask's link.

## Autopilot

With "Reply for me in Slack" on (under Watching on the phone's Routines page, `enabled` in `POST /autopilot`), the push of a new Slack ask with a draft has Send reply, which posts
the draft as a thread reply through the Slack connector and closes the ask (`POST /slack/reply?id=`). Inside the away
window the scan answers itself: the draft step also sets a tier (answer, hold, escalate) and a confidence; a sure answer
goes out with an auto-reply marker, the rest get one holding note per person per 3 days naming the backup, escalated
people, other channels and anything over 10 an hour or 40 a day get nothing. Urgent asks get nothing either. Dry run, on by default, is a try: it logs the reply on the
ask instead of sending. See [autopilot.md](autopilot.md).

## Pushes on the phone

With the phone registered (Settings > When Mekk is closed), Mordin's pushes show as Mekk's own notifications, with the
laptop off too. Their buttons call Mordin at `hubUrl`, the address it gave when the phone registered. See Notifications in
[features/workspace.md](features/workspace.md#notifications).

## Which code runs

`GET /version` answers the commit Mordin runs, when it was made and when Mordin started (`routes/version.ts`), read at the
start, so a pull without a restart shows. The start line in the log names the commit too.

## Devices and access

There are no keys to copy. NetBird is the identity: each device has its own WireGuard key enrolled through SSO, and a
device cannot send traffic as another one's address. Mordin answers only NetBird peers, names each request by its
peer (`phone`, `laptop`, `desktop`) and records which device changed an item. Removing a device in the NetBird
dashboard cuts it off, and `~/.mekk/peers.json` (a list of NetBird names, see [macs.md](macs.md)) narrows
access to the named devices. Mekk and Mordin share this check (`shared/node/access.ts`). Mordin also refuses
requests from web pages other than the phone app (an Origin or cross-site Sec-Fetch-Site header), so a page open in a
browser on a peer cannot write to it. A Host header that names neither this Mac nor a NetBird peer is refused too.

The phone's copy is encrypted with an Android Keystore key behind fingerprint unlock. If that key is lost, the app
resets the copy and downloads it again from Mordin.

## Clients

Mordin's pages are part of the desktop app and the phone app, next to chats. Each client reads its own local copy, so the
pages open offline, and syncs through the Mekk server of the Mac it uses, which passes `/api/assistant/*` on to 
Mordin. What the pages show is in [features/hub.md](features/hub.md).
