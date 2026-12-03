# Codex flows (draft 2, built)

Goal: one coherent product. Every object has one home, every list answers one question, and everything a meeting
produces ends up where I already look (Today). Draft 2 folds in a product review and a simulated Monday.

## What was wrong before draft 2

| Area | Problem |
| --- | --- |
| Meeting actions | Two systems: the meeting page showed approve cards from an actions table nothing fills; the importer wrote tasks that Today hid (source "meeting" counted as a calendar row) |
| Attribution | Things said from a room microphone are not credited to me, so a meeting I led produced zero actions |
| Trust | An empty "My actions" looks the same whether the import failed, has not run, or found nothing for me |
| Lists | Today, Upcoming, Meetings, Notes, Done, Wiki in a drawer. Upcoming, Meetings and Today's Schedule list the same meetings; Notes and Done have no clear job |
| Done | A 7-day list nobody opens; on the phone it was always empty |
| Calendar import | Hourly 8 to 14 on weekdays, so afternoon meetings miss the pre-meeting push and the Next card |

## The model

```
Meeting ──produces──▶ Summary (for me)
   │                  Actions ─ mine, sure ─────▶ Task (open) ─────▶ Today
   │                          ─ mine, maybe ────▶ Task (suggested) ─▶ Today · Is this yours?
   │                          ─ no owner ───────▶ Unassigned (meeting page, "Take it")
   │                          ─ someone else ───▶ Others took (meeting page, Ask)
   └── My notes (typed by me) ──▶ read by the extractor, so "ask Kim about X" comes back as a suggestion

Slack / Linear / mail / me ──▶ Task (open) ──▶ Today or Upcoming (by date)
Task: suggested → open → done
      suggested ✗ → "Not mine" on the meeting page (one tap brings it back)
      suggested for 7 days → moves to the meeting's Unassigned, leaves Today
      open, rolled to a new day 3 times → suggested again, stays in review (Tasks only)
      open or suggested, finished elsewhere → closed by the daily done check ("Closed by Codex", Not done reopens)
      open, done check doubts it → "Maybe done" (Done closes it, Not done keeps the check off it)
```

One task type. A meeting action is a task with a link to its meeting. Every extracted action lands in exactly one
of four buckets, so "zero for me" is always explained.

## Lists, one question each

