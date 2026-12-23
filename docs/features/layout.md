# Layout

There are two clients: the desktop app (GPUI, `desktop/`) and the phone app (Android, `android/`). They share the
server, the hub and the rules in `shared/fixtures`. A feature only one of them has says so.

## Desktop

Left to right: the activity bar, the sidebar, the page (or the editor) and the chat. The status bar runs along the
bottom, and the terminal opens over it.

- **Activity bar**: the sidebar toggle, then Codex, Explorer, Source control, GitHub pull requests, Sessions and
  Workspace, then Memory, Sketches, Travel, Finance and Usage, with Settings at the foot. In a low window the
  icons move closer, and in a very low one the part above Settings scrolls. No page is a web view; only the Sketches preview is
- **Pages without a list** (Finance, Travel, Usage, Sketches, Settings, MCP servers, Design system) close the sidebar while
  they show, and it comes back on the next page. A view opened from the activity bar beside them stays until you leave the page
- **Codex view**: Home, Tasks, Meetings and Library; Board and Routines under Planning. Up and Down move through the
  pages (`CODEX` in `desktop/app/src/sidebar/mod.rs`). Search opens from the palette's "Search everything", the Slack summary from
  its card on Home, MCP servers and Design system from Settings > Tools; the palette finds all four
- **Sessions view**: a search box, the chats by project with a fold and a New chat button each, New chat here (⌘N), Start a
  chat in a folder (the macOS folder panel), and a Bin fold with Restore. A chat is one line with its age at the right. A dot
  shows that it needs you, failed, finished or runs, and an unseen failed or finished one has a stronger title. Only one
  that runs or waits has a second line: a build's "7 of 18 done" and its agents (or the status), or what it asks; the tip
  has a line that is cut in full. A chat that needs you stands first in its project (`groups` in `sidebar/projects.rs`).
  The builds a chat started fold under it; those that run, wait on
  you or have news show even when folded. A folded project shows the most urgent state inside it, a failure you have seen
  last. Up and Down move over the listed rows, Enter opens. The footer has Help, which opens the palette
- **Row menu** (the ··· button that takes the age's place while you hover a chat in Sessions, or a right-click,
  `sidebar/row_menu.rs`): Mark as unread or read, Rename in place (Enter or leaving the field saves, Escape keeps the old
  name) and Delete, which moves the chat to the Bin and shows Undo until it is closed. Delete is greyed out for a chat that
  runs or waits on you, or that started one that does, also when a search hides that one (`deletable` in
  `sidebar/projects.rs`). It takes the builds a chat started with it; on such a build it takes only that one
- **Workspace view**: the title with Start a chat in a folder and New chat here, a search, and Work or Personal when both
  have repos. Then each repo, with its colour on the icon, its branch chip, New chat in this folder, its worktrees and 7
  chats before Show all. The chats look and sort as in Sessions
- **Editor, Source Control and GitHub**: see [Editor](editor.md) and [Workspace](workspace.md). In a window too narrow
  for the editor and the chat, the chat beside the editor is hidden
- **Terminal** (⌘J): a panel in the open chat's folder. Its bar has the tabs, New and Close, which closes the shown
  terminal and with the last one the panel. A click on the bar folds it
- **Status bar**: the chat's folder (shows Sessions) and turn state on the left, with the turn's time while it works. The
  state opens the chat, or Settings, Macs while there is no connection. On the right the update item, running chats (shows
  Sessions), how many need you (opens the next one, as ⇧⌘N) and the usage of the chat's account, which opens Usage. Usage
  is the fuller of the 5 hour and week limits; its tip has both, when they reset and when the prompt cache runs out
