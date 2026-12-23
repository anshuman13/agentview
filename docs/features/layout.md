# Layout

There are two clients: the desktop app (GPUI, `desktop/`) and the phone app (Android, `android/`). They share the
server, the hub and the rules in `shared/fixtures`. A feature only one of them has says so.

## Desktop

Left to right: the activity bar, the sidebar, the page (or the editor) and the chat. The status bar runs along the
bottom, and the terminal opens over it.

- **Activity bar**: the sidebar toggle, then Codex, Explorer, Source control, GitHub pull requests, Sessions and
  Workspace, then Memory, Sketches, Travel, Finance and Usage, with Settings at the foot. In a low window the part
  above Settings scrolls. No page is a web view; only the Sketches preview is
- **Codex view**: Home, Tasks, Meetings and Library; Board and Routines under Planning. Up and Down move through the
  pages (`CODEX` in `desktop/app/src/sidebar/mod.rs`). Search opens from the palette's last row, the Slack summary from
  its card on Home, MCP servers and Design system from Settings > Tools; the palette finds all four
- **Sessions view**: a search box, the chats by project with a fold and a New chat button each, New chat here (⌘N), Start a
  chat in a folder (the macOS folder panel), and a Bin fold with Restore. A dot shows that a chat needs you, failed,
  finished or runs, and an unseen failed or finished one has a stronger title. A running one lists its agents (or its
  status) and a build's "7 of 18 done" under the title. The builds a chat started fold under it; those that run, wait on
  you or have news show even when folded. A folded project shows the most urgent state inside it, a failure you have seen
  last. Up and Down move over the listed rows, Enter opens. The footer has Help, which opens the palette
- **Row menu** (the ··· button that takes the age's place while you hover a chat in Sessions, or a right-click,
  `sidebar/row_menu.rs`): Mark as unread or read, Rename in place (Enter or leaving the field saves, Escape keeps the old
  name) and Delete, which moves the chat to the Bin and shows Undo until it is closed. Delete is greyed out for a chat that
  runs or waits on you, or that started one that does, also when a search hides that one (`deletable` in
  `sidebar/projects.rs`). It takes the builds a chat started with it; on such a build it takes only that one
- **Workspace view**: Work or Personal, then each repo with its chats and worktrees: New chat here, New chat in this
  folder, the branch chip, 5 chats and then Show all
- **Editor, Source Control and GitHub**: see [Editor](editor.md) and [Workspace](workspace.md). In a window too narrow
  for the editor and the chat, the chat beside the editor is hidden
- **Terminal** (⌘J): a panel with tabs, New and Clear, in the open chat's folder
- **Status bar**: the chat's folder and turn state on the left; the update item, running chats (opens Sessions), how
  many need you (opens the next one, as ⇧⌘N), usage strip, prompt cache countdown and the Mac on the right
- **Command palette** (⌘K, ⇧⌘P or F1), the one search: every page in `sidebar::PAGES`, the actions, open and saved chats,
  open tasks, meetings, Library pages and routines by title, at most 4 of a kind and 12 rows. The last row, "Search
  everything for ...", takes the text to the [Search page](hub.md#search), the only one that asks the hub for transcripts.
  Text in files has its own search (⇧⌘F)

Hub pages carry the Ask bar under them ([Codex](hub.md)).

## Phone

- **Tabs**: Codex, Sessions and More, which opens the More sheet. Sessions counts the chats that are Done or need you,
  without the one on screen (`appCounts` in `CountsLogic.kt`, `shared/fixtures/counts.json`). A chat has no tab: it opens
  over the page it came from, and it and the pages over it have no tab bar (`barShown` in `BottomBarLogic.kt`)
