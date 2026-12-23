# Codex (the hub)

Codex is the assistant part of both clients: Home, Tasks, Meetings and Library, with Board and Routines, Search and the
Slack summary. The data lives on the hub ([assistant.md](../assistant.md)) and syncs to each client, so rules that
exist on both sides are checked by one `shared/fixtures/*.json` list. Rows belong to the work or the personal profile.

## Codex

On the desktop the pages are rows of the Codex view in the sidebar (`desktop/app/src/hub/`), with the Ask bar under each
page. On the phone a Lists button opens a drawer with Home, Tasks, Meetings, Library, Routines and, under Other, Board
and Status. Show (All, Work, Personal) is behind the Search page's filter icon and in Status under Settings,
and holds for every page.

The phone's Status sheet (`codex/overview/StatusSheet.kt`) opens from the drawer and from Home's last line. It starts
with the Setup rows, then has Activity, Routines and Settings with Sync now, a paused scan's reason and each scan, where
the failed scans come first and a calendar has Reconnect. While the hub cannot be reached a banner says how old the data
is. While a scan is held by an account's usage limit, a line names it and the time the limit ends. On the desktop a line
under the Ask bar says "Not synced, your changes stay on this Mac: ..." until a sync succeeds; edits are kept and sent
then.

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
page has its own), for Memory's new memory, edit and file edit, and for a new task, a task's new checklist item
and a new card's title (one per column and lane). Enter on a claim that another device changed meanwhile shows the same line instead of saving; after
Keep mine, Enter saves. Travel's trip and home address forms do the same: Save first reads the trip from the server, sends
its newer value for a field that was not typed in, and shows the line under a field that changed on both sides.

### Home