- **Command palette** (⌘K, ⇧⌘P or F1), the one search. Before you type it lists the 5 rows used last and then the pages. A
  text finds pages first, then actions, open and saved chats, open tasks, meetings, Library pages and routines by title, at
  most 4 of a kind and 12 rows. "New chat in <name>" starts a chat in another project. What a row is and its key stand muted at the right. Under them "Search everything for
  ..." takes the text to the [Search page](hub.md#search), the only one that asks the hub for transcripts. The last row,
  "Add task: ...", adds the text as a task and stays on the page, which says "Added" with Undo. The date, repeat, tags and
  estimate it read stand at its right. The action "Add task" opens Tasks with its field focused.
  Text in files has its own search (⇧⌘F)

Hub pages carry the Ask bar under them ([Codex](hub.md)).

### Menus and dialogs

A menu has its keys at the right and its destructive entry last, in red under a line (`kit::menu_item` is an entry with a
key). A dialog (`desktop/app/src/theme/dialog.rs`, drawn with `kit::dialog`) has a question as its title, one sentence,
Cancel and one filled button named for the act. Enter answers it, but not when it deletes: there Tab goes to the button
first. Escape or a click beside it cancels, and the focus returns to where it was. Delete in the Explorer, Discard and
Stage All & Commit ask this way; a chat goes to the Bin at once, with Undo.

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

On the way back to Home, the meetings list and Search hub, the row you opened is marked again, so the arrows go on from it.

## Phone

- **Tabs**: Codex, Chat, Sessions and More, which opens the More sheet. The Chat tab counts the requests that wait in the
  chat on screen, and Sessions the other chats that are Done or need you (`appCounts` in `CountsLogic.kt`,
  `shared/fixtures/counts.json`)
- **More sheet**: Settings, Usage, Finance and MCP servers, then Files, Terminal, Source control and Pull requests, then
  Travel, Sketches and Deploy under Other. A link that opens a page closes the sheet
- **Bottom bar**: the tab bar is a floating pill with a filled pill on the selected tab. Empty and without the
  keyboard the composer is one row: +, the text and the mic, with Stop while running. While you type the text has the full
  width and grows to 6 lines, with +, the mic and Send (or Stop) under it; without the keyboard a draft shows 2 lines.
  While you compose the tab bar slides away until the field is left empty; a draft keeps it hidden (`BottomBarLogic.kt`)
- **The + menu** (`AddMenu.kt`) opens over the box and leaves the keyboard open: Camera, Photos, Files, Talk, Ask on the
  side, Connectors and Permission with its current value, which is picked in the menu. Connectors lists the chat's MCP
  servers with a switch that turns one off for this chat, and Manage opens the MCP page
- **Dictation** (`ComposerDictation.kt`): the mic turns the row under the text into Cancel, a level line, Stop and Send. The
  words appear in the text while you speak, and it listens through pauses until Stop or Send, a minute without a word or
  10 minutes. Cancel takes out only what was dictated, not what you typed meanwhile. Talk in the + menu is the same
  without Stop: Send ends it and marks the prompt as spoken
- **Chat settings**, from the ring in the header or the chat's menu: Context, permission mode, model, effort, account,
  output style, transcript view and Add folder. Add folder (Claude chats) lets Claude use a second folder, kept per
  session in
  `~/.agentview/added-dirs.json`; each shows as a chip above the field with a close mark
- **Page header**: Deploy, MCP Servers, Settings, Files, Source Control and Pull Requests have one header row: Back, the
  title, a muted subtitle and at most one trailing control. Back, also the system back, returns to the tab open before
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
  A chat is seen when its transcript is on screen. The phone reports the chat on its Chat tab while the app is in front,
  when it comes on screen and when a turn ends there (`app/hub/HubSeen.kt`). The desktop app reports it in the front
  window: when the chat opens, when you come back to it with a mark on it, and when a turn ends while you watch
  (`desktop/app/src/store/seen.rs`). Marking the chat on screen as unread lasts until you leave it and come back, or click it