- **Back from a chat** (`ChatBack.kt`) goes to where it was opened from: Sessions, Home, Go through, another page, or the
  chat before it when that opened it (the running line, a build's card, a new chat). From a notification, a widget or a
  shortcut, and when the app starts again on a chat, it goes to Sessions. The swipe on the title and the line on top of a
  build or side chat add no way back. A half-typed message stays
- **More sheet**: Finance, Travel, Memory and Usage, then Files, Terminal, Source control and Pull requests. Show more adds
  Sketches, MCP servers and Deploy, and Settings is the icon in the sheet's title (`app/Tabs.kt`). A link that opens a
  page closes the sheet
- **Bottom bar**: the tab bar is flat with a hairline above it, and the selected tab has the text's own colour. A chat has
  the composer there. Empty and without the keyboard the composer is one row: +, the text and the mic, with Stop while running. While you type the text has the full
  width and grows to 6 lines, with +, the mic and Send (or Stop) under it; without the keyboard a draft shows 2 lines
- **The + menu** (`AddMenu.kt`) opens over the box and leaves the keyboard open: Camera, Photos, Files, Talk, Ask on the
  side, Connectors and Permission with its current value, which is picked in the menu. Connectors lists the chat's MCP
  servers with a switch that turns one off for this chat, and Manage opens the MCP page
- **Dictation** (`ComposerDictation.kt`): the mic turns the row under the text into Cancel, a level line, Stop and Send. The
  words appear in the text while you speak, and it listens through pauses until Stop or Send, a minute without a word or
  10 minutes. Cancel takes out only what was dictated, not what you typed meanwhile. Talk in the + menu is the same
  without Stop: Send ends it and marks the prompt as spoken
- **Chat settings**, from the chat's menu or the ring in the header: the name (a tap renames), Context with its ring, the
  plan's usage when it runs high, permission mode, model, effort, account, output style, transcript view, Add folder, the
  Running sheet ("Agents · 3" or "Run"), Tools and Close chat, which stops the agent and keeps the chat in Sessions. Add folder (Claude chats) lets Claude use a second folder, kept per
  session in
  `~/.agentview/added-dirs.json`; each shows as a chip above the field with a close mark
- **Page header**: every page has one header row: Back, the title and at most two icons. A line under
  the title shows only where a date matters, as on a trip or a pull request. Back, also the system back, returns to the tab open before
- **Pull to refresh** syncs Home, Tasks, Meetings, the Library and Routines
- **Scroll restore**: Back from a task or meeting returns the list to its place, per list and profile filter
- **Row swipes**: a swipe acts when released at least 80 dp from where it started; a task's left swipe past 55% of the
  row deletes instead of snoozing. Every swipe that completes, snoozes, moves, deletes, pins or archives shows one snack
  with Undo for 5 s; a newer swipe replaces it
- **Haptics**: a swipe action, a completed task, a long press, a pull refresh and a drop give a short tap
- **Touch targets** are at least 48 dp high
- **Offline**: an Offline and reconnecting badge shows after 2 s without the stream. A page that cannot load, and a
  write that fails, say "Can't reach the Mac" or "The Mac took too long to answer", with Retry where the page has it
  (`ui/Format.kt`). The interval sync runs only while the app is visible
- **Share to the app**: text or a link shared into AgentView asks "Add as task" (with a time read from the text), "Send
  to chat", or, when a meeting runs or starts within 15 minutes, "Add to meeting notes"
- **Phone alarm**: `mcp__agentview__phone_alarm` (time HH:MM, optional day within the next 7 days and label; no
  approval) sets an alarm in the phone's clock app. The server sends it to the native app stream (`client=phone`, not
  read-only) that opened last; with none it answers "No phone connected". In the background the app posts a "Set alarm
  07:30" notification and sets it on the tap. A read-only app does nothing, so the call ends after 20 s

