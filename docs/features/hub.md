# Codex (the hub)

Codex is the assistant part of both clients: Home, Tasks, Meetings and Library, with Board and Routines, Search and the
Slack summary. The data lives on the hub ([assistant.md](../assistant.md)) and syncs to each client, so rules that
exist on both sides are checked by one `shared/fixtures/*.json` list. Rows belong to the work or the personal profile.

## Codex

On the desktop the pages are rows of the Codex view in the sidebar (`desktop/app/src/hub/`), with the Ask bar under each
page. On the phone a Lists button opens a drawer with Home, Tasks, Meetings, Library, Routines and, under Other, Board;
each header's More menu has Show (All, Work, Personal).

The phone's Home has a status line with up to three facts: new tasks, chats running, then the sync error, the paused
reason or "Synced 18:50" (`codex/overview/StatusFact.kt`). A tap opens the Status sheet: Activity, Routines and Settings
with Sync now and each scan, where the failed scans come first and a calendar has Reconnect. On Home a failing scan is a
Setup row. While the hub cannot be reached a banner says how old the data is. While a scan is held by an account's usage
limit, a line names it and the time the limit ends. On the desktop a line above each hub page and Memory says "Could
not sync, your changes stay on this Mac", with Retry, until a sync succeeds; edits are kept and sent then. With nothing
synced before, it says "Could not load the tasks" (or the page's own rows) and the page leaves its empty text out.

On the desktop a task's title and description, a meeting's notes, a card's title and a routine's fields save when they
lose the focus and when the app quits (`desktop/app/src/held.rs`). An open field that was not typed in follows a change
from another device and is never written. When both changed, the typed text stays in the field unsaved, over a line
"Changed elsewhere: ..." with Keep mine and Use the other; until one is clicked it is kept in `gpui-unsaved.json` in the
data folder, also over a restart. Travel's notes and the Mac name in Settings follow the same rule.

The phone has the same rule for a task's title and notes and for a meeting's notes (`codex/HeldText.kt`). A task saves when
its sheet closes, meeting notes 0.8 s after typing and on leaving the page. While "Changed elsewhere" waits under a field
nothing is written: closing the task or leaving the meeting keeps the typed text on the phone, also over a restart, and the
choice is there when it opens again.

A field with its own Save or Enter is never written by itself. What was typed in it is kept in the same file when the
field is left and when the app quits, and is back when the same field of the same row opens again; Save, an emptied field,
and Escape in the field drop it. This holds for the Library's new page, new claim, claim edit, Contest note and Ask (each
page has its own), for Memory's new memory, edit and file edit, and for a new task, a task's new step
and a new card's title (one per column and lane). Enter on a claim that another device changed meanwhile shows the same line instead of saving; after
Keep mine, Enter saves. Travel's trip and home address forms do the same: Save first reads the trip from the server, sends
its newer value for a field that was not typed in, and shows the line under a field that changed on both sides.

### Home

- **Order** (desktop): Needs you, Next, Today, Finished, the Slack summary, Running. A part without rows does not show, and a day
  with nothing in it is one line. The header has the date and Plan your day.
  `d` or a click on the ring ticks a task, and a line at the foot has Undo