- **What needs you**, in order: needs you (longest wait first), failed and unseen, finished and unseen (newest first),
  running (by title). A failed chat you have seen keeps its label but leaves the list. The rule is `needsYou` in
  `shared/chat/needsYou.ts`, with its cases in `shared/fixtures/needs-you.json`. The phone's Home, Chats sheet and row states
  run it (`sessions/NeedsYou.kt`), the desktop runs it in `desktop/app/src/sidebar/rules.rs`,
  for Sessions and for the lists on Home (`desktop/app/src/needs/`)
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

- The Sessions tab starts with a search field and the chips All, Needs you, Running and Done, which scroll away with the
  list. A chip's number is the rows it opens (`ListLogic.kt`); Needs you also counts failed chats and builds that
  stopped for you. Work or Personal is picked in the header's menu and shows after the title
- Below them is a Resume row (the chat touched last), left out when that chat is already the first row, then every
  project with chats as a group, the most recently active first. A group with no open chat and none in the last 2 days
  starts folded; an open one shows its 5 newest chats (8 when it is the only project), then Show all N, which opens the project's page with the same
  chips. Account usage ends the list
- A row is the state icon, the title and its age, with a meta line under it. A chat's builds fold behind a twistie, and
  each build row shows "3 of 18" while it runs. The row shows the most urgent state of the chat and those builds, so a
  finished build you have not opened marks it Done
- The row menu (long press) has Resume for a stalled chat, Retry for a failed one, Answer for one that needs you, Pin,
  Mark as unread, Mute, Rename, Close chat and Archive. A row swipes right to pin and left
  to archive, which asks first. A running or waiting chat only swipes right, and nothing swipes in read-only mode
- The Bin under the projects shows "<repo> · 6d left" per chat, with Restore, Delete for good and Empty bin. While
  the search has text, a last row "Show N in the bin" lists the binned matches (`shared/fixtures/bin-search.json`)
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
  lines gets a Tasks header with "N of M done" in the desktop editor and the phone's file view. Start sends that task to
  the chat with the rule to mark it in progress and tick it when done, queued while the agent runs. The parser is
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

**Deploy** (only with `deployUrl` set in `~/.agentview/settings.json`) has a row per environment: what runs there, since
when and by whom, and "4 commits behind" when HEAD has more, which opens the list of them. Only such a row has a Deploy
button, and it asks once, with a warning for production. The row's menu has Deploy a branch or commit and Roll back. While
a deploy runs the row shows its step and how long it has taken, read every 10 s, and the log of one started here stands
below, polled every 3 s. An app switch shows when the repo has several. Desktop: `desktop/app/src/ops/deploy.rs`.

**Pull requests** lists the open ones in the sidebar: waiting for my review, mine, and Other open with those in neither (the
phone lists all open there). A group with none is left out. A row shows checks and review state, and a button for the
chat that made the PR. The page beside the list opens on the first one waiting for my review, else my first with a failed
check, else my first, else the first; the keys stay in the list, and what you choose stays when you come back. It shows its
description, checks (failed first), reviews, files and commits, seven of each until Show all, and Open on GitHub. A `gh`
setup error shows its fix there. An empty list and a failed load are told there too, once. Approve, request changes,
comment, merge, check out and the review findings' Fix and Dismiss are on the phone only. Desktop:
`desktop/app/src/ops/pulls.rs` (the list) and `pull_page.rs`.

- A failed check has Fix in a chat: the server reads the check's log, and a new chat opens in the branch's checkout, or in
  the repository without one, with the prompt in the box, not sent. Going to another pull request or page before it is
  ready cancels it
- A review opens in place with its whole text, and a file with its diff, the first 200 lines. A check and a commit open in
  the browser, and so does a file without lines to show, such as a picture

**MCP servers** lists the servers in two groups: Needs attention (a sign-in or a failure) and Working, seven until Show all.
Servers that are turned off stand behind one line under them. The search and the filter for Show (all, connected, not
connected, hidden) and Source show all they find (`shared/fixtures/mcp-groups.json`). The phone has one list by name, with
the servers that need a login or failed first.