Installing and updating the phone app is in [macs.md](../macs.md#native-android-app).

## Chat lists

The rules both clients or the server apply:

- **States**: Needs you (amber question mark), Failed (red dot, the last turn errored, cleared when the next starts),
  Running (arc in the agent colour) and Done (green dot, a turn ended since you last had the chat on screen)
- **Seen** is kept on the server, per row, so a chat split by /clear or run by a build has one mark. `seen.json` in
  `~/.agentview` holds when you last opened the chat (0 is Mark as unread) and `turn-ends.json` when its last turn ended
  and whether it failed. Your first message in a chat makes its entry; a chat with no entry, such as a scheduled job
  you never opened, is never unseen. The server works out `unseen` for open and saved chats and sends a `seen` message
  to every client when a mark changes (`server/src/host/seen.ts`). An open chat's own fields win over the saved ones.
  A chat is seen when its transcript is on screen. The phone reports the chat it shows while the app is in front,
  when it comes on screen and when a turn ends there (`app/hub/HubSeen.kt`). The desktop app reports it in the front
  window: when the chat opens, when you come back to it with a mark on it, and when a turn ends while you watch
  (`desktop/app/src/store/seen.rs`). Marking the chat on screen as unread lasts until you leave it and come back, or click it
- **What needs you**, in order: needs you (longest wait first), failed and unseen, finished and unseen (newest first),
  running (by title). A failed chat you have seen keeps its label but leaves the list. The rule is `needsYou` in
  `shared/chat/needsYou.ts`, with its cases in `shared/fixtures/needs-you.json`. The phone's Home, Chats sheet and row states
  run it (`sessions/NeedsYou.kt`), the desktop runs it in `desktop/app/src/sidebar/rules.rs`,
  for Sessions and for the lists on Home and on an empty chat (`desktop/app/src/needs/`)
- **Title**: your own name for the chat, else its first prompt. A first prompt that starts with @mentions is titled by
  its next text, then "About store.ts" for a file or "Follow-up chat" for a chat, at most 80 characters
- **Search** finds chats by every word of the query across title, saved title, first prompt, summary, branch and repo
  (`chatMatches` in `Folders.kt`)
- **Order** is taken when the list is shown and kept while it is open: a chat that changes state keeps its place and a
  new one goes first once (`shared/fixtures/session-order.json`)
- **Bin**: Archive (Delete on the desktop) moves a chat to the bin for 7 days. After that its transcript and subagent folder move to
  `~/.agentview/transcripts/<cwd-slug>/<id>.jsonl.gz`; Delete for good and Empty bin delete them instead
  (`server/src/agent/claude/sessions/bin.ts`). Hours left follow `shared/fixtures/bin-left.json`
- **Auto-archive**: once an hour the server archives every chat idle for 7 days (`ARCHIVE_MS`), except pinned chats,
  open chats that run or wait on you, and the latest row of each folder (`autoArchive.ts`)
- **Worktrees**: deleting a chat removes the git worktrees its helper subagents ran in, changes and all; a helper's
  branch goes too unless it has commits the checkout lacks
- **Pins** are kept in `~/.agentview/pins.json`, so every device sees them. A binned chat keeps its pin until it is
  deleted for good
- **Folder missing**: a chat whose folder is gone stays listed. `/api/sessions` marks it `missing`, and the server opens
  it read-only: a prompt gets a system line instead of being sent
- **Code folder**: the code folder follows the agent across worktrees. When it edits a file in a linked worktree inside
  the workspace folders or `~/.paseo/worktrees`, the chat's `workDir` becomes that worktree; an edit in the chat's own
  folder brings it back (`server/src/workspace/codeDir.ts`)

On the phone:

- **Sessions** has the chats of every project in one list (`sessionGroups` in `ListLogic.kt`), and a chat is in exactly one
  group: the ones that need you, Working, Ready for you (failed ones first, then finished ones you have not opened) and
  Earlier. A build has a row of its own only while it has a state. Working and Ready for you show 3 rows, and Earlier what
  fills the screen, then "Show all N". In Earlier pinned chats are first, then the newest
- The chat that waits longest is a card with what it asks. A plain permission has Deny and Allow there, with the whole
  command, the file and size of an edit, or every field of another tool (`rowAsk` in `RowAsk.kt`). A question, a plan, a
  permission that asks twice and one too long for the card open the chat instead, and read-only mode has no buttons. A
  tap answers only the request the card shows: if the chat no longer waits for it, nothing is sent and "Already answered"
  shows. The buttons take no taps for the first half second
- A row is its ring, its title, one muted line that ends with the project, and its age. The line says what the chat asks,
  how far it is, its last words, "Failed", or for a quiet one at most one of No activity for 10 min, Folder missing, Paused,
  the time of its next round, Pinned and Muted
- A long press opens the row's menu: Answer for one that asks (in a sheet), Retry for a failed one, Resume for a stalled one,
  Builds, Pin, Rename, Mark as unread, Mute, New chat in the project, Close chat and Archive. Six show at most and the rest
  is behind More. A row swipes right to pin and
  left to archive, which asks first. A running or waiting chat only swipes right, and nothing swipes in read-only mode.
  A long press on Ready for you has Mark all read
- From 80% of a usage limit one muted line on top names the fullest one and opens Usage (`nearLimit` in `UsageLogic.kt`)
- **Search** (the icon in the header) finds chats and messages, in one project when you pick it; a project without words
  lists all its chats. The Bin is at its end behind "Show N in the bin" (`shared/fixtures/bin-search.json`), with
  "<repo> · 6d left" per chat. A tap restores one after a question, and a long press has Restore and Delete for good.
  Empty bin is the last row
- **+** opens the [New chat](chats.md#new-chat-fork-and-rewind) form, which also has Ask by voice
- An open chat that failed ends with "<Provider> stopped: <the error's first line>" and Retry; a stalled one has Resume above
  the composer, which stops the hung turn and sends "continue" once

## Chat transcript

Opening a chat sends its last 150 events; older ones are paged in on demand, 150 at a time, with the scroll held on the
same row. The desktop app and the phone load them when you scroll to the top. The phone also loads up to 3 pages by
itself when a chat opens with fewer than 3 replies, keeps a "Show earlier (N hidden)" row to tap after a page failed, and
folds a prompt of more than 6 lines behind Show more.

On the phone a tap on the chat's title opens the outline: one row per prompt, newest first, with what came of it
(the agent's "done" lines, else the first line of the reply, or the question it waits on), the files changed and the time.
It has day headings, a search and the chips All, Questions and Changed files. A tap goes to that turn and loads the pages
up to it first. The host builds it for the whole chat (`shared/chat/outline.ts`, `GET /api/chat/outline`, cases in
`shared/fixtures/outline.json`); when the host cannot, the phone lists the loaded messages and says "Loaded messages
only".

## Specs

- **Spec tasks**: a Markdown file under `.agentview/specs/`, `.claude/specs/` or `.kiro/specs/` with `- [ ]` or `- [x]`
  lines gets a Tasks header with "N of M done" in the desktop editor and the phone's file view. The phone lists the open
  tasks, and a tap on one shows it whole with Start. Start sends that task to the chat with the rule to mark it in progress and tick it when done, queued while the agent runs. The parser is
  `shared/build/specTasks.ts` with `shared/fixtures/spec-tasks.json`, mirrored in `workspace/FilesLogic.kt` and
  `workspace/editor/spec.rs`
- **A spec from a request**: `/build <request>` writes one first and waits for Build all ([Runs](runs.md))
- `/spec-review <path>` has the agent start two subagents that see only the spec: one lists what it had to guess, one
  checks the paths, names and commands it names against the repo

## Links

The server serves no web app: `/` and unknown paths answer 404. A link with `?chat=<id>` from localhost or a NetBird
host, as in notification clicks, opens that chat in the desktop app (`desktop/app/src/shell/link.rs`); any other link
only raises the window.

## Deploy, Pull requests and MCP servers

**Deploy** (only with `deployUrl` set in `~/.agentview/settings.json`) lists the app's environments: what is deployed, by
whom, and HEAD. Deploy, Branch and Roll back each ask first, with a warning for production; Escape closes the question. An app switch shows when the
repo has several, and the log is polled every 3 s. On the phone a tap on an environment opens a sheet with these actions and
the link to its commit, and the log is behind Show the log. Desktop: `desktop/app/src/ops/deploy.rs`.

**Pull requests** has three groups: waiting for my review, mine and all open. A row shows checks and review state, on the
desktop with a button for the chat that made the PR. Its page has the description, checks, reviews, files and commits, and
Open on GitHub. A `gh` setup error shows its fix. Approve, request changes, comment, merge, check out and the
review findings' Fix and Dismiss are on the phone only.

On the phone a pull request is in one group only, and a row says the one state that matters most (`prState` in
`PullsLogic.kt`). At the bottom of its page are Comment, and Approve or, on my own, Merge; a comment that is written goes with
the approval. Failed checks are first, and a long press or a swipe right on one asks the agent to fix it. Its menu has the
agent's review, Fix in chat, Check out, Open on GitHub and, on another's, Merge.

**MCP servers** lists the servers in Needs attention (a login or a failure), Active and Off, with search and a filter for
Show (all, connected, not connected, hidden) and Source (`shared/fixtures/mcp-groups.json`). The phone has one list by
name, with the servers that need a login or failed first under Needs you. The rest of the page's actions, adding a server
and checking them all, are in its menu.

- A row has the service's icon, its name without the `claude.ai ` prefix, its state and where it comes from. The phone
  shows no icon. The server fetches it from the service's own site and caches it in `~/.agentview/mcp-icons`
  (`server/src/integrations/mcpIcons.ts`)
- A server's page has its facts and tools, and the actions that fit its state: Log in, Reconnect, Enable or Disable for
  this chat, Hide or Show, and Move to Work or Personal. A claude.ai connector is managed on claude.ai, which opens in
  the browser
- Add gives the text to add a server: the desktop app copies it, the phone puts the set-up prompt in a chat. On the phone
  a server's facts and its error text are behind Show details. It can also add a claude.ai connector and shows each tool's inputs in a sheet
- No client can run a tool from a form

## Source Control on the phone

One line says the folder, the branch and how far it is ahead or behind. Under it are the message with Commit, then Staged,
Changes, "Committed since <base>" and the review findings. A group shows three files and "Show N more", or eight when it is
the only one.

- **A file** shows its folder and the lines it gained and lost; a file with staged and unstaged changes shows the same total
  in both groups. A swipe right stages or unstages it and a swipe left marks it as viewed. A long press has both, Attach as
  context, the copy items and Discard changes, which asks first. Viewed files are kept per folder by path and blob, so a
  later edit clears the mark (`GitLogic.kt`, `shared/fixtures/viewed.json`)
- **The page's menu** has Stage all, Write the message, Review the changes, Refresh, Unstage all and Discard all, which asks
  first
- **The diff** opens with a tap and swipes between the changed files, with Keep and Discard below. Discard asks first and puts
  the whole file back to the last commit. A long press on a line opens a comment for the composer, and Revert there puts back
  only that change, after it asks
- **Committed since** ("Not pushed" on the default branch) lists what the branch committed (`/api/git/branch`), per commit
  when there are several. A tap on a commit shows only its files. Its menu picks the base, opens all files, and shows
  uncommitted changes or hides whitespace changes

The desktop page is in [workspace.md](workspace.md).

## Settings

**Desktop** (`desktop/app/src/settings/`): Appearance (Theme System, Light or Dark), Editor (code font size, tab size,
insert spaces, word wrap), Models (the Claude accounts of the connected Mac, OpenRouter key, model search, favourites and default, Codex status, the New chats
provider), Macs (pick the server Mac; the app restarts on it), Tools (opens MCP servers and Design system) and About (version, Mac name).
Saved in `gpui-settings.json` in the app data folder.

**Phone** (`app/SettingsUi.kt`): one page where every row shows its value, in four groups. A row with a few choices opens
them in a menu in place.

- **Agents**: Accounts with how many are signed in, New chats use, and OpenRouter, On or Off
  ([models.md](models.md#personal-and-work-claude-accounts))
- **This phone**: Theme, Text and code, Notifications ([workspace.md](workspace.md)) and Quiet hours. Text and code has the
  transcript's Text size (on top of Android's font size), the Transcript view of chats without their own, Code size and Wrap
  long lines. Transcript width is there only on a screen wide enough for two panes
- **Connection**: the Mac in use ([macs.md](../macs.md#macs))
- **About**: the version, and Count which features I use (off by default; turning it off asks first and deletes the counts).
  Counts are per feature per day, kept on the Mac for 90 days and never sent anywhere. Feature use, under it once something is
  counted or hidden, lists used and never used features for 7 or 30 days and hides or shows each. A hidden page leaves the
  More sheet. Older counts from the removed web app show as "web"

## Copy a file path

Copy path, Copy relative path (left out for a path outside the chat's folder) and Copy name follow
`shared/fixtures/copy-path.json`. The desktop app has Copy Path and Copy Relative Path in the row menus of the Explorer
and Source Control. On the phone a long press on a Files row or a file card opens them, and an open sketch's menu lists them.

Search in files uses `GET /api/search?q=` from 2 characters (`server/src/workspace/search.ts`): `git grep`, tracked and
untracked files without ignored ones, a plain folder search outside a repo, first 200 hits. The desktop Search page is in
[editor.md](editor.md); on the phone the box above the Files list shows hits as rows, and a tap opens the file at that
line.