- **Needs you and Running** (desktop, `desktop/app/src/needs/`): first on the page, up to 3 chats and builds of every
  project that need you, failed or finished since you looked, in the order of [What needs you](layout.md#chat-lists).
  A row has the title, the project and what the chat asks, "Failed" or its last line; a closed chat has no last line and
  says "Finished". Under it, one line for each of up to 3 running chats: the title, what it works on (a build's task, else
  what the chat says it does), and its progress with its number of agents. A click opens the chat, "N more in Sessions"
  the Sessions list. While the page is open rows keep their order and a new one goes last. A list without rows does not
  show. An empty chat has the same Needs you list, without Running
- **Today** (desktop) has the overdue tasks, then the rest of today's meetings and the timed tasks in time order, then the date-only
  tasks due today. Undated tasks are one last row "N without a date" that opens Tasks. Three or more overdue tasks fold
  into "N overdue", with Move overdue to today in the header. Seven rows show, then "N more in Tasks"
  (`shared/fixtures/today-rows.json`)
- An event on both calendars shows once. A running meeting is marked Live; in the 10 minutes before the start a meeting
  with a link has Join. Once a task is done the header shows "N of M done"
- **Morning brief**: a card or row while today's brief is unread, with a live headline ("Now: 2 meetings left, 3 tasks
  open"). It leaves out meetings that ended and tasks closed since; nothing is written back
  (`shared/fixtures/morning-live.json`). Read briefs are kept per device
- **Plan your day** (desktop) proposes slots for today's estimated tasks in the free work gaps, with Accept and Accept all
- **Titles**: a task shows its title, else the first non-blank line of its text (120 characters), else "Untitled"
  (`shared/fixtures/shown-title.json`)
- **Setup** (`desktop/app/src/hub/setup/`, on the phone `codex/setup/`): what AgentView still needs, on
  the desktop on Home under the chats that need you and above the box of an empty chat: each row of `GET
  /api/setup` that is not ok, as one sentence with one button. On the phone the rows are in the Status sheet. With nothing to do it does not show. It is read when Home
  or an empty chat opens and when the window becomes the active one, at most once a minute, and again after Try again,
  Check again or a sign-in. Reconnect opens the connectors on claude.ai, a terminal action runs in the chat's terminal,
  Show address opens Settings > Macs, and Show accounts, on the row for two Claude accounts with the same login, opens
  Settings > Models. On the phone Reconnect opens claude.ai on the Mac and a terminal action copies its
  command
- **Sign in** on the desktop: Claude shows Open page and Copy link, with which browser to open it in: the browser approves the account
  it is already signed in to, so nothing opens on its own. The page then shows a code to paste in the row. For Codex its
  page opens at once and asks for the code the row shows, and the row asks the server if it went through when the window becomes active again,
  or on Check. Cancel ends it, a failure says why with Try again; one the server no longer knows says "This sign-in is
  over". Settings > Models has the same sign-in for each Claude account
  ([models.md](models.md#personal-and-work-claude-accounts)) and for Codex
- **Sign in** on the phone (`codex/setup/SignInPage.kt`) is a page with one step at a time, from Settings > Accounts or a setup
  row. The sign-in page opens in the browser at once, and Copy link is for another browser or a private window. For Claude,
  Paste code takes the code from the clipboard and sends it; a link or a sentence is not sent. For ChatGPT the page shows the
  code to type and asks the server when the app comes back. The code is in no saved state, log or error
- **Desktop**: a task row opens the task on Tasks, a meeting row the meeting, and the circle marks a task done. It has no
  row menus or Undo
- **Phone**: what needs you, then the day (`codex/overview/HomeLists.kt`). The title is the date. A part without rows
  does not show, and with nothing at all Home shows one line
  - **The meeting** that is on or starts within 30 minutes is a card with Join
  - **Needs you**: chats that wait for an answer, open Slack and mail asks without a date, and tasks to confirm, in that
    order with the asks that have a drafted reply first, and the newest first in each. Three rows show, then "Go through
    all N". Failed and finished chats are only in Sessions. The circle or a swipe right is Done, a swipe left Later; on a
    task to confirm the swipes are Add and Not mine. A long press has the rest
  - **Today**: an unread morning brief, then meetings that are not over and tasks by time, then what has no clock time,
    then tasks whose time has passed. Three rows show. The last line, "2 more today, 4 from earlier days", opens Tasks
  - A task or ask with an `assignee` is not on Home; Tasks has it under Waiting on others
  - **A fault** is one muted last line, "Work calendar is not syncing", that opens Status. A part that was never set up
    is only in Status
- **Go through** (phone, `codex/overview/GoThrough.kt`) shows what needs you one at a time over the whole screen, in Home's
  order as it was when it opened. An ask has its message, the drafted reply with Edit and Send, or Write a reply (in the
  app for Slack, in the thread for mail), and Done, Later and Not mine; a chat has its own answers and Open chat; a task to
  confirm Add and Not mine. After an action the next slides in, and Undo slides back. A swipe goes on without deciding.
  Only a tap on Send posts a reply; text typed and not sent is kept as the draft. From Tasks it goes through
  every row of From people, also one that was put off before it was confirmed. The Memory page opens it with only the
  memories that wait for approval; Home does not count those

### Ask bar

Text that ends in ? or starts with what, how, can and the like opens a new chat; anything else becomes a task
(`shared/fixtures/question.json`, on the phone `codex/AskModeLogic.kt`). A chat gets
the open items and the recent meetings' commitments (work), or the next days of personal meetings (personal), in the
guessed profile. Typed text shows the Task or Ask the agent and Work or Personal chips, and a tap switches each; on the
desktop an empty bar shows one recipe: Prep
next meeting within an hour of one, Draft my weekly update on Thursday and Friday afternoons, else Plan my day, What's
next or Wrap up my day.

On the desktop a question that does not reach the server goes back in the bar with one line saying why, and the page
stays; the chat opens once the server has it.

On the phone the bar is under Home and Tasks (`codex/overview/AskBar.kt`) and grows to 4 lines. A task is read as Add task reads
it: "call the bank tomorrow 10" is due tomorrow at 10:00, shown beside the chips while you type, and the message after it
has Undo. A photo or a canned question from / is always for Claude unless you tap the chip. Messages show above the bar
and above a chat's composer, also with the keyboard open. On the desktop a new task is undated.

The phone's bar also has a mic. Phone dictation keeps listening through pauses until tapped again, or a minute without a
word (`Voice.kt`).

### Tasks

What the clients show:

- On the desktop, the groups Overdue (Move all to today), Today, one group per thread source, To review, the later days, Later, No date
  and a folded Done with Clear (`shared/fixtures/task-days.json`). A thread group shows 3 rows, then "N more"; channels
  come first by name, then Direct messages, then Mail (`task-groups.json`)
- On the desktop, a row's meta is the time, then at most one of Repeats, the checklist count or priority, or where the task came from:
  the meeting's title or "Slack · <person>" (`task-origin.json`). A task the hub's done check closed reads "Closed by
  Codex · <reason>" with its evidence, and one it could not prove reads "Maybe done"
- "- [ ]" lines in the notes are the checklist (`task-checklist.json`)
- Select with Done, Move to tomorrow, Snooze and Delete for all picked rows
- Search over every task and note of the profile ([Search](#search))

**Desktop** (`desktop/app/src/hub/tasks/`): the week strip (`week-strip.json`) sits over the list, and Search, Week, Select and Add task in
the header. A click on a day in the strip opens the week (`week-board.json`) with that day in view and marked. A row opens the sheet on the
right with title, description, checklist, the due presets Today, Tomorrow, Next week and No date, the repeat, Done,
Accept or Dismiss, Reopen and Delete. In a narrow page the sheet takes the whole page. The keys are in
[keyboard.md](keyboard.md); they act only on a listed task.

- Add task reads a time, a repeat, an estimate and tags in the line ("friday 10", "every monday 9", 30m, #tags) and shows what
  it read under the field (`parse-when.json`, `quick-add.json`). The task goes to the shown profile, else to work
- Repeat has None, Daily, Weekdays, Weekly, Monthly and Skip to the next time. Done, also on Home and for a selection, adds
  the next copy, and a new due time moves the rule (`cadence.json`)
- The row menu (the button at the row's end, or a right click) has Open, Move to today when late, Snooze, Tomorrow, Not
  done or Restore, Move to the other profile and Delete. The week's cards have it on a right click
- An open task is dragged to another place in a day or No date, to a day in the strip, or to a column of the week. It keeps
  its time of day; within a day the parts of the day keep their order
- All, Work or Personal in the header picks the profile for the list, the strip, the week and the search
- The empty search field lists the recent searches, the same ones as on Search
- Every action shows a note with Undo, for the last action only. A task edited again since then keeps that edit

It has no reminders, priority or tag fields, estimate suggestions, time log, focus timer, drafts or History.

**Phone**:

- The groups From earlier days, Today, From people, Coming up, No date and Waiting on others, without counts
  (`TaskGroups.kt`). Every open task is in one of them. From earlier days and From people show 2 rows, the rest 3, then
  "Show N more". What was done today is one muted line at the end, which opens with Clear done
- From people holds the asks you have not answered and every task that is not confirmed yet. A task with an `assignee` is
  under Waiting on others, and an ask put off to a later day is under Coming up
- A row is the ring, the title without its estimate, one muted line and at most one time. Late is counted in days, "6
  days late"; a time that passed today is not late. "Move all to today" is on a long press of the From earlier days
  heading and at the end of the opened group, and Confirm all and Dismiss all are on a long press of From people
- A row swipes right for Done and left for the next morning. A long press has Mine and Not mine where they apply, Move to
  today, Snooze, Select, Move to the other profile and Delete. Putting off a task confirms it
- The box at the bottom adds a task (Ask bar). The quick-add sheet, with title, description, date and profile, opens from
  the app's shortcut. Both read "friday 10", "next tue 3pm", "in 3 days 3pm", "end of week" and repeats
  (`parse-when.json`)
- A task's page (`TaskPage.kt`) is the title with its ring, the note as formatted text, the steps to tick, and a draft
  reply for a task from a person. Then one row for each of When, Repeat, Estimate and From that has a value
  (`taskFacts`); When always shows. At the bottom are Later, Ask agent and Done
- A tap on the title or the note edits it in place, and "+ Note" and "+ Step" show only then. The estimate ("~30m") is
  not in the field and the repeat rule is not in the note, and an edit keeps both. A text that another device changed
  meanwhile asks which one to keep
- When and Later open the same choices (`whenChoices`): the free gaps between today's meetings, In 1 hour, In 3 hours,
  Tonight until 19:00, Tomorrow unless a work task would skip the weekend, Next week, Pick a date (`date-sheet.json`),
  and No date when one is set
- The More menu has six entries at most and the rest behind More: what is not set (Repeat, Estimate), Skip to the next time of a repeating task, Tidy (the hub's parse
  cleans the title and note and reads a due time), Mine and Not mine, Start a chat, which opens a coding chat with the
  task as its first message (`task-chat-prompt.json`), Related, Copy draft, Move and Delete
- Picking a new due time for a repeating task moves its rule with it (`cadence.json`)
- Priority, tags, reminders and time spent are not shown. They still sync, and an edit leaves them as they are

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

**Approvals** on the phone: a drafted reply shows the exact text that goes out with Edit and one button that sends it, the
same in Go through and on the task's page (`codex/DraftedReply.kt`). A Slack ask can have up to 3 suggestions
(`suggestions.json`); Send posts the text as shown. A task or a meeting action to confirm is a row with the ring in the
colour of what needs you: a tap on the ring or a swipe right adds it, a swipe left is Not mine.

### Slack summary

On the desktop Home has a card after Today: the latest Slack brief, how many asks wait and Summarize. The brief opens the
page. Without a brief and asks there is no card (`hub/summary/card.rs`).

The page has Date (Today, This week, Last week, This month) and Status rows, Completed and Not completed tasks with a Copy
as Markdown, the latest Slack brief from Sonnet, the Slack chats read lately and Summarize, which posts
`/api/assistant/slack/summary`. The date chooses the tasks and the chats, a chat by its last message
(`desktop/app/src/hub/summary/`).

### Search

Tasks' search and the Search page use one task search, run on `shared/fixtures/task-search.json` by every side.

- A task or note matches when every query word is in its title, notes, people, source or tags. A # word matches tags only
- An @person word also finds meetings with that person, and is a required word for library pages, claims and routines
  (`meeting-search.json`, `wiki-job-search.json`)
- Filters in the query narrow task hits: `is:open`, `is:done`, `is:note`, `is:review`, `is:unassigned`, `due:today`,
  `due:overdue`, `due:week`, `#tag` and `@person`. An unknown value stays a plain word. Filter chips add and remove them;
  one `is:` and one `due:` can be on together. The phone's Search page has them behind the filter icon beside the field,
  under Show; one that is on leads the row of scope chips, and a tap on it there takes it off
- Open and suggested tasks come first, then unassigned, notes and done. In each group rows with every word in the title
  come first. Meetings rank by title, then today's, upcoming and past. Library and routine hits rank by title, then newest
- Matched words are bold; a snippet shows only when the title has none of them (`search-marks.json`, `snippet.json`)
- Scope chips All, Tasks, Meetings, Transcripts, Library and Routines show their counts on the desktop. All shows 5 per
  group with Show all (Show N more on the phone); a scope shows 50 at a time. A scope without hits falls back to All
- Transcript hits come from the hub, which keeps each transcript's text
- A blank field shows Recent searches and Recently opened, 5 each with Clear (`search-recent.json`), kept per device. The
  desktop keeps them in `gpui-search.json`, which Search and Tasks share. The phone has Recently opened behind one line

On the desktop Enter in the field moves into the hits, and / or Escape goes back. A transcript hit opens the meeting at the
match.

### Related while writing

On the phone, typing in a task or in a meeting's notes shows up to 3 wiki claims, past meetings and Slack tasks of the
same profile that share at least two key words with the line. Related in a task's More menu has up to 5 past meetings
and Slack tasks related to its title and people (`shared/fixtures/related-to-task.json`).

### Meetings

The hub imports the calendar every half hour. The desktop's list has Today, Next 7 days and a folded Earlier. In each day,
two or more routine meetings (in a series, with no notes, recording, summary or actions) fold into one row
(`shared/fixtures/meeting-fold.json`). Chips narrow the past list: Mine, With actions, Not recorded and Series.

A meeting's page has its meta, Join, my actions and those to review, Summary with its pinned text, Decisions, Prep before it
starts, my notes with the 1:1, Standup and Decision templates (`notes-templates.json`), what others took on, the people and
the transcript with a search. The summary's format comes from `summary-template.json`. Links in the transcript keep their
text (`readable` in `assistant/src/meetings/transcripts.ts`). A meeting without a transcript is retried 8 times, or 2 when
the previous meeting of the same title had none.

**Prep** has my open actions, decisions and open questions from the related meetings. Copy agenda copies all of it as a
Markdown checklist without a model call.

**Series** (2 or more past meetings with the same title): cadence, people, what is open across it and the occurrences.
**Person**: their commitments, open questions, decisions with Copy (20 until Show all), and meetings. Questions stay
listed until resolved; resolved keys are kept in `~/.agentview/questions-resolved.json` (newest 500).

**Points to raise** (desktop) with a person wait for the first meeting with them after they were raised, show in its Prep
and on the person's page, and count as raised once that meeting ends.

**Desktop** (`desktop/app/src/hub/meetings/`): the list search ranks as Search does and groups by day. A meeting whose
transcript has the words shows the line and opens at it. Notes are saved on leaving the field or with Save notes; a click
on a person opens their page.

- My actions ends with a field that adds an action and reads a due time from it. Unticked `- [ ]` lines in saved notes
  get an Add actions button
- An action's row menu has Edit (opens it on Tasks), Snooze, Not mine, Assign, New Linear issue, Copy as message and Delete
- The row menu of a decision, an open question, or what someone took on has Make task and Raise with a person. A pinned text
  has Make task and Unpin
- A meeting's row menu has Open, Open calendar, Open series and Copy as Markdown
- Each change shows a line with Undo until another change or page replaces it
- Beside List, the head has three more modes. **Decisions** is the log of all meetings, narrowed to one person, with Copy as
  Markdown. **Load** has the hours of the last 4 weeks, how many meetings were recorded, who and which series took the most
  time, and the series value over 8 weeks (`series-audit.json`). **Week** has what happened since Monday (decisions, new
  claims, tasks done, open meeting actions), the tasks that slipped or are stuck (moved 3 times or over 30 days old) and who
  I wait on, where a click copies a nudge (`late-promise.json`)
- Track a topic keeps words as a chip on this Mac (`gpui-topics.json`) with how much is new since the last look. A chosen
  topic narrows the list; one alone also shows its open questions and its history of meetings, decisions and claims
- The person page starts with their Slack DM summary, Waiting on you, Unanswered mail and open tasks, and ends with the
  Library claims that name them (`person-inbox.json`)

It has no Unassigned and Not mine lists, and a person's page has no pinned texts or Copy as Markdown.

**Phone**, in addition:

- The list (`meetings/MeetingList.kt`) starts with a card: the meeting that is on or comes next, one line on who waits for
  what, Prepare (a chat that gets you ready) and Join. An all-day event and a focus block are never the card. Then come the
  meetings of the next 7 days by day with the time at the left, 7 rows until Show more, and the three newest that are over
  until Show all. At the end is one muted line each for the open questions and the people you wait for; a row there swipes
  right for Resolve or Copy nudge
- A long press on a meeting has Notes and Open calendar. The magnifier opens the meetings' search, which has the chips,
  and the header's + takes notes for a meeting without a time
- A meeting's page has its name as the title and opens with what fits its time (`meetings/MeetingPart.kt`). Before and
  during it: Join, what others wait for from you, what you wait for (`meetings/MeetingWaits.kt`), then your notes. After it:
  the summary, your actions and the decisions. A section without content does not show; after a meeting Write notes in the
  More menu opens the notes. The headings to start from show while you are in the empty notes field
- The page asks if you are on the room's microphone only from an hour before the start until the end, and only when the
  meeting or an earlier one of its series was recorded in a room. After it the question is in the More menu
- An event without other people or a call link opens a short Event page
- An open action swipes right for Done and left for Later, one to confirm right for Add and left for Not mine; a long press
  on the heading confirms or dismisses all of them. A long press on an action has Not mine, Assign, Snooze, Copy as message, New
  Linear issue (opens Linear's form in the browser) and Delete with Undo; a tap opens its task
- Show more on a meeting has what was decided and asked before it with related claims, the pinned texts, the links, Add an
  action, Series and people, Unassigned, Others took, Not mine, the Transcript and Ask about this meeting
  (`meeting-ask-text.json`). The More menu has Ask the agent, Open calendar, the copies (agenda, follow-up, Markdown), Pin
  from the summary, Summary format, reading the transcript again and Delete notes
- The series page (`meetings/SeriesUi.kt`) has the series' name in the header with Open calendar, then Open next, what is
  still open from all of it with the same rings and swipes, the meetings that were held and the notes template
- The person page (`meetings/PersonUi.kt`) has their name in the header with Copy as Markdown. It starts with what waits
  for you, where the ring and a swipe right are Done, their Slack DM, unanswered mail and open tasks, and has the claims
  that name them. Groups show three rows, then Show N more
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

**Desktop** (`desktop/app/src/hub/board/`): the head cycles Layout (Board, List), Lanes by repo, Order, the Done period and
the repo filter. Hidden columns have Show buttons, and "N cards hidden" has Show all. A column header has its count or
limit, + and Hide. Arrows move the cursor, ⌥ with an arrow moves the card and Enter opens the sheet: title, column,
priority, repo, spec, tokens, linked chat count, Drop and Delete with Undo. It has no drag, card menus, tags, linked chat
list, and no way to set limits or card fields.

**Phone** (`codex/board/`): Display has the same choices plus the card fields and column toggles. Columns snap one at a
time. The columns without a card are named in one line on top. A long press picks a card up to drag it to a column or to
one of those names, and a tap opens its sheet, which moves it, sets its priority and deletes it. A long press on a
column's name has Set limit and Hide column; the name shows its count once it is at its limit, and tokens once some were
spent. The sheet has every field, the specs of the repo (`GET /api/board/specs`), the pull request and the linked chats. Read-only mode only
opens cards.

### Library

The wiki is built from claims with sources (Slack, Linear, PR, Doc, Meeting, Chat). A page belongs to Teams, Projects,
People, Practices or Pages; claims without a page are Memory, which has its own page.

- **Index**: a search over pages and claims, New page, Propose claim (phone), Ask (a new chat with the claims), Review,
  and the sections with Needs review marks. Memories are left out of the index and of Review
- **Index on the phone** (`codex/wiki/WikiIndex.kt`): a search, one row "3 claims to review" while any wait, then the pages
  by section, five each and then "Show N more". A page says Needs review in its muted line and has Archive on a long press.
  New page and Propose claim are in the header's +, Notes, Ask and Review claims in the More menu
- **A page on the phone** (`codex/wiki/WikiUi.kt`) has its name in the header. A tap on a claim shows all of it and its
  dates. A proposed claim swipes right for Approve and left for Reject, an old one for Confirm and Retire, and a long
  press has Edit, Cite, its chat, its other sources, and the tasks and meetings that name it. Review has the same swipes
- **Claims to look at**: claims and memories untouched for 90 days (Stale, `stale-claims.json`), claims a later decision may have changed (Maybe changed,
  `drift-claims.json`) and the newest current claims. The desktop index has them as a folded Needs a look, 3 each until
  Show all, and Feed; it also has Archived with Restore. On the phone Review has a chip for each, with Confirm and Retire
  on a stale claim, and a search lists the archived pages it matches with Restore ("archived" lists all of them)
- **Page**: claims by heading, with what they replaced, similar claims (`similar-claim.json`) and the tasks and meetings
  that mention the page (`claim-mentions.json`), and a folded Older. A page with proposals has Approve all and Reject all
- **Claim actions**: Approve, Reject or Replace it on a proposal; else Confirm when stale, Edit, Cite, Resolve on a contested
  claim, Retire or Restore, each with Undo. Contest is on the desktop only
- **Memory** never expires by age: a memory over 90 days old stays in the list, with Confirm. It has Remember, which saves a live claim at once and replaces one it restates; a page has Propose, which saves
  a proposal for Review
- **Review** lists every proposal for a page with filter chips per source, and leaves a proposed memory to the Memory page; picked claims are approved, or rejected with a
  reason, in one step (`review-batch.json`)
- The hub proposes claims from meetings and Slack channel decisions of the last two weeks, and up to 3 stated preferences
  from a chat idle for 5 minutes ([codex-wiki.md](../codex-wiki.md)). It does not propose a claim like a rejected one, from
  a source you mostly reject, or about one task, file or ticket

The desktop page is `desktop/app/src/hub/wiki/`; its `desk.rs` holds the claim actions the Memory page uses too; it has no rename, Notes, row menus, or opening of a mentioned task or
meeting. The phone also has Notes, Rename, Copy as Markdown, Open chat on a claim a chat proposed, and swipes to approve
and reject. In read-only mode it hides every write.

### Memory (desktop)

What every new chat is told, and the rules and memory files of each folder. Under the title it says how many memories reach
new chats (`preferences-left.json`). One search covers memories, folders and files; the filter shows both profiles or one.

- **Groups**, in this order, each hidden when empty (`memory-groups.json`): Needs your OK, You (pinned first, then newest),
  Still true? (over 90 days old and not used lately), Projects, and a folded Retired
- **A row** says where the memory came from, when, and its chat as a link. A suggestion has Approve and Reject, a memory
  saved from your words has Undo for 14 days, an old one Retire and Confirm. A click shows Edit, Pin, Retire and Open chat.
  All have Undo. What replaces a pinned memory is pinned too
- **Remember** saves a memory at once, in the profile shown (Work for both), in place of one it restates
- **Projects**: a folder opens its rules, the global instructions and its memory files, with the marks Conflicts, In wiki
  and Stale (`memory-marks.json`). The folder's own rule file has Edit, a memory file Edit and Forget, both with Undo.
  The files are read when the folder opens and after an edit. A file an agent changed meanwhile is not written over
- A search hit on a memory opens it here

The page is `desktop/app/src/hub/memory/`. The line a chat shows about what it learned is in
[chats.md](chats.md#memory).

#### Memory page on the phone

More > Memory (`codex/memory/`). A `wiki:memory` link and a search hit on a memory open it, at that memory.

- **To approve**: one row, "2 memories to approve", opens them in [Go through](#home) with Approve and Reject, and Edit in
  the header. A memory says there what it would replace, and "From Fix the login bug" opens that chat
- **Groups**, hidden when empty (`memoryGroups`): Remembered (pinned first, then newest, seven and then "Show N more"),
  Still true? (over 90 days old; a swipe right is Confirm, left Retire), Projects and a folded Retired (a swipe right is
  Restore). One search covers the claims and the files, and the header's + is Remember
- **Row**: the text and one muted line: pinned or contested, when, and where it came from. A tap opens the memory's own
  page with its whole text, the chat as a link and whether new chats get it (up to 6000 characters do,
  `preferences-left.json`). The page and a long press have Copy, Edit, Pin, Resolve, Retire and Open chat, each change with
  Undo. Undo on a rule saved from a chat rejects it with the reason "Undone", so it is not learned again
- **Projects**: the folders with rule or memory files. A folder opens its files, with Edit, Forget and Add a rule
- **Offline**: claims show and change from the phone's copy; the files need the Mac

### Routines

A routine is a prompt the hub runs on a schedule. Its row shows the schedule in words and the next run, and at most one
badge: Running, Queued, Failed or Off (the phone's row is below). A job held by its account's usage limit says until when (`job-held.json`). Run now
runs it once within a minute, also when it is off.

A job's page has the name, When (`job-schedule.json`), the prompt, Only push when it found something, and its runs newest
first with their output. The hub stores each run's cost. A job with a repo opens an unattended chat in a new worktree
instead, sandboxed to it, and nothing is pushed until you approve it ([autopilot.md](../autopilot.md)).

- **Desktop** (`desktop/app/src/hub/jobs/`): New routine, the kind buttons, day and time, or a custom line the hub can run
  (Custom starts as once, an hour from now), and the tasks a job added. It shows the account and where the job runs but cannot change them
- **Phone**: everything that runs by itself is on this page (`codex/jobs/RoutinesUi.kt`, groups and order in
  `RoutinesLogic.kt`). First the routines, the failed ones on top with the first line of why, seven and then "Show N
  more". Then Watching with "Reply for me in Slack" ([autopilot.md](../autopilot.md#modes)), and In chats with the timers
  and repeating checks agents set in open chats, by their next run (`GET /api/crons`, read when the page opens and when a
  chat starts or ends a turn; a tap opens the chat). Last, "Show N off or finished" with the routines that are off and the
  one-off ones that will not run again; one that failed stays on top for a day
- **A phone row** says when in words, also for a cron line: "Weekdays 07:30", "Every half hour, 08 to 17"
  (`ScheduleWords.kt`). A line that has no short words says Custom schedule, with the next run. A long press has Run now, Disable
  and Delete
- **The phone's form**: the header's +, one of the four presets of an empty list, and the settings rows and instructions
  on a routine's page open it (`codex/jobs/RoutineFormUi.kt`): Instructions, Name (a new routine takes it from the first
  sentence until you change it), Repeats, Day, Time, the push switch, Account (Auto runs on the profile's account) and
  Allowed tools (`toggle-connector.json`). Nothing is saved before its button, and only what
  changed is (`job-edit.json`). A one-off or cron schedule shows as Custom and stays unless Repeats is changed. Repo and
  provider keep pickers of their own on the page. A run has Copy output, Search and Ask the agent (`run-ask.json`)