| List | Question | Contents |
| --- | --- | --- |
| Overview | How does my day look? | The next meeting or task (Up next), a Needs you row opening the inbox sheet (Reply queue, DMs waiting, the Slack summary's Needs you bullets, failed jobs, wiki claims to review, one row per just-ended meeting with open actions), running chats, and today's meetings and tasks with done and open counts; overdue and at-risk tasks show in Today |
| Tasks | What needs me? | Overdue, Is this yours?, Today, then dated tasks by day for 7 days and Later, Done today row |
| Meetings | What happened? | Past meetings only, newest first, with pipeline state; search covers tasks and meetings. Week sets up to 3 goals for the week, and tasks link to one. All goals in Week (or the command palette) opens a history of the last 8 weeks of goals, where a past goal can be reopened into this week as a new goal. Week has a Review: done, slipped and stuck tasks (moved 3+ times or over 30 days old) with Drop and Reschedule, and Waiting on grouped by person (tasks plus sent mail with no reply after 3 workdays, each with Open) with Copy nudge |
| Jobs | What runs on its own? | Prompts on a schedule (hourly, daily, weekdays, weekly) on the profile's account, read-only tools plus add_task; each run's reply is pushed, and the last 20 runs keep theirs |
| Wiki | What do I know? | Unchanged |

Cut: the Notes, Done and Upcoming lists. A dated task stays on Today under its day, so it never leaves the page.

## Decisions taken in draft 2

| Topic | Decision |
| --- | --- |
| Capture | "every monday 9" (day, weekday, week, a weekday, month on the Nth) makes a repeating task; checking it off adds the next one. The app reads the date itself; with none it asks When? with time chips (or No time) before saving. No model runs on add. Tidy on a task has Haiku, always on the work account, fix the title and details and set the time when the text says one |
| Notes | No loose-note type. A composer capture becomes a task (undated if no date) or a question to a new Ask chat. "My notes" live only on the meeting and feed the extractor |
| Done | No list. "Done today · N" row on Today with undo; evening wrap-up; "Draft my weekly update" as an Ask preset that reads this week's done tasks and meeting summaries |
| Room mic | Asked once per meeting, not per action: "Were you on the room mic? [Yes]" converts its actions to mine (sure). Also a toggle on the Next card before the meeting |
| Dismiss | ✗ is never a delete. It moves to "Not mine" on the meeting page, with an undo toast |
| Schedule | Removed from Today. The Next card says "then 14:00 1:1 Kim"; the rest is in Upcoming |
| Meetings list | Past only. The future belongs to Today and Upcoming |
| Counts | "x of y" counts accepted actions only, leaving out those assigned to another attendee (chip on the open row); suggested shown separately as amber "N to review" |
| Push | Only when there is something to act on. Tapping it opens the meeting page. "Nothing for you" is a muted list badge |
| Calendar | Sync on app open plus every 30 min, 07:00 to 19:00 |
| Morning brief | Weekdays from 08:00 until 17:00 (before 09:00 only once that day's done check has finished or failed, or while the done check is paused at the usage limit) the hub writes a brief per profile with no model call: today's meetings and free time 08:00-17:00, tasks due and overdue (top 5), an "At risk: N tasks" line when tasks this week will not fit in the free work time before they are due, Slack asks to review, Slack promises of mine under "You said", meeting actions still open from the last workday and a "Closed by Codex · N" section of tasks tagged auto-done that closed (done or dismissed) since the last morning brief of that profile, each with its reason and task id, then a "Maybe done · N" section of tasks still open that the done check called done without a link it could accept, with that reason and link. It syncs to the phone and pushes "Today: N meetings, M tasks" once a day, retrying a failed push or an empty brief, and skipping a profile with nothing on. The apps show it for 24 hours from the hub's midnight, in any time zone |
| Raise next time | A point is an item with status point, the person in people and source raise, so it syncs like any task and stays out of Tasks and Notes. It belongs to the first meeting with that person, same profile, starting after it was raised; the prep card lists it, and when that meeting ends the app marks it raised. Ticking it off does the same. Raise on a task or decision offers that meeting's attendees, then recent ones |
| Cut for now | "All ▾" filter and "●" on Today, "Missed Slack" chip, meeting-bound chat (a new Ask chat with the meeting attached instead) |

## Meeting pipeline states

Shown as the badge in the Meetings list and as one line at the top of the meeting page.

| State | Line | Action |
| --- | --- | --- |
| Waiting | "Waiting for the transcript · try 2 of 8" | Read now |
| Processed, for me | "3 for you · 1 to review" | none |
| Processed, none for me | "Nothing for you · 4 others took · 2 unassigned" | Review |
| No transcript | "No Gemini notes found for this meeting" | Retry · Add actions by hand |

## Flow 1: a meeting from calendar to actions

```
app open / every 30 min   calendar sync ─▶ meeting in Upcoming and the Next card
10 min before             push "Design review in 10 min": attendees, open from last time, last decisions and open
                          questions from the previous meeting with the same title; [Open]
task due                  push with the due time and first line of the task; [Done] [Snooze 1h]
before / during           Next card: [Prep] [Take notes] [Room mic is me]
ends                      state Waiting; transcript import up to 8 tries, 15 min apart
processed                 push "3 for you from Design review · 1 to confirm" ─▶ meeting page
                          [Confirm all]  or per row ✗ ✓, each row has a date chip
8 tries fail              state No transcript; the meeting page offers Retry and an Add an action field
```

Taps to confirm 3 actions with dates: push 1, Confirm all 1, 3 date chips 3 = 5 (was about 13).

## Flow 2: a normal day

```
08:30  open ─▶ Overdue · 2 (red "2d late"), Next 09:00 standup "then 10:00, 14:00", Needs you · 4 (asks and DMs only)
       tap Prep ─▶ new Ask chat with open PRs and last standup's actions
13:00  "send slides to Kim friday" ─▶ toast "Task · Fri 09:00 · Undo"
       swipe right = done, swipe left = tomorrow 09:00
17:00  Ask preset "Wrap up my day" ─▶ what got done, what is still open, tomorrow's first meeting
Fri    Ask preset "Draft my weekly update"
```

## Wireframes (phone)

### Today

```
┌──────────────────────────────────┐
│ ☰  Good morning, Mon 26          │
├──────────────────────────────────┤
│ Overdue · 2                      │
│  ○ Send budget to Ola   2d late  │
│  ○ Review gateway PR    1d late  │
│ Next                             │
│ ┌──────────────────────────────┐ │
│ │ ◷ 10:00 Design review · 25m  │ │
│ │ Kim, Ola · 1 open from last  │ │
│ │ [✦ Prep] [✎ Notes] [🎙 Me]   │ │
│ │ then 14:00 1:1 Kim           │ │
│ └──────────────────────────────┘ │
│ Is this yours? · Claude rollout  │
│ ┌──────────────────────────────┐ │
│ │ Set up SSO for the team  ✗ ✓ │ │
│ │ Create the Slack channel ✗ ✓ │ │
│ │ [Confirm all]                │ │
│ └──────────────────────────────┘ │
│ 4 older to review ▸              │
│ Today · 3                        │
│ ┌──────────────────────────────┐ │
│ │ ○ Build pricing table   Fri  │ │
│ │   ◷ Claude rollout           │ │
│ │ ○ Call the bank              │ │
│ └──────────────────────────────┘ │
│ Done today · 2              ▸    │
├──────────────────────────────────┤
│ │ Add a task or ask…     🎤  ↑ │ │
└──────────────────────────────────┘
```

Needs you holds only what waits on my reply or decision; Tasks holds only work I took on. No row or badge is shared:
overdue and at-risk tasks show in Today (three or more overdue fold into one "N overdue" row, "Move N overdue to today"
sits in the Today header, an at-risk row's meta starts "At risk · due <when>"), and suggested tasks show only in Tasks
under "Is this yours?" with a "To review" badge. "Needs you" is never a task badge: meeting actions and person-page rows
say "To review", wiki pages "Needs review", held autopilot replies "Held". It stays only on the Overview row and sheet,
Reply queue asks tagged `needs-you` and Sessions chat states.

A task the hub's done check closed (see assistant.md, Done check) shows "Closed by Codex · <reason>" in Done today and on
its page, with an Evidence link; Not done reopens it and keeps the check off it for 14 days.
A task still open that the done check called done without a link it could accept shows "Maybe done · <reason>" in Tasks
rows, Today and on its page, with an Evidence link to the link it named; "Not done" beside Done drops the tag and keeps
the check off it for 14 days.

Suggestions are grouped by meeting. Older than a day collapse into "N older to review"; after 7 days they leave
Today for the meeting's Unassigned.

Empty Today: "All clear. Next: Tue 09:00 Standup" on one line.

### Meeting page

```
┌──────────────────────────────────┐
│ ←  Meetings               ↗ Cal  │
│ Claude rollout                   │
│ Mon 26 Oct · 09:00-10:00         │
│ Processed 10:12 · 2 for you      │
├──────────────────────────────────┤
│ ┌──────────────────────────────┐ │
│ │ Were you on the room mic?    │ │
│ │ 3 actions from it  [Yes, me] │ │
│ └──────────────────────────────┘ │
│ My actions        1 of 2 done    │
│  ○ Build pricing table   [Fri]   │
│  ● Share doc                     │
│ To review · 1                    │
│  Set up SSO …            ✗ ✓     │
│ + Add an action                  │
│                                  │
│ Summary                          │
│ Contract signed. Announcement …  │
│                                  │
│ My notes                         │
│ - ask Kim about training date    │
│                                  │
│ Unassigned · 2 ▸   [Take it]     │
│ Others took · 4 ▸                │
│ Not mine · 1 ▸     [Restore]     │
├──────────────────────────────────┤
│ │ Ask about this meeting… 🎤 ↑ │ │
└──────────────────────────────────┘
```

### Upcoming

```
┌──────────────────────────────────┐
│ ☰  Upcoming                      │
├──────────────────────────────────┤
│ Later today                      │
│  14:00 ◷ 1:1 Kim                 │
│ Tomorrow, Tue 27                 │
│  09:00 ◷ Standup                 │
│  ○ Send slides to Kim     09:00  │
│ Wed 28                           │
│  ○ Build pricing table           │
│ Nothing else this week           │
└──────────────────────────────────┘
```

### Meetings list (past)

```
┌──────────────────────────────────┐
│ ☰  Meetings               🔍     │
├──────────────────────────────────┤
│ Today                            │
│ [09:00] Claude rollout  1 review │
│ [08:30] Standup   nothing for you│
│ Fri, Oct 23                      │
│ [10:00] Weekly sync     1 of 2   │
│ [14:00] Vendor call  no notes    │
└──────────────────────────────────┘
```

Badge priority: no notes / waiting > "N review" (amber) > "x of y" (outline) > "nothing for you" (muted).

## Lookups through Ask

"What did Kim say she would do" is answered by Ask over "Others took" across meetings. A person page shows their commitments, what they asked you and what you promised them.

## Missing states to build

- Today loading skeleton, empty state
- Calendar not connected or token expired: banner with Reconnect and last sync time
- Search with no results
- Capture offline: queued, synced later (phone store is local, so this already holds)

## Later

- Home screen widget or quick tile straight to voice capture

## Open questions

- Existing loose notes: convert to undated tasks, or attach to the nearest meeting?
- Should "Room mic is me" become a per-room default once I have said yes in the same room twice?
