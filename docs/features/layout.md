# Layout

There are two clients: the desktop app (GPUI, `desktop/`) and the phone app (Android, `android/`). They share the
server, Mordin and the rules in `shared/fixtures`. A feature only one of them has says so.

## Desktop

Left to right: the activity bar, the sidebar, the page (or the editor) and the chat, which stays at the right of every page. The status bar runs along the
bottom, and the terminal opens over it.

- **The chat beside a page** takes a good third of the room, 300 to 480px (`page_chat_width` in `shell/mod.rs`). With less than
  640px of room beside the sidebar the page stands alone. ⌘F, Page Up, Page Down, End and the answer keys go to the chat while it
  has the keys, else to the page. A file the agent opens takes the place of the page only while the message box has the keys
- **Closing the sidebar**: ⌘B, the toggle, the icon in the Mordin list's title, or a second click on the selected icon. A closed
  Mordin list stays closed on every Mordin page and after a restart, until you open it. The Board's tasks, listed there
  while one is open, close and open with it
- **Activity bar**: the sidebar toggle, then Mordin, Explorer, Source control, GitHub pull requests and
  Sessions, then Memory, Sketches, Travel, Finance and Usage, with Settings at the foot. In a low window the
  icons move closer, and in a very low one the part above Settings scrolls. No page is a web view; only the Sketches preview is
- **Pages without a list** (Memory, Finance, Travel, Usage, Sketches, Settings, MCP servers, Design system) close the sidebar while
  they show, and it comes back on the next page
- **One icon is selected**: the page's own, else the one of the open list. Sessions opens the chat with its
  list, but beside the editor it changes only the list; Mordin opens Home. A second click closes the list, and on
  Sketches it goes from an open sketch to the list
- **Mordin view**: Home, Tasks, Meetings and Library; Board and Routines under Planning. Up and Down move through the
  pages (`CODEX` in `desktop/app/src/sidebar/mod.rs`). Search opens from the palette's "Search everything", the Slack summary from
  its card on Home, MCP servers and Design system from Settings > Tools; the palette finds all four