- **Needs you, Finished and Running** (desktop, `desktop/app/src/needs/`): Needs you starts with what Setup still needs, such as a
  calendar that does not sync, and how many Slack asks wait for a review. Then come up to 3 chats and builds of every
  project that need you or failed, in the order of [What needs you](layout.md#chat-lists), and under Finished up to 3 that
  finished since you looked. A row has the title, the project and what the chat asks, "Failed" or its last line; a closed
  chat has no last line and says "Finished". Running has one line for each of up to 3 running chats: the title, what it works on (a build's task,
  else what the chat says it does), and its progress with its number of agents. A click opens the chat, "N more in Sessions"
  the Sessions list. While the page is open rows keep their order and a new one goes last
- **Next** (desktop): the meeting that runs or starts within 10 minutes, else the next one today, with its people and
  Join, and the next task that has a time. Neither is in Today as well
- **Today** has the overdue tasks, then the rest of today's meetings and the timed tasks in time order, then the date-only
  tasks due today. Undated tasks are one last row "N without a date" that opens Tasks. Three or more overdue tasks fold
  into "N overdue", which opens Tasks. Seven rows show, then "N more in Tasks"
  (`shared/fixtures/today-rows.json`)
- On the desktop the left column of Today has the time, or the check of a task without one. A task due at 00:00 has only
  its day. A late task has its day at the right. "No time left for it" stands under a task still to come today when the
  free working hours before it are too short
- An event on both calendars shows once, and a running meeting is marked Live. On the phone a meeting with a link has
  Join in the 10 minutes before its start, and the header shows "N of M done" once a task is done
- **Morning brief**: the first row of Today while today's brief is unread, with a live headline ("Now: 2 meetings left,
  3 tasks open"). It leaves out meetings that ended and tasks closed since; nothing is written back
  (`shared/fixtures/morning-live.json`). Read briefs are kept per device
- **Plan your day** (desktop) proposes slots for today's estimated tasks in the free work gaps, with Accept and Accept all
- **Titles**: a task shows its title, else the first non-blank line of its text (120 characters), else "Untitled"
  (`shared/fixtures/shown-title.json`)
- **Setup** (`desktop/app/src/hub/setup/`, on the phone `codex/setup/`): what AgentView still needs, on Home in Needs you,
  on the phone under the chats that need you: each row of `GET /api/setup` that is not ok, as one sentence with one button. With nothing to do it does not show. It is read when Home
  opens and when the window becomes the active one, at most once a minute, and again after Try again,
  Check again or a sign-in. Reconnect opens the connectors on claude.ai, a terminal action runs in the chat's terminal,
  Show address opens Settings > Macs, and Show accounts, on the row for two Claude accounts with the same login, opens
  Settings > Models. On the phone Reconnect opens claude.ai on the Mac and a terminal action copies its
  command
- **Sign in** for Claude shows Open page and Copy link, with which browser to open it in: the browser approves the account
  it is already signed in to, so nothing opens on its own. The page then shows a code to paste in the row. For Codex its
  page opens at once and asks for the code the row shows, and the row asks the server if it went through when the window or the phone app becomes active again,
  or on Check. Cancel ends it, a failure says why with Try again; one the server no longer knows says "This sign-in is
  over". Settings > Models has the same sign-in for each Claude account
  ([models.md](models.md#personal-and-work-claude-accounts)) and, on the desktop, for Codex
- **Desktop**: a task row opens the task on Tasks, a meeting row the meeting, and the circle marks a task done. It has no
  row menus or Undo
- **Phone**: the inbox (`codex/overview/InboxLogic.kt`), in this order. A section without rows does not show, and with
  nothing at all Home shows one line
  - **Needs you**: up to 3 chats and builds, open or closed, that need you, failed or finished since you looked, in the
    order of [What needs you](layout.md#chat-lists), with what each asks or last said, or Failed. A tap opens the chat,
    "N more in Sessions" the list. Running chats are only counted in the status line
  - **Setup**: the rows above
  - **Asks from people**: the 5 newest open Slack and mail asks without a date, those of one person together, then "N
    more in Tasks". The circle or a swipe right is Done, a swipe left Not mine. Reply opens the task when it has a draft
    to send in Slack, else the thread. A snoozed ask moves to its day
  - **Today**: the same list as above. Rows swipe and have the Tasks menu
  - **No date**: the 5 newest other tasks without a date, in place of the "N without a date" row, then "N more in Tasks"

### Ask bar

Text that ends in ? or starts with what, how, can and the like opens a new chat; anything else becomes a task
(`shared/fixtures/question.json`, on the phone `codex/AskModeLogic.kt`). A chat gets
the open items and the recent meetings' commitments (work), or the next days of personal meetings (personal), in the
guessed profile. Typed text shows the Task or Ask the agent and Work or Personal chips, and a tap switches each; on the
desktop an empty bar shows one recipe on Home and Tasks, none elsewhere: Prep
next meeting within an hour of one, Draft my weekly update on Thursday and Friday afternoons, else Plan my day, What's
next or Wrap up my day.

On the desktop a question that does not reach the server goes back in the bar with one line saying why, and the page
stays; the chat opens once the server has it.

On the phone the bar is under Home (`codex/overview/AskBar.kt`) and grows to 4 lines. A task is read as Add task reads
it: "call the bank tomorrow 10" is due tomorrow at 10:00, shown beside the chips while you type, and the message after it
has Undo. A photo or a canned question from / is always for Claude unless you tap the chip. Messages show above the bar
and above a chat's composer, also with the keyboard open. On the desktop a new task is undated.

The phone's bar also has a mic. Phone dictation keeps listening through pauses until tapped again, or a minute without a
word (`Voice.kt`).

### Tasks

What both clients show:

- The groups Overdue (Move all to today), Today, To review, Later, No date and a folded Done with Clear
  (`shared/fixtures/task-days.json`). The days between are This week on the desktop and one group per day on the phone.
  The phone has one group per thread source, with 3 rows, then "N more"; channels come first by name, then Direct
  messages, then Mail (`task-groups.json`). The desktop puts those asks first in No date
- A row's meta is the time, then at most one of Repeats, the checklist count or priority (desktop), or where the task came from:
  the meeting's title or "Slack · <person>" (`task-origin.json`). A task the hub's done check closed reads "Closed by
  Codex · <reason>" with its evidence, and one it could not prove reads "Maybe done"
- "- [ ]" lines in the notes are the checklist (`task-checklist.json`)
- Select with Done, Move to tomorrow, Snooze and Delete for all picked rows
- Search over every task and note of the profile ([Search](#search))

**Desktop** (`desktop/app/src/hub/tasks/`): the header has the number of open tasks, Search, the filter menu (All, Work or
Personal), List or Week (`week-board.json`) and Add task. The keys are in [keyboard.md](keyboard.md); they act on the
task of the open sheet, else only on a listed task.

- The strip over the list (`week-strip.json`) has the number of tasks per day, and a dot on a day with meetings. A click on
  a day shows only that day, and the week marks it; a second click or Escape shows all again
- The week takes the page's width. A day is at least 150 px wide, and in a narrower page the week scrolls sideways from
  Today. Overdue tasks are in Today, with how late they are in red. The arrows move between its cards and Enter, `d`, `s` and
  Delete act on the card, as in the list; Escape goes back to the card from its sheet
- After No date comes Waiting on others: undated tasks whose title starts with "Waiting on" or "Waiting for". Overdue shows
  5 rows and the other groups 7, then "Show all N"; Today always shows all
- ⌘-click, `x` or Select in the row menu starts a selection. `d`, `s` and Delete then act on all picked rows, and taking out
  the last one ends it
- A row opens the sheet on the right with no field focused, so a letter never lands in the title: `d`, `s` and Delete act
  on its task and Enter edits the title. The check in front of the title is Done, or Reopen on a done task; a task to review
  has Accept and Dismiss. Due (Today, Tomorrow, Next week, No date), Estimate and Repeat are one line each and show their
  choices on a click. Estimate shows only when the title has one, and Repeat is in the "…" menu, with Delete, until it is
  set. The note has a frame only while it is typed in. "+ Step" adds a step, and an empty note is "+ Description" at the
  end. In a narrow page the sheet takes the whole page
- The note's field has only the text around the steps and the "Repeats:" line, which have their own rows. A save puts what
  was typed back between them and leaves every other line as it was; text typed right where steps stand goes before them.
  A "- [ ]" line typed in the note becomes a step (`desktop/app/src/hub/tasks/parts.rs`)
- An estimate such as "~2h" is not shown in the title, here and on the other pages. The saved title keeps it, at the
  end once the title or the estimate is edited, and a "~30m" typed in the title replaces it
- A task due at 00:00 has only a day and shows no time. Moved to today, it still has only the day; a task with a time that
  has passed gets the time it is now
- Add task reads a time, a repeat, an estimate and tags in the line ("friday 10", "every monday 9", 30m, #tags) and shows what
  it read under the field (`parse-when.json`, `quick-add.json`). The task goes to the shown profile, else to work
- Repeat has None, Daily, Weekdays, Weekly, Monthly and Skip to the next time. Done, also on Home and for a selection, adds
  the next copy, and a new due time moves the rule (`cadence.json`)
- The row menu (the button at the row's end, or a right click) has Open, Select, Move to today when late, Snooze, Tomorrow, Not
  done or Restore, Move to the other profile and Delete. The week's cards have it on a right click
- An open task is dragged to another place in Today, a picked day or No date, to a day in the strip, or to a column of the
  week. It keeps its time of day; within a day the parts of the day keep their order
- The filter menu picks the profile for the list, the strip, the week and the search. While searching it also has the
  filter words, such as `is:done`
- The empty search field lists the recent searches, the same ones as on Search
- Every action shows a note with Undo, for the last action only; ⌘Z does the same. A task edited again since then keeps that edit

It has no reminders, priority or tag fields, estimate suggestions, time log, focus timer, drafts or History.

**Phone**:

- The + opens a quick-add sheet with title, description, date and profile; it stays open for the next task. It reads
  "friday 10", "next tue 3pm", "in 3 days 3pm", "end of week" and repeats (`parse-when.json`)
- A row swipes right for Done and left to snooze, far left to delete. The row menu has Open, Move to today, Snooze,
  Tomorrow, Move to the other profile and Delete, and a long press starts selection
- The task sheet opens with what you act on: title and notes (8 lines until tapped), the checklist, the draft reply, the
  due date (`date-sheet.json`) and the buttons. Under them are Snooze, Repeat with Skip to the next time, Add subtask, the
  links in the notes with their page titles (`/api/link-title`), and Related last (`taskParts` in `CodexLogic.kt`)
- Priority, tags, reminders, estimates and time spent are not shown. They still sync, and an edit leaves them as they are
- Its buttons are Done, or Mine and Not mine on a task to review, the source, Open meeting and Ask the agent. The More menu
  has Start a chat, which opens a coding chat with the task as its first message (`task-chat-prompt.json`), Tidy (the
  hub's parse cleans the title and notes and reads a due time), Copy draft, Move, Not mine on an ask, and Delete
- "Is this yours?" rows have Mine and Not mine
- Picking a new due time for a repeating task moves its rule with it (`cadence.json`)

Rules the hub and server keep:

- No source adds an ask, promise, job task or meeting action again when an item with a similar title (and the same person)
  is open or suggested, or was closed in the last 30 days ([assistant.md](../assistant.md), Cross-source dedupe)
- A Slack or Gmail ask is an open task in its source group, one per thread, with its draft and up to 3 `solutions`. A
  dismissed thread is not added again. The Slack scan does not suggest an ask in a DM where I sent the last message
- An unassigned meeting action is dropped 14 days after its meeting, never one with `keep-open`
  (`dropStaleUnassigned` in `assistant/src/meetings/transcripts.ts`). Not done on a task the done check closed adds
  `keep-open` for 14 days
- A task a chat creates with `data_write` has the source `chat` and a link to that chat
  (`shared/fixtures/chat-session-of.json`)
- Goal rows and the tasks' `goal` links stay in the database but show nowhere

**Approvals** on the phone: every yes or no is an `ApprovalCard` with the exact text that goes out, its To line, Not now
and one button named for the act. An open Slack ask with a draft shows "Reply in Slack" or up to 3 Suggestions
(`suggestions.json`); Send posts the text as shown. A meeting action to review is the same card.

### Slack summary

On the desktop Home has a card after Today: one line for each of the first 3 channels in the latest Slack brief, with
how old it is. A click opens the page. The channel is a heading with #, else the chat a line links to, else the heading
above it. Without a brief there is no card (`hub/summary/brief.rs`).

The page (`desktop/app/src/hub/summary/`) says when Slack was last summarized. Below stand the asks to review under Waiting
for you, the latest brief with its lines by channel, and Chats read: direct messages, channels, and threads with a mention
of you, each with its last message. Today, This week, Last week and This month choose the chats by their last message. An
ask opens the task, and a line or chat opens Slack. Copy takes the brief as Markdown, and Summarize posts
`/api/assistant/slack/summary`.

### Search

Tasks' search and the Search page use one task search, run on `shared/fixtures/task-search.json` by every side.

- A task or note matches when every query word is in its title, notes, people, source or tags. A # word matches tags only
- An @person word also finds meetings with that person, and is a required word for library pages, claims and routines
  (`meeting-search.json`, `wiki-job-search.json`)
- Filters in the query narrow task hits: `is:open`, `is:done`, `is:note`, `is:review`, `is:unassigned`, `due:today`,
  `due:overdue`, `due:week`, `#tag` and `@person`. An unknown value stays a plain word. Filter chips add and remove them;
  one `is:` and one `due:` can be on together
- Open and suggested tasks come first, then unassigned, notes and done. In each group rows with every word in the title
  come first. Meetings rank by title, then today's, upcoming and past. Library and routine hits rank by title, then newest
- Matched words are bold; a snippet shows only when the title has none of them (`search-marks.json`, `snippet.json`)
- On the desktop a meeting found by a decision or a person shows that decision or the names as its snippet
- Scope chips All, Tasks, Meetings, Decisions (desktop), Transcripts, Library and Routines show their counts. All shows 5 per group with Show
  all; a scope shows 50 at a time. A scope without hits falls back to All
- Transcript hits come from the hub, which keeps each transcript's text
- A blank field shows the 5 last searches with Clear (`search-recent.json`), on the phone also Recently opened, kept per
  device. The desktop keeps them in `gpui-search.json`, which Search and Tasks share

On the desktop the field has the focus. ↑ and ↓ mark a hit without leaving it, and Enter opens the marked hit, or the first
one. / or Escape goes back to the field. The filter chips are in a menu beside the field, on the Tasks tab and while one is
on. A hit names its profile only when Personal hits show too, and a task due on a day without a time shows only the day. A
transcript hit opens the meeting at the match.

Decisions is a group of its own on the desktop, newest first. Every word must be in the decision or its meeting's title, and
an @person must have been in the meeting. The muted line has the meeting, its day and "Maybe changed" as in Meetings'
Decisions, and a decision opens its meeting at that line. A meeting found only through a listed decision shows on the
Meetings tab, not on All.

### Related while writing

On the phone, typing in a task or in a meeting's notes shows up to 3 wiki claims, past meetings and Slack tasks of the
same profile that share at least two key words with the line. A task sheet also shows up to 5 past meetings and Slack
tasks related to its title and people (`shared/fixtures/related-to-task.json`).

### Meetings

The hub imports the calendar every half hour. In each day, two or more routine meetings (in a series, with no notes,
recording, summary or actions) fold into one row (`shared/fixtures/meeting-fold.json`); the desktop never folds today's. The filter button beside the
search has Mine, With actions, Not recorded and Series, and on the desktop the tracked topics and Track a topic.

A meeting's page has Join, my actions, those to review, the summary with its pinned text, the decisions, Prep before it
starts, my notes with the 1:1, Standup and Decision templates (`notes-templates.json`), what others took on, the people and
the transcript with a search. The summary's format comes from `summary-template.json`. Links in the transcript keep their
text (`readable` in `assistant/src/meetings/transcripts.ts`). A meeting without a transcript is retried 8 times, or 2 when
the previous meeting of the same title had none.

**Prep** has my open actions, decisions and open questions from the related meetings. Copy agenda copies all of it as a
Markdown checklist without a model call.

**Series** (2 or more past meetings with the same title): cadence, people, what is open across it and the occurrences.
**Person**: their commitments, open questions, decisions with Copy, and meetings. Questions stay
listed until resolved; resolved keys are kept in `~/.agentview/questions-resolved.json` (newest 500).

**Points to raise** (desktop) with a person wait for the first meeting with them after they were raised, show in its Prep
and on the person's page, and count as raised once that meeting ends.

**Desktop** (`desktop/app/src/hub/meetings/`):

- The list starts with Now and next (`groups.rs`): what runs and the next one today, with the people and Join from 10
  minutes before the start until the end. Then come Today, Tomorrow and each day of the next week, and under Earlier
  every day behind, newest first. A past row says what came out of it: "2 decisions · 1 action for you"
- What a search or a filter finds stands in the same day groups, without Now and next and with all coming days. A meeting
  whose transcript has the words shows the line and opens at it
- A meeting's title, time, Join, Copy and Calendar stay in view while the page scrolls. "3 people" has the names in its
  tooltip, and a click lists them to open a person's page
- Before a meeting and while it runs the page starts with Prep, 7 rows until Show all, and Notes. After it come the
  summary, Decisions, My actions, To review, They took on, Notes and Links, and once there is a transcript that, closed
  until a click. A part without content does not show, but a past meeting without a summary says why
- Notes save 0.8 s after typing and on leaving the field, and then say "Saved" for 2 seconds. The templates show while the
  field is empty
- Add an action, at the end of the page, opens a field that reads a due time from the text; Write notes is there when the
  notes do not show. Unticked `- [ ]` lines in saved notes get an Add actions button
- A meeting opened at a decision or a transcript line scrolls to it and marks it for 2 seconds
- A series' page says when the next meeting is, then has Still open, its decisions under the day of each meeting, and all
  its meetings. A decision looks and opens as in Decisions, with "Maybe changed" on an older one
- On a person's and a series' page each group shows 7 rows until Show all. Back from a meeting opened there returns to the
  same scroll place with the same groups open
- A click on an action opens it on Tasks
- An action's row menu has Edit (opens it on Tasks), Snooze, Not mine, Assign, New Linear issue, Copy as message and Delete
- On a meeting's page the row menu of a decision, an open question, or what someone took on has Make task and Raise with a
  person. A pinned text has Make task and Unpin
- A meeting's row menu has Open, Open calendar, Open series and Copy as Markdown
- Each change shows a line with Undo until another change or page replaces it
- Beside List, the head has three more modes. **Decisions** has one group per meeting, newest first, under This week, Last
  week and the months. The search covers the decision, the meeting's title and its people, and works together with a person
  and a series; Escape clears all three. When a later decision of the same series passes the Library's Maybe changed rule,
  the older one is muted and links to it; Hide changed in the series menu leaves those out. A click opens the meeting at the
  decision. The icon copies what shows as Markdown, and a row's menu has Copy, Open meeting and Add to Library, which
  proposes the decision on the page it or its meeting names, or on a new proposed page with the meeting's name
- **Load** says how many hours of this week go to meetings, coming ones included, and how far that is from the average of the
  earlier weeks with meetings, over a bar for each of 8 weeks. Where the time goes has the series of the last 4 weeks with
  their hours, how often and how long they met, and the decisions and actions that came out. It is sorted by hours or by Least
  came out of it. Most time with is folded under it, and the foot says how many of the meetings were recorded
- **Week** is a report of one week, Monday to Sunday: Done, Decided (by meeting, as in Decisions) and Still open. Still open
  has each task once with why: it waits on someone, slipped from a day of this week, comes from a meeting of this week, was
  moved 3 times or is over 30 days old. Sent mail without an answer is there too. `‹ ›` steps to earlier weeks, which have
  only what belongs to them. The icon copies the report as Markdown, and the row menu of what waits on someone has Copy a
  nudge
- Track a topic keeps words as a chip on this Mac (`gpui-topics.json`) with how much is new since the last look. A chosen
  topic narrows the list; one alone also shows its open questions and its history of meetings, decisions and claims
- The person page starts with their Slack DM summary, Waiting on you, Unanswered mail and open tasks, and ends with the
  Library claims that name them (`person-inbox.json`)

It has no Unassigned and Not mine lists, and a person's page has no pinned texts or Copy as Markdown.

**Phone**, in addition:

- A meeting's page opens with what fits its time (`meetings/MeetingPart.kt`). Before and during it: Join, Prep and My
  notes. After it: the summary, then the actions. A section without content does not show; after a meeting Write notes in
  the header's menu opens the notes
- An event without other people or a call link opens a short Event page
- An action swipes right for Done and left to Not mine. Its menu has Assign, Snooze, Edit, New Linear issue (opens Linear's
  form in the browser), Copy as message and Delete with Undo
- More on a meeting has Add an action, Context (earlier meetings, attendees), Unassigned, Others took, Not mine,
  the Transcript and Ask about this meeting (`meeting-ask-text.json`). Ask the agent and Copy as Markdown are in the header
- The person page starts with their Slack DM summary, Waiting on you, Unanswered mail and open tasks, and has the claims
  that name them
- It has no log of all decisions, series value or points to raise. A meeting's own decisions are on its page

### Board

A planning board of cards in Ideas, Planned, Building, Check, Done and Dropped that only move by hand. The rules are in
`shared/board/board.ts` with `shared/fixtures/board-*.json`.

- A card is an `items` row with status `card`, so it syncs and shows in Search but not in Tasks or Today
- The view (layout, lanes, order, Done period, card fields, hidden columns, limits, repo filter) is one `briefs` row
  `board-view`, so every device shows the same board. Defaults: limits Building 2 and Check 5, Dropped hidden
- A card shows its repo, title, priority, the spec's ticked and total boxes and its tokens. Tokens are the sum over the
  linked chats, their later sessions and the builds they started (`POST /api/board`, `server/src/board/`)
- A build chat started on a card's spec in the card's repo links itself to the card (`server/src/board/link.ts`) and never
  moves it

**Desktop** (`desktop/app/src/hub/board/`): the header has Board or List, the filter menu and Add card. The menu has the
repo, the order, Lanes by repo and the Done period. The columns share the page's width down to 190 px each, then the board
scrolls. One line at the foot names what is hidden, "Dropped and 2 cards hidden", with Show all, which also ends the repo
filter and the Done period; an empty hidden Dropped column does not count. A card shows tokens once some are used. A column
header has its count or limit, + and Hide, and only Building has a dot. Arrows move the cursor, ⌥ with an arrow moves the
card and Enter opens the sheet: title, column, priority, repo, spec, tokens, linked chat count, Drop and Delete with Undo.
It has no drag, card menus, tags, linked chat list, and no way to set limits or card fields.

**Phone** (`codex/board/`): Display has the same choices plus the card fields and column toggles. Columns snap one at a
time. A long press picks a card up to drag it, and the card menu has Open, Move to, Priority and Delete. The sheet
has every field, the specs of the repo (`GET /api/board/specs`), the pull request and the linked chats. Read-only mode has
only Open.

### Library

The wiki is built from claims with sources (Slack, Linear, PR, Doc, Meeting, Chat). A page belongs to Teams, Projects,
People, Practices or Pages; claims without a page are Memory, which has its own page.

- **Index**: a search over pages and claims, New page, Propose claim (phone), Ask (a new chat with the claims), Review,
  and the sections with Needs review marks. Memories are left out of the index and of Review
- **Index on the desktop**: the claims to review, then Recently changed (the 5 pages whose title, summary or claims were
  edited last, left out when there are no more than 5), then the sections, 7 pages each until Show all. A row shows the
  page's newest claim, after the day in Recently changed, and Needs review at its end in every list. A search lists claims first, with the words marked and the page's name below, 7 until Show all,
  then pages; a click on a claim opens its page at that claim
- **Claims to look at**: claims and memories untouched for 90 days (Stale, `stale-claims.json`), claims a later decision may have changed (Maybe changed,
  `drift-claims.json`) and the newest current claims. The desktop index has them as a folded Needs a look, 3 each until
  Show all; it also has Archived with Restore. On the phone Review has a chip for each, with Confirm and Retire
  on a stale claim, and a search lists the archived pages it matches with Restore ("archived" lists all of them)
- **Page**: claims by heading, with what they replaced, similar claims (`similar-claim.json`) and the tasks and meetings
  that mention the page (`claim-mentions.json`), and a folded Older. A page with proposals has Approve all and Reject all.
  On the desktop it reads as text, each claim over its source and date; a source that all claims of a heading have stands
  once under them. The header says when the page last changed and has Propose, with Ask and Archive in its menu
- **Claim actions**: Approve, Reject or Replace it on a proposal; else Confirm when stale, Edit, Cite, Resolve on a contested
  claim, Retire or Restore, each with Undo. Contest is on the desktop only. There the first ones are icons on a page's
  claims, on hover and on the claim the arrow keys are at, and all are in the claim's menu (… or a right click), with Open for a
  source that has a link
- **Memory** never expires by age: a memory over 90 days old stays in the list, with Confirm. It has Remember, which saves a live claim at once and replaces one it restates; a page has Propose, which saves
  a proposal for Review
- **Review** lists every proposal for a page with filter chips per source, and leaves a proposed memory to the Memory page; picked claims are approved, or rejected with a
  reason, in one step (`review-batch.json`)
- **Review on the desktop**: one claim has the focus. A approves, R rejects, S skips, and the next one follows; after the
  last come the skipped ones. The bar at the foot has the same three, and acts on the picked claims once there are any. A
  row shows the claim, its page (over the card when it has 2 or more, with Pick all), where it was said as a link, and
  what it replaces. A chat without a name is left out. Undo goes back to that claim. The chips are left out when all proposals are for one page
- The hub proposes claims from meetings and Slack channel decisions of the last two weeks, and up to 3 stated preferences
  from a chat idle for 5 minutes ([codex-wiki.md](../codex-wiki.md)). It does not propose a claim like a rejected one, from
  a source you mostly reject, or about one task, file or ticket

The desktop shows what mentions a claim only on the claim the keys are at. The desktop page is `desktop/app/src/hub/wiki/`; its `desk.rs` holds the claim actions the Memory page uses too; it has no rename, Notes, or opening of a mentioned task or
meeting. The phone also has Notes, Rename, Copy as Markdown, Open chat on a claim a chat proposed, and swipes to approve
and reject. In read-only mode it hides every write.

### Memory (desktop)

What every new chat is told, and the rules and memory files of each folder. The page has its own list in the side column
(`nav.rs`): Overview, Work chats, Personal chats and the folders.

- **Overview** has what needs your OK, then "Still true?" (over 90 days old and not used lately), then how many memories
  reach new chats (`preferences-left.json`). Its search covers memories, folders and files, retired ones too
- **Work chats and Personal chats** list their memories, pinned first, then newest (`memory-groups.json`), or the retired
  ones. The title and search stay while the list scrolls
- **A row** says where the memory came from, when, and its chat as a link when the chat has a name. A suggestion has Approve
  and Reject, and Replace when it is like a memory you have; a memory saved from your words has Undo for 14 days, an old one
  Retire and Confirm. These, Edit, Pin and Retire show on the row under the pointer or with the keys. All have Undo. What replaces a pinned memory is pinned too
- **By keyboard** ↑ and ↓ go through all rows, also those out of view. On a suggestion A approves and R rejects, the next
  one follows, and ⌘Z goes back to it
- **Add memory** saves a memory at once in the profile shown, in place of one it restates
- **A folder** opens with its rules, the global instructions and its memory files, with the marks Conflicts, In wiki
  and Stale (`memory-marks.json`). The folder's own rule file has Edit, a memory file Edit and Forget, both with Undo.
  The files are read when the folder opens and after an edit. A file an agent changed meanwhile is not written over
- A search hit on a memory opens it here

The page is `desktop/app/src/hub/memory/`. The line a chat shows about what it learned is in
[chats.md](chats.md#memory).

#### Memory page on the phone

More > Memory (`codex/memory/`). A `wiki:memory` link and a search hit on a memory open it, at that memory.

- **Groups**, hidden when empty: Needs your OK, You (pinned first, then newest), Still true? (over 90 days old), Projects
  and a folded Retired (`memoryGroups`). One search covers the claims and the files; the menu picks work or personal
- **Line at the top**: how many memories reach new chats, up to 6000 characters (`preferences-left.json`)
- **Row**: the text, when, and the chat it came from as a link. Approve, Edit, Reject, Pin, Retire, Confirm and Restore each
  have Undo. Undo on a rule saved from a chat rejects it with the reason "Undone", so it is not learned again
- **Projects**: the folders with rule or memory files. A folder opens its files, with Edit, Forget and Add a rule
- **Offline**: claims show and change from the phone's copy; files say "Needs the Mac"

### Routines

A routine is a prompt the hub runs on a schedule. Its row shows the schedule in words and the next run. One without
a prompt never runs: its row and page say "No prompt, does not run" in place of the next run, and it is never queued
(`job-no-prompt.json`). On the phone a routine has at most one badge: Running, Queued, Failed or Off. A job held by its
account's usage limit says until when (`job-held.json`). Run now runs it once within a minute, also when it is off.

A job's page has the name, When (`job-schedule.json`), the prompt, Only push when it found something, and its runs newest
first with their output. The hub stores each run's cost. A job with a repo opens an unattended chat in a new worktree
instead, sandboxed to it, and nothing is pushed until you approve it ([autopilot.md](../autopilot.md)).

- **Desktop** (`desktop/app/src/hub/jobs/`): the list has the failed routines first, with the reason in the muted line, then
  the others by their next run, then those that are off (`job_place`). Only a failure has a badge; running and queued stand
  in the muted line. Common cron lines read as words, "Every 30 min, 08-17 on weekdays", and any other shows as it is
  (`cron_words`). Run now shows on hover and in the row's menu, with Delete, which asks first and has Undo. A page has Run
  now, the switch and a menu with Rename and Delete in its header. When is one line that opens to the kind buttons, day and
  time, or a custom line the hub can run (Custom starts as once, an hour from now). Then the runs, each with its result, when
  it started and how long it took. An opened run has its first line in full, then the rest of the output and the cost; a
  failed last run is open from the start. The prompt and the tasks the job added come
  last. It shows the account and where the job runs but cannot change them.
  After Run now the page asks the hub every 5 seconds until the run has ended, so it is seen to start and to end. New
  routine asks for the name, then Enter goes to the prompt; keys in [keyboard.md](keyboard.md#pages). It is saved with its
  first change (`is_change`), and one that is left before that is not kept
- **Phone**: everything that runs by itself is on this page (`codex/jobs/RoutinesUi.kt`, groups and order in
  `RoutinesLogic.kt`): the routines, then Watching with "Reply for me in Slack" ([autopilot.md](../autopilot.md#modes)), In
  chats with the timers and repeating checks agents set in open chats, by their next run (`GET /api/crons`, read when the
  page opens and when a chat starts or ends a turn; a tap opens the chat), and Finished, folded, with the one-off routines
  that will not run again and Delete on each. In chats and Finished are left out when empty. An empty
  list offers four presets. New routine, a preset, and the settings rows and instructions on a routine's page open one
  form (`codex/jobs/RoutineFormUi.kt`): Name, Instructions, Account (Auto runs on the profile's account), Allowed tools
  (`toggle-connector.json`), Repeats, Day, Time and the push switch. Nothing is saved before its button, and only what
  changed is (`job-edit.json`). A one-off or cron schedule shows as Custom and stays unless Repeats is changed. Repo and
  provider keep pickers of their own on the page. A run has Copy output, Search and Ask the agent (`run-ask.json`)