- A row on the desktop has the name without the `claude.ai ` prefix and, under it, where the server comes from or why it does
  not work. One that needs attention has the button that helps: Sign in, Retry, or Details. "OAuth via Claude" is a server
  Claude signs in to itself. On the phone a row has the service's icon, which the server fetches from the service's own
  site and caches in `~/.agentview/mcp-icons` (`server/src/integrations/mcpIcons.ts`)
- A server's page has its facts and tools, and the actions that fit its state: Sign in, Retry (Reconnect on the phone),
  Enable or Disable for this chat, Hide or Show, and Move to Work or Personal. A claude.ai connector is managed on
  claude.ai, which opens in the browser
- Add gives the text to add a server: the desktop app copies it, the phone puts the set-up prompt in a chat. The phone
  can also add a claude.ai connector and shows each tool's inputs in a sheet
- No client can run a tool from a form

## Source Control on the phone

Each file row has a menu (Attach as context, Open file, stage, unstage, discard, copy path) and a Mark as viewed circle.
Viewed rows are kept per folder by path and blob, so a later edit clears the mark (`GitLogic.kt`, `shared/fixtures/viewed.json`). "Committed since <base>" (or "Not pushed" on the default branch) lists
what the branch committed (`/api/git/branch`), per commit when there are several, against a base you pick. A review pager
swipes through the changed files with Keep and Revert, where Revert restores the whole file. A line under Commit says when it
also takes files staged outside the chat's folder. The desktop page is in [workspace.md](workspace.md).

## Settings

**Desktop** (`desktop/app/src/settings/`): Appearance (Theme System, Light or Dark), Editor (code font size, tab size,
insert spaces, word wrap), Models (the Claude accounts of the connected Mac, OpenRouter key, model search, favourites and default, Codex status, the New chats
provider), Macs (pick the server Mac; the window changes over to it in place), Tools (opens MCP servers and Design system) and About (version, Mac name).
Saved in `gpui-settings.json` in the app data folder. The list of groups stays at the left, and in a narrow window it is a
menu beside the search. The search (⌘F) finds a setting by its name or its group's, Enter opens the first one's group.

**Phone**: a list of groups, each with its own page, and the Mac address ([macs.md](../macs.md#macs)).

- Appearance has the colour mode as three previews (System, Light, Dark), the transcript's Text size (Small, Medium,
  Large, on top of Android's font size), the Transcript view (Normal, Thinking, Verbose) of chats without their own,
  Transcript width, which only changes tablets and landscape, Wrap long lines in code (code blocks, tool input, diffs
  and opened files) and the Code font size
- Models has the Claude accounts of the connected Mac with their sign-in ([models.md](models.md#personal-and-work-claude-accounts)),
  the OpenRouter settings and the provider for new chats
- Notifications has a switch per kind and quiet hours ([workspace.md](workspace.md)), and opens Android's page for sounds
- Privacy has Feature analytics (off by default; turning it off asks first and deletes the counts). Counts are per
  feature per day, kept on the Mac for 90 days and never sent anywhere
- About has the installed version. Feature use, under it, lists used and never used features for 7 or 30 days and hides or shows each. A hidden page
  leaves the More sheet. Older counts from the removed web app show as "web"

## Copy a file path

Copy path, Copy relative path (left out for a path outside the chat's folder) and Copy name follow
`shared/fixtures/copy-path.json`. The desktop app has Copy Path and Copy Relative Path in the row menus of the Explorer
and Source Control. On the phone a long press on a Files row or a file card opens them, and the Sketches menu lists them.

Search in files uses `GET /api/search?q=` from 2 characters (`server/src/workspace/search.ts`): `git grep`, tracked and
untracked files without ignored ones, a plain folder search outside a repo, first 200 hits. The desktop Search page is in
[editor.md](editor.md); on the phone the box above the Files list shows hits as rows, and a tap opens the file at that
line.