- **Sessions view**: **Needs you** on top with the three chats that wait longest, each with what it asks and how long it waits.
  With more there is a link, All that need you, which opens a page with all of them (`sidebar/list_page.rs`). An answered chat
  leaves the group at once, and without one the group is gone. Under it the other chats by project (`groups` in `sidebar/projects.rs`), up to five each:
  pinned ones first, then stopped ones, then the newest. With more, All in <project> opens a page with every chat of it, their
  state and last use, a search and New chat. A project folds, stays so after a restart, and has a red cross while folded when a chat in it
  stopped. One you never folded is folded without an open chat and after two quiet days. A chat is one line with its sign and its age at the right; pointing
  at the sign says its name and since when. Only one you put off has a second line. The builds a chat started fold under it; those that run, wait on
  you or have news show even when folded. The title has a search
  over the names of chats and projects, which shows every match, and a plus with New chat here (⌘N), the repos without chats and Other folder,
  and at the foot is a link to [All chats](#all-chats). Up and Down move over the listed rows, Enter opens. When the saved chats can't be
  loaded, that is said with Retry under Needs you. The footer has Help, which opens the palette
- **Projects** are repos: the chats of a repo's worktrees stand under it (`sidebar/folders.rs`). Work or Personal stands beside the name of the group when there
  are both. Pointing at a project shows a plus for a new chat in it and ···, which a right-click opens too: the folder with its branch and "2 uncommitted", and each worktree
  with that or "Merged". A click on one starts a chat there
- **Row menu** (the ··· button that takes the age's place while you point at a chat in Sessions, or a right-click,
  `sidebar/row_menu.rs`): Rename, Pin, Mute and Archive, the same words in the same order as on the phone
  (`shared/fixtures/chat-menu.json`). Rename asks over the window. Archive happens at once and shows Undo for 8 seconds, which puts the chat back in its place.
  It is greyed out for a chat that runs or waits on you, or that started one that does, also when a search hides that one (`at_rest` in
  `sidebar/projects.rs`). It takes the builds a chat started with it; on such a build it takes only that one. A pin and a crossed out bell stand in place of the age
- **Editor, Source Control and GitHub**: see [Editor](editor.md) and [Workspace](workspace.md). In a window too narrow
  for the editor and the chat, the chat beside the editor is hidden
- **Terminal** (⌘J): a panel in the open chat's folder. Its bar has the tabs, New and Close, which closes the shown
  terminal and with the last one the panel. A click on the bar folds it
- **Status bar**: the chat's folder, its branch with what is uncommitted or not merged (both show Sessions) and the turn state
  on the left, with the turn's time while it works. The branch is named without a leading `chat/` and the number at its end
  (`short_branch` in `shell/statusbar.rs`); its tip has the full name. The state opens the chat, or Settings, Macs while
  there is no connection. The page of a new chat has the branch its project is on, and no state until it starts. On the right the update item, how many chats need you (opens the page with all of them; ⇧⌘N opens the next one) and the Mac
  icon. Its menu lists the Macs of Settings > Macs with the one in use ticked, also without a connection. A pick changes the
  window over to that Mac, which opens on its chats
- **Command palette** (⌘K, ⇧⌘P or F1), the one search. Before you type it lists the 5 rows used last and then the pages. A
  text finds pages first, then actions, open and saved chats, open tasks, meetings, Library pages and routines by title, at
  most 4 of a kind and 12 rows. "New chat in <name>" starts a chat in another project. What a row is and its key stand muted at the right. Under them "Search everything for
  ..." takes the text to the [Search page](hub.md#search), the only one that asks Mordin for transcripts. The last row,
  "Add task: ...", adds the text as a task and stays on the page, which says "Added" with Undo. The date, repeat, tags and
  estimate it read stand at its right. The action "Add task" opens Tasks with its field focused.
  Text in files has its own search (⇧⌘F)

Mordin pages carry the Ask bar under them only where the chat has no room ([Mordin](hub.md)).

### Menus and dialogs

A menu has its keys at the right and its destructive entry last, in red under a line (`kit::menu_item` is an entry with a
key). A dialog (`desktop/app/src/theme/dialog.rs`, drawn with `kit::dialog`) has a question as its title, one sentence,
Cancel and one filled button named for the act. Enter answers it, but not when it deletes: there Tab goes to the button
first. Escape or a click beside it cancels, and the focus returns to where it was. Delete in the Explorer, Undo All and
Stage All & Commit ask this way. Delete for good has Cancel as its filled button and Delete for good in a red outline (`for_good`). A chat is archived at once, with Undo.

### Back and Forward

⌘[ and ⌘], a mouse's back and forward buttons, a two-finger swipe (fingers to the right go back), the Go menu and the
command palette step through the last 50 places the window showed. A place is a page with its open item: a chat, a
meeting, a task sheet, a stock, a pull request, a file and its line. Typing in a search, sorting, folding and scrolling
are no steps. A step puts the scroll back too, a new place drops what was ahead, and a place that is gone, such as a
deleted task or a closed chat, is skipped. Links such as "← Meetings" still go to the page they name, and Escape closes
what is open.

A swipe counts from 80 px, when a round arrow shows at the window's edge, and acts when the fingers lift. What scrolls
sideways under the pointer (the board, the week, editor tabs, a wide table, a long line) keeps the swipe unless it is
already at that end. The Sketches preview is a web view and gets its own swipes.

In code: `desktop/app/src/shell/history.rs` holds the trail, `swipe.rs` the gesture and `steps.rs` ties them to the pages.
A page has `place`, which names its open item and scroll position, and `go_to`, which shows them again or answers false.
Something new that scrolls sideways goes through `kit::sideways`.

On the way back to Home, the meetings list and Search Mordin, the row you opened is marked again, so the arrows go on from it.

## Phone

- **Tabs**: Mordin, Tasks and Meetings share one pill, and Sessions has its own beside it, with a yellow dot while a chat
  needs you (`waiting` in `CountsLogic.kt`). From 600dp a rail has the same ones. A tap on the shown tab goes to its
  top. A long press on Sessions in the bar opens Switch Mac (`MacSheet`), the list of Settings > Mac; a tap on a Mac switches to it and shows its sessions. A chat has no tab: it opens over the page it came from, and it and the pages over it have no tab bar (`barShown` in `BottomBarLogic.kt`). Go through and All chats have none either (`NoTabBar`)
- **Back** (`History.kt`) goes to the screen you came from, with the button and the gesture alike, after it closed what is
  open on the page. The whole app has one history, and each screen is in it once: opening it again moves it to the end. A
  link or a notification returns to the screen it was opened over. When it started the app, a chat goes to Sessions and a
  meeting to Meetings, then to Mordin. The swipe on the title and the arrows between builds or agents return to where you
  were before the first of them. A chat, meeting, Library page or routine that is gone is passed over. A half-typed
  message stays, and the way back is kept when Android stops the app
- **Menu** (`app/menu/`): the button at the top left opens it over the whole app. It has Ask by voice, Library, Routines, Board and Memory,
  Finance and Travel under Personal, and Tools, Usage and Settings under Mac. Library, Routines and Board have the
  button too, and Sessions does not. Back closes the menu first, and Back from a page opened from it returns to the page under it. A link that opens a
  page closes the menu. While a server restart waits, the button has a dot and Settings says "Server restart waiting"
- **Tools**, from the menu: Files, Terminal, Source control and Pull requests under Project, Sketches, MCP servers and
  Deploy under Agents, and [Status](hub.md#mordin) under Mordin. A line under a row shows only where something is up, such
  as "3 changed files" or a calendar that does not sync. Back from a tool returns to Tools. Without the Mac only Status opens
- **Bottom bar**: the selected tab has a filled pill and the text's own colour. A chat has
  the composer there. Empty and without the keyboard the composer is one row: +, the text and the mic, with Stop while running. While you type the text has the full
  width and grows to 6 lines, with +, the mic and Send (or Stop) under it; without the keyboard a draft shows 2 lines
- **The + menu** (`AddMenu.kt`) opens over the box and leaves the keyboard open: Camera, Photos, Files, Talk, Ask on the
  side, Connectors and Permission with its current value, which is picked in the menu or under More at its end. Connectors lists the chat's MCP
  servers with a switch that turns one off for this chat, and Manage opens the MCP page.
  Photos and Files take several in one go (`Attach.kt`); they upload one at a time in the order you picked them, and more can be
  added meanwhile. Each is a row over the text (`FileList.kt`, chats.md), and an upload goes on when you leave the chat
- **Dictation** (`ComposerDictation.kt`): the mic turns the row under the text into Cancel, a level line, Stop and Send. The
  words appear in the text while you speak, and it listens through pauses until Stop or Send, a minute without a word or
  10 minutes. Cancel takes out only what was dictated, not what you typed meanwhile. Talk in the + menu is the same
  without Stop: Send ends it and marks the prompt as spoken
- **Chat settings**, from the chat's menu or the ring in the header: the name (a tap renames), Context with its ring, the
  plan's usage when it runs high, More (the permission and how it writes), model, effort, account, transcript view, Add folder,
  Run for a coding job, Tools and Close chat, which stops the agent and keeps the chat in Sessions.
  Add folder (Claude and Codex chats) shows the project list of a new chat and lets the agent use a second folder,
  kept per session in `~/.mekk/added-dirs.json`; each shows as a chip above the field with a close mark
- **Page header**: every page has one header row: Back, the title and at most two icons. A line under
  the title shows only where a date matters, as on a trip or a pull request
- **Pull to refresh** syncs Home, Tasks, Meetings, the Library and Routines
- **Scroll restore**: Back from a task or meeting returns the list to its place, per list and profile filter
- **Row swipes**: a swipe acts when released at least 80 dp from where it started; a task's left swipe past 55% of the
  row deletes instead of snoozing. Every swipe that completes, snoozes, moves, deletes, pins or archives shows one snack
  with Undo for 5 s; a newer swipe replaces it
- **Haptics**: a swipe action, a completed task, a long press, a pull refresh and a drop give a short tap
- **Touch targets** are at least 48 dp high
- **Offline**: an Offline and reconnecting badge shows after 2 s without the stream. Tools and Sessions have their own line
  in its place, with Try again, Home says it in the thread, and Tasks under a new task that waits. A page that cannot load, and a
  write that fails, say "Can't reach the Mac" or "The Mac took too long to answer", with Retry where the page has it
  (`ui/Format.kt`). The interval sync runs only while the app is visible
- **Share to the app**: text or a link shared into Mekk asks "Add as task" (with a time read from the text), "Send
  to chat", or, when a meeting runs or starts within 15 minutes, "Add to meeting notes". Shared files are copied to the phone at once.
  One that cannot be read or is over 100 MB is named with Leave it out, and nothing goes before that. The words and
  the files wait together until the Mac has them: the page says so when the Mac does not answer, Undo (or Remove in the chat) brings them back to
  the page, and they go in order, also while the app is closed or after the phone was restarted (`app/share/`)
- **Phone alarm**: `mcp__agentview__phone_alarm` (time HH:MM, optional day within the next 7 days and label; no
  approval) sets an alarm in the phone's clock app. The server sends it to the native app stream (`client=phone`, not
  read-only) that opened last; with none it answers "No phone connected". In the background the app posts a "Set alarm
  07:30" notification and sets it on the tap. A read-only app does nothing, so the call ends after 20 s

Installing and updating the phone app is in [macs.md](../macs.md#native-android-app).

## Chat lists

The rules both clients or the server apply:

- **States**: Needs you (question mark), Working (open ring), Stopped (cross, the last turn errored, cleared when the next starts)
  and New reply (dot, a turn ended since you last had the chat on screen). A quiet chat has no sign
- **Seen** is kept on the server, per row, so a chat split by /clear or run by a build has one mark. `seen.json` in
  `~/.mekk` holds when you last opened the chat (0 is marked as unread) and `turn-ends.json` when its last turn ended
  and whether it failed. Your first message in a chat makes its entry; a chat with no entry, such as a scheduled job
  you never opened, is never unseen. The server works out `unseen` for open and saved chats and sends a `seen` message
  to every client when a mark changes (`server/src/host/seen.ts`). An open chat's own fields win over the saved ones.
  A chat is seen when its transcript is on screen. The phone reports the chat it shows while the app is in front,
  when it comes on screen and when a turn ends there (`app/hub/HubSeen.kt`). The desktop app reports it in the front
  window: when the chat opens, when you come back to it with a mark on it, and when a turn ends while you watch
  (`desktop/app/src/store/seen.rs`)
- **What needs you**, in order: needs you (longest wait first), what you put off ("Later, 14:00" with Answer now, the soonest
  first, no state mark, and not on Home or the widget; see Later in [chats.md](chats.md)), failed and unseen, finished and unseen (newest first),
  running (by title). A chat whose plan waits for Build all needs you with "Build plan". A failed chat you have seen keeps its label but leaves the list. The rule is `needsYou` in
  `shared/chat/needsYou.ts`, with its cases in `shared/fixtures/needs-you.json`. The phone's thread, Chats sheet and row states
  run it (`sessions/NeedsYou.kt`), the desktop runs it in `desktop/app/src/sidebar/rules.rs`,
  for Sessions and for the chats that wait on Home (`desktop/app/src/needs/`)
- **Title**: your own name for the chat, else its first prompt. A first prompt that starts with @mentions is titled by
  its next text, then "About store.ts" for a file or "Follow-up chat" for a chat, at most 80 characters
- **Order** of the open chats in the Mac's palette is taken once and kept: a chat that changes state keeps its place and a
  new one goes first once (`shared/fixtures/session-order.json`)
- **Archive** takes a chat out of the lists for 7 days (`server/src/agent/claude/sessions/bin.ts`). After that it is
  [deleted for good](delete.md)
- **Archive is the same for Claude, Codex and OpenRouter chats** (`agent/archive.ts`): it only adds an entry to `~/.mekk/bin.json`, and
  every list leaves out what is in there. Undo and Restore take the entry out. Codex's own archive is not used.
- **An archived chat can be read.** It opens without its agent, a message to it is refused, and an open one stands in no list
  (`archived` on the session and the live chat, `until` is the day it goes). The search finds archived chats too and marks them.
  Restore stands where the box would be, with the day the chat is deleted for good if it has one (`chat/archived.rs`, phone
  `chat/old/ArchivedChat.kt`). A restore that fails says why, with Retry
  A packed one gets its messages back beside Claude's other chats when it opens. Its packed copy goes only once it is restored, so a
  restore that fails leaves it as it was and says why (`packed.ts`)
- **Auto-archive**: once an hour the server archives every chat idle for 7 days (`ARCHIVE_MS`), except pinned chats, Codex threads that Mekk never ran,
  open chats that run or wait on you, and the latest row of each folder (`autoArchive.ts`). A chat you restore counts its week
  from that day (`~/.mekk/restored.json`), and stands in the lists as used then, so first in its project.
  Undo right after Archive (`undo=1`) puts it back in its place instead
- **Worktrees**: archiving a chat removes [its own worktree](chats.md#a-worktree-per-chat) and the ones its helper subagents ran in, changes and all, but one with a changed `.env` stays; a helper's
  branch goes too unless it has commits the checkout lacks
- **Pins and mutes** are kept in `~/.mekk/pins.json` and `mutes.json`, and a change goes to every device at once (the `pins`
  message). A binned chat keeps both until it is deleted for good
- **Muted**: a muted chat sends no notification or push, also from the chats it went on in after /clear (`isMuted` in
  `mutes.ts`, asked by `integrations/notify.ts`). It still shows in Needs you
- **Folder missing**: a chat whose folder is gone stays listed. `/api/sessions` marks it `missing`, and the server opens
  it read-only: a prompt gets a system line instead of being sent
- **Code folder**: the code folder follows the agent across worktrees. When it edits a file in a linked worktree inside
  the workspace folders or `~/.paseo/worktrees`, the chat's `workDir` becomes that worktree; an edit in the chat's own
  folder brings it back (`server/src/workspace/codeDir.ts`)

On the phone:

- **Sessions** starts with **Needs you**: the three chats that wait longest, each with what it asks and how long it waits, and
  with more the link All that need you, which opens a page with all of them. Then Pinned, Working and Earlier, the newest
  first, with up to five chats of a project: pinned ones first, then stopped ones, then the newest. All in <project> opens a page with all of
  them, and what they do. Projects without an open chat for two days only show pinned and stopped chats, except the two used last.
  All chats and the search icon open [All chats](#all-chats), and from the icon you type at once (`chatList` in `ChatList.kt`, cases in `shared/fixtures/chat-list.json`). A chat is
  in one group only. A tap opens it, one that needs you at its question
- A row is its sign, its title, its project and its age. The sign is the chat's own or that of a build it started, whichever
  asks most of you. One you put off has "Later, 14:00" and Answer now
- Without the Mac the page has the chats it had, or else those saved on this phone. A failed load says so with Retry, under the open chats if there are any
- A long press opens a sheet with Rename, Pin, Mute and Archive, as on the Mac (`sessions/ChatAct.kt`, cases in `shared/fixtures/chat-menu.json`).
  Archive happens at once and a line at the bottom offers Undo; it is off for a chat that works or waits for you. A row swipes right to pin and
  left to archive. A running or waiting chat only swipes right, and nothing swipes or opens in read-only mode
- The header has Search and **+** for a [New chat](chats.md#new-chat-going-on-and-going-back)
- An open chat that failed ends with "<Provider> stopped: <the error's first line>" and Retry; a stalled one has Resume above
  the composer, which stops the hung turn and sends "continue" once

### All chats

One page in both apps with every open, closed and archived chat (`desktop/app/src/sidebar/all/`, phone `sessions/all/`; rules and
texts in `shared/fixtures/all-chats.json`).

- **Filter**: All, Needs you, Working, Failed or Archived. All leaves the archived chats out until you search
- On the phone the search field and the filter are away while the page loads, could not load or has no chats, unless you
  typed or picked a filter
- **Groups**: Today, Last 7 days, this month, the earlier months of this year, then each year. Today, the last 7 days and the
  newest group are open, and the older ones are closed
- **Search** finds chats with every word in their name, and from 3 letters also those where it was said, archived ones too
  (`GET /api/sessions/search`). The chats found stand in one list, the last used first, with the line that was found.
  On the phone that line starts just before the words.
  A click opens the chat at that line, which stands out for 3 seconds (`transcript/found.rs`, phone `chat/old/`; cases in
  `shared/fixtures/found-line.json`). Older messages load until it is there. On the Mac a line from before a `/clear` can't be shown,
  and it says to open the chat on the phone
  It stays inside the filter
- **Archived** has square ticks for several chats at once: on the Mac when you point at a row, on the phone with the icon in the header or
  a long press. Restore and Delete for good work on what you picked. Delete all is there while any chat is archived and you neither
  search nor pick
- **Both deletes ask once** and name the chats with work that is not merged. One that fails says why at the foot, with Retry

## Chat transcript

Opening a chat sends its last 150 events; older ones are paged in on demand, 150 at a time, with the scroll held on the
same row. The desktop app and the phone load them when you scroll to the top. The phone also loads up to 3 pages by
itself when a chat opens with fewer than 3 replies, keeps a "Show earlier (N hidden)" row to tap after a page failed, and
folds a prompt of more than 6 lines behind Show more.

## Specs

- **Spec tasks**: a Markdown file under `.mekk/specs/`, `.claude/specs/` or `.kiro/specs/` with `- [ ]` or `- [x]`
  lines gets a Tasks header with "N of M done" in the desktop editor and the phone's file view. The phone lists the open
  tasks, and a tap on one shows it whole with Start. Start sends that task to the chat with the rule to mark it in progress and tick it when done, queued while the agent runs. The parser is
  `shared/build/specTasks.ts` with `shared/fixtures/spec-tasks.json`, mirrored in `workspace/FilesLogic.kt` and
  `workspace/editor/spec.rs`
- **A spec from a request**: `/build <request>` writes a plan, from which the spec is made, and waits for Build all ([Runs](runs.md))
- `/spec-review <path>` has the agent start two subagents that see only the spec: one lists what it had to guess, one
  checks the paths, names and commands it names against the repo

## Links

The server serves no web app: `/` and unknown paths answer 404. A link with `?chat=<id>` from localhost or a NetBird
host, as in notification clicks, opens that chat in the desktop app (`desktop/app/src/shell/link.rs`); any other link
only raises the window.

## Deploy, Pull requests and MCP servers

**Deploy** (only with `deployUrl` set in `~/.mekk/settings.json`) has a row per environment: what runs there, since
when and by whom, and "4 changes behind" when main has more, which opens the list of them. Only such a row has a Deploy
button. The row's menu has Deploy a branch or commit and Put back with the day of the version before ("Put back 6 Jan"). A
version that was taken back is never offered, and the question says what was left out. With no earlier version left there
is no Put back.

Deploy and a typed branch ask the same question first: what goes, where to, what it replaces and how its checks went. On
the Mac Enter opens the question and never answers it. The server reads main and the branch from GitHub, so the chat's
folder and its branch do not matter, and it sends the commit the question showed. When main or the branch moved since,
nothing is sent and the page shows why, with the new list. Production, and an environment with `default_branch_only`,
takes only main, also from an older app. An environment is production when its name has `prod` in it, except `preprod`
and `nonprod`. The rule is in `server/src/integrations/deployVersion.ts`.

While a deploy runs the row shows its step and how long it has taken, read every 10 s, and the log of one started here
stands below, polled every 3 s. An app switch shows when the repo has several. On the phone a tap on an environment opens a sheet with these actions and the link to its commit, and the log is behind Show the log. Desktop:
`desktop/app/src/ops/deploy.rs`.

**Pull requests** lists the open ones in the sidebar: waiting for my review, mine, and Other open with those in neither. A group with none is left out. A row shows checks and review state, and a button for the
chat that made the PR. The page beside the list opens on the first one waiting for my review, else my first with a failed
check, else my first, else the first; the keys stay in the list, and what you choose stays when you come back. It shows its
description, checks (failed first), reviews, files and commits, seven of each until Show all, and Open on GitHub. A `gh`
setup error shows its fix there. An empty list and a failed load are told there too, once. Approve, request changes,
comment, merge and the review findings' Fix and Dismiss are on the phone only. Desktop:
`desktop/app/src/ops/pulls.rs` (the list) and `pull_page.rs`.

- A failed check has Fix in a chat: the server reads the check's log, and a new chat opens in the branch's checkout, or in
  a new folder of its own without one, with the prompt in the box, not sent. Going to another pull request or page before it is
  ready cancels it
- A review opens in place with its whole text, and a file with its diff, the first 200 lines. A check and a commit open in
  the browser, and so does a file without lines to show, such as a picture

Open in a new chat, in the menu on the phone, puts the branch in a new worktree (`server/src/integrations/pullFolder.ts`) with a
chat that offers to start the project. No other folder changes its branch.

Approve and Merge send the commit you read (`sha`), and the server refuses both when there is a newer one. The page keeps
the version you read, says how many commits were added and how many files are different, and its button is Read the new
changes. After that the files that changed come first, marked Changed since you read it (`ops/PullReading.kt`).

On the phone a pull request is in one group only, and a row says the one state that matters most (`prState` in
`PullsLogic.kt`). At the bottom of its page are Comment, and Approve or, on my own, Merge; a comment that is written goes with
the approval. Failed checks are first, and a long press or a swipe right on one asks the agent to fix it. Its menu has the
agent's review, Fix in chat, Open the branch in a new chat, Open on GitHub and, on another's, Merge.

**MCP servers** lists the servers in two groups: Needs attention (a sign-in or a failure) and Working, seven until Show all.
Servers that are turned off stand behind one line under them. The search and the filter for Show (all, connected, not
connected, hidden) and Source show all they find (`shared/fixtures/mcp-groups.json`). The phone has one list by name, with
the servers that need a login or failed first under Needs you. The rest of its page's actions, adding a server and checking
them all, are in its menu.

- A row on the desktop has the name without the `claude.ai ` prefix and, under it, where the server comes from or why it does
  not work. One that needs attention has the button that helps: Sign in, Retry, or Details. "OAuth via Claude" is a server
  Claude signs in to itself. No row shows an icon
- A server's page has its facts and tools, and the actions that fit its state: Sign in, Retry (Reconnect on the phone),
  Enable or Disable for this chat, Hide or Show, and Move to Work or Personal. A claude.ai connector is managed on
  claude.ai, which opens in the browser
- Add gives the text to add a server: the desktop app copies it, the phone puts the set-up prompt in a chat. On the phone
  a server's facts and its error text are behind Show details. It can also add a claude.ai connector and shows each tool's inputs in a sheet
- No client can run a tool from a form

## Source Control on the phone

One line says the folder, the branch and how far it is ahead or behind. Under it are the message with Commit, then Staged,
Changes, "Committed since <base>" and the review findings. A group shows three files and "Show N more", or eight when it is
the only one.

- **A file** shows its folder and the lines it gained and lost; a file with staged and unstaged changes shows the same total
  in both groups. A swipe right stages or unstages it and a swipe left marks it as viewed. A long press has both, Attach as
  context, the copy items and Undo changes. Viewed files are kept per folder by path and blob, so a
  later edit clears the mark (`GitLogic.kt`, `shared/fixtures/viewed.json`)
- **The page's menu** has Stage all, Write the message, Review the changes, Refresh, Unstage all and Undo all, which asks
  first
- **The diff** opens with a tap and swipes between the changed files, with Keep and Undo below. Undo puts
  the whole file back to the last commit. A long press on a line opens a comment for the composer, and Undo there puts back
  only that change
- **After an undo** a line offers to bring the changes back for 10 seconds, from the copy the server kept ([workspace.md](workspace.md#source-control)).
  Without a copy nothing is undone, and a dialog says why with Retry (`app/hub/HubUndo.kt`).
  Undo of one change is refused when the file changed since the page read it; a line says so and the page shows the new text
- **Committed since** ("Not pushed" on the default branch) lists what the branch committed (`/api/git/branch`), per commit
  when there are several. A tap on a commit shows only its files. Its menu picks the base, opens all files, and shows
  uncommitted changes or hides whitespace changes

A line under Commit says when it also takes files staged outside the chat's folder (`also-commits.json`). A commit with a mark of a
conflict is refused in a dialog with the file and line, Go to line and Commit anyway (`conflict-marks.json`).

The desktop page is in [workspace.md](workspace.md).

## Settings

**Desktop** (`desktop/app/src/settings/`): Appearance (Theme System, Light or Dark), Editor (code font size, tab size,
insert spaces, word wrap), Models (the Claude accounts of the connected Mac, OpenRouter key, model search, favourites and default, Codex status, the New chats
provider), Macs (pick the server Mac; the window changes over to it in place), Tools (opens MCP servers and Design system) and About (version, Mac name).
Saved in `gpui-settings.json` in the app data folder. The list of groups stays at the left, and in a narrow window it is a
menu beside the search. The search (⌘F) finds a setting by its name or its group's, Enter opens the first one's group.

**Phone** (`app/SettingsUi.kt`): one page where every row shows its value, in four groups. A row with a few choices opens
them in a menu in place.

- **Agents**: Accounts with how many are signed in, New chats use, and OpenRouter, On or Off
  ([models.md](models.md#personal-and-work-claude-accounts))
- **This phone**: Theme, Text and code, Notifications ([workspace.md](workspace.md)), When Mekk is closed and Quiet hours. Text and code has the
  transcript's Text size (on top of Android's font size), the Transcript view of chats without their own, Code size and Wrap
  long lines. Transcript width is there only on a screen wide enough for two panes
- **When Mekk is closed** (`app/push/`): On, Off, Setting up or Not set up, with a line under it when there is something to
  do. It needs the ntfy app with your own server as its default. A tap registers with ntfy, and the phone sends the address
  it gets to the Mac in use and to Mordin, again when it changed or did not arrive. Each time the app is opened it goes to
  every Mac that had it, since one can lose it (ntfy said it was gone, or the Mac was moved or restored). Off takes it away
  from every Mac that has it. The line says when ntfy uses another server, when a Mac has no ntfy server set or did not get
  the address, and, checked only while Settings is open, when the phone or a Mac cannot reach the server. A read-only app
  changes nothing
- **Connection**: the Mac in use ([macs.md](../macs.md#macs))
- **About**: the version, and Count which features I use (off by default; turning it off asks first and deletes the counts).
  Counts are per feature per day, kept on the Mac for 90 days and never sent anywhere. Feature use, under it once something is
  counted or hidden, lists used and never used features for 7 or 30 days and hides or shows each. A hidden page leaves the
  menu and Tools. Older counts from the removed web app show as "web"

## Copy a file path

Copy path, Copy relative path (left out for a path outside the chat's folder) and Copy name follow
`shared/fixtures/copy-path.json`. The desktop app has Copy Path and Copy Relative Path in the row menus of the Explorer
and Source Control. On the phone a long press on a Files row or a file card opens them, and an open sketch's menu lists them.

Search in files uses `GET /api/search?q=` from 2 characters (`server/src/workspace/search.ts`): `git grep`, tracked and
untracked files without ignored ones, a plain folder search outside a repo, first 200 hits. The desktop Search page is in
[editor.md](editor.md); on the phone the box above the Files list shows hits as rows, and a tap opens the file at that
line.
