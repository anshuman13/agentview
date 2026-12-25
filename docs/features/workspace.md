# Workspace and notifications

## Workspace

Repos come from the `roots` and `personalRoot` folders in `~/.mekk/settings.json` (default `~/workspace`). `AGENTVIEW_ROOTS` (colon-separated) overrides them.
Chats start only inside these folders or Paseo worktrees.

- Chats keep running in the background. Ones that need you are marked and listed first
- Failing CI on your pull request shows under Needs you, and once autofix is on a fix chat starts by itself, once per pushed
  commit; the item then says "Fixing in" with the chat and opens it. `autofix` in `~/.mekk/attention.json`
  limits that to the listed repo names, `false` or no key leaves it off. The commit to chat map is kept in
  `~/.mekk/autofix.json`, so a restart does not start a second fix chat for a commit
- A chat closes after 10 idle minutes with no one viewing it. Reopen it from Recent
- `GET /api/worktrees` says what each worktree still `holds`: files not committed, commits only on this Mac, commits on no branch, a changed
  `.env` or that it is in use. It can be removed only when it holds nothing, however long it was idle (`server/src/workspace/holds.ts`)
- A worktree shows Merged when its last commit is in a merged pull request and nothing is uncommitted. The branch name alone does not count

## Source Control

The desktop page (`desktop/app/src/workspace/changes/`) has the staged and unstaged lists, the commit box and the history.
The phone's page is in [layout.md](layout.md#source-control-on-the-phone).

- **Lists**: a changed file opens as an inline diff with Stage, Unstage and Revert per block ([editor.md](editor.md)). The page
  opens with the keys on the list: ↑ and ↓ move, Enter shows the diff, Space stages, `c` goes to the commit message, `g` has
  it written and `p` pushes ([keyboard.md](keyboard.md)). A row
  and its group have Stage, Unstage and Undo, and the row menu has Open Changes, Open File, the copy
  items and, for untracked files, Add to .gitignore
- **Undo** puts files back to what is staged or committed and removes new ones. The server keeps a copy first
  (`server/src/workspace/undone.ts`), and without one nothing is undone and the page says why, with Retry. A line under the files then
  offers to bring them back until the next write, and that can be undone too. Undo All asks first, one file does not. A file that
  changed since is named before its text is replaced, and that text is kept as well (`shared/fixtures/undo-text.json`). Copies are in
  `~/.mekk/undone/` for 7 days, also after a restart, but no page lists them yet. An undo of one block in the editor is an edit there, and ⌘Z takes it back
- **A row** has the file's icon, name, folder and state letter. The folder is short, as in `src/…/session`; files of one
  name show where their paths part, as in `…/web/…/session`. The tip has the whole path, and the row's buttons lie over
  the folder while the pointer is on it
- **Commit box**, shown while there is something to commit: the message, Commit, Commit & Push and Commit & Sync. The sparkle button writes a message and puts the caret in it: the
  server reads the staged diff, or with nothing staged in the chat's folder that folder's changes plus what is staged outside it, and asks Haiku in one turn for a subject of at most
  50 characters in the style of the last 10 (`history/commitMessage.ts`). ⌘Enter while files are being staged commits once
  they are, and not at all when the stage fails. Files staged outside the chat's folder go into the commit too, and a line
  under the button says so with the file's name, or with their number and the names in its tooltip. The question before
  staging everything says it as well (`shared/fixtures/also-commits.json`). Each chat keeps its own message until the app
  quits
- **Amend** (`amend.rs`): `a` or Amend Last Commit in the ··· menu puts the last commit's whole message in the box, with the
  commit named above it and Cancel. Cancel, Escape and a switch to another chat bring back what stood in the box before; a
  message you had changed returns with the next Amend of that commit. The entry is off for a pushed commit and for a merge,
  and its tooltip says why. An amend is refused when another commit came on top meanwhile
- **Sync**: Pull shows when the branch is behind. Push shows when there are commits to send, also on a branch that was never
  pushed, where it makes the branch on `origin`; Fetch and Amend Last Commit are in the ··· menu. Pull only moves the branch forward
  while all your commits are pushed. With commits of your own it merges (`pull-merge`), and so does Commit & Sync. Push never
  forces
- **Stopped on conflicts**: while git has stopped in a merge, rebase, cherry-pick or revert, also one started in a terminal,
  a line over the files says so with the number of files left and Abort, which asks first. It takes the place of the commit
  box, and Pull and Push wait. A file in conflict (`!`) opens in the editor at its first marker. In a merge its menu has
  Keep mine and Take theirs; a file you edited by hand is asked about first. The other operations swap the two sides, so
  they do not offer them. Staging a file tells git it is solved, and asks when a marker is still in it. With none left, Finish
  Merge, or Continue with the operation's name, goes on. Conflicts outside the chat's folder count as files left too, and a
  line names the first one: they are solved in a chat in the repository's root
- **Marks of a conflict** in what is staged stop a commit, an amend and the end of a merge or rebase. The line under the files names
  the file and the line, with Go to line and Commit anyway, which asks first: a manual can have text that only looks like such marks
- **How it went** stands under the files until the next write: "Committed, not pushed" with Push beside it, "Pushed 2 commits",
  "Pulled 3 commits", "Already up to date" when a pull brought nothing, or what was refused. A refused commit keeps its message.
  A write that ends while another chat is shown changes nothing there: its commit empties its own chat's message, a refusal
  shows when you come back, and a question it would ask is dropped.
  A push refused because others pushed first has Pull & Merge beside it; the text of a hook opens at its end, where the reason is
- **A pull your own changes block** says so with the files' names and has Pull & keep my changes beside it, and `u` again does
  the same: git sets the changes aside, pulls and puts them back in one command. A changed file that was staged is then no
  longer staged; a new one still is. When the changes clash with the pull the line says that they are safe in the stash, and
  the file has both texts. Once no file is in conflict, Remove the kept copy (`x`) stands under the files and asks first. It
  drops the entry this pull made, found by its hash, and says so when that is gone. The app forgets which entry it was when it
  quits; then it is dropped in a terminal. When the merge stops on conflicts they come back once it is finished or aborted. A file in the way
  that is not in git has to be moved or deleted
- **History** (`history.rs`): `h`, a click on the branch or View History puts the graph in the main area, 200 commits a page,
  each with its author and day. A page under 720 px shows two branches or tags of a commit and keeps the rest, and the hash,
  in the row's tooltip. The search field finds words in the messages, and takes `author:`, `file:` and `sha:`.
  `file:` takes part of a name, with `*` and `?` as wildcards and brackets as they are
- **A commit** (`commit.rs`) opens with its title, author, date, hash and the rest of its message, then its files and the diff
  of the first one, against its first parent or, for the first commit, an empty folder. "← History" and Escape lead back to
  the same row
- **Compare**, in the history's header, opens the fields From and To: two refs compare directly (two dots) or from their
  merge base, and To can be the files on disk, with those that were never committed. A file that From does not have is
  marked New. Review changes in a build opens its range the same way
- Diffs show inline or split. A graph, search, commit or file that did not load has a line with Retry, and the rows from
  before stay

Branches, tags, remotes, stashes, worktrees, reset, undo commit, force push and starting a cherry-pick, revert or rebase are in
no client. The phone can check out and merge a pull request. Use git in the terminal for the rest.

### Routes

`/api/git/` runs in the chat's code folder (`server/src/workspace/history/`, `historyRoute` before `gitRoute`). A GET without
`chat=` falls back to the last viewed chat; a write whose `chat=` names a closed chat answers 404 "That chat is gone, reopen
it". The routes clients use:

- `status` (`outside` has the files outside the chat's folder that are `staged` or in `conflicts`, named as `../a.ts`),
  `stage`, `unstage`, `stage-hunk` and `unstage-hunk` (one change block, given as the index text),
  `discard` (back to the staged text) and `revert` (back to the last commit), which answer with the copy's `id` and `files` in `undone`,
  `bring-back` (`id`; answers with `changed` and writes nothing when files changed since, until `force: true`),
  `ignore`, `commit` (`amend: true` is refused for a merge commit and for one any remote branch contains; a new
  mark of a conflict in the staged text is refused with its file and line until `force: true`, here and in `<operation>-continue`),
  `commit-message`, `fetch`, `pull`, `pull-merge` and `push`. The two pulls answer with the number of
  commits that came in, without the merge itself, in `pulled`, and take `autostash: true`; they, `merge-continue` and
  `merge-abort` answer with git's text in `clash` when the changes set aside did not fit and are still in the stash
- `resolve-file` (`path`, `side` `ours` or `theirs`; `force` over a file with edits beyond the conflict markers), and
  `<operation>-continue` and `<operation>-abort` for a stopped `merge`, `rebase`, `cherry-pick` or `revert`
- `graph?skip=&limit=&scope=`: commits over all refs in date order with parents, refs and stashes, the current branch with its
  ahead and behind counts, `lastFetch`, and `operation` while git has stopped on conflicts
- `compare?a=&b=&mode=2|3`: files, patch and commits between two refs; `b=WORKTREE` is the files on disk, with
  untracked ones and without the patch. A file that `a` does not have carries `new`, and `from` and `to` are the commits compared
- `file?rev=&path=` (`INDEX` for the staged text) and `log?path=` for a file or folder, which takes
  the name literally and follows a file's renames
- `blame?path=&rev=`: line runs per commit, skipping the commits in `.git-blame-ignore-revs`
- `branch?base=`, `branches` and `show?hash=` for the phone's "Committed since"
- `details?hash=`: a commit's whole message, author, date and files; `search?q=&skip=&limit=`: the commits that match

The server still has routes for the actions above that no client offers, such as `refs`, `stats`, `blob`,
`patch`, `checkout`, `rebase`, `rewrite` and the stash and worktree writes. Their rules are in `actions.ts`, `rewrite.ts`
and `stash.ts` with tests.

Every Source Control write goes through `guardedGit` in `history/guard.ts`: a git command matching a `Bash(git ...)` deny
pattern in the repo's `.claude/settings.json` or `.claude/settings.local.json`, or the user's `.claude/settings.json` (`*` and
a trailing `:*` match anything), fails with "Blocked by the deny rules: <pattern>" before git starts.

## Terminal

The desktop terminal (`desktop/app/src/workspace/terminal/`) is a panel opened and closed with ⌘J. Closed, it
leaves its bar under the editor while the chat has a terminal; with no file open the chat takes that room, bar included.
The keys go back to where they were, or else to the open file or the chat box. The panel shows the chat's `/api/terms`
terminals as tabs, with New and Close in the bar, each an `alacritty_terminal` grid over the `/ws?term=<id>` socket,
which reconnects after 1 to 10 s. It has 10,000 lines of scrollback, mouse selection (double-click a word, triple-click a
line), ⌘C, ⌘V as bracketed paste and ⌘K to clear, and the pty follows the panel's size. The phone has a Terminal page on
the same terminals.

⌘T opens another terminal, ⌘W closes the shown one and shows its neighbour, and ⇧⌘[ and ⇧⌘] go round the tabs. Closing
the last one closes the panel. When a terminal cannot be opened or closed, the panel says so with Retry, and the
server's reason is under Details. A session that ends on its own keeps its tab, marked "ended", and its output until
Enter or Close; a `!` command then goes to a running terminal or a new one. Text on a coloured background is drawn light
or dark, whichever can be read, and white or light grey text in the light theme is drawn dark.

A composer message starting with `!` runs as a command in the chat's terminal, opening one if the chat has none, and so does
the desktop's Run button on shell code blocks (`shared/fixtures/run-in-terminal.json`).

## Notifications

When a chat asks a question, needs a permission or finishes a turn, Mekk notifies you. On the Mac the server
shows a system notification with a sound if no window is viewing that chat, at most one per chat every 30 seconds;
clicking it opens that chat in the desktop app when `Mekk.app` is installed (the window is raised and the chat
shown, `app/menubar/Open.swift` and `desktop/app/src/shell/link.rs`), else a line says the app is not
installed.
The desktop app has no switch for this; macOS settings turn the notifications off.

On the phone, a chat that stops running notifies "<Provider> finished in <repo>" with the reply's first line as the body (the chat title as the sub text; the title alone when there is no reply line), and "<Provider> failed in <repo>" when it failed. A chat with an active run (tries, a build or a job) never gets the Finished notice: the run reports itself, "Build ended in <repo>" with the reason, or "Build needs you in <repo>" when it stops for you and its chat has not said so already (`runNotice`; a run you stopped is silent). Muted chats skip the Finished and ended notices. The rule is `chatNotice` in `app/ExtrasLogic.kt`, checked against `shared/fixtures/chat-notices.json`. Nothing of a build with a stop time notifies before then (`quiet` and `quietTurns` in the live list, [runs.md](runs.md#how-a-build-runs)).

Settings > Notifications on the phone has one switch per kind: Needs you, Finished and Failed. Builds and routines follow the same three; the channels they had in older versions are removed once, and a kind stays on when any of its old channels was on (`kindsOf`). Each is an Android channel, and the channel is the only state: off removes it, on brings it back with its sound, and a channel blocked in Android's settings shows as off, where turning it on opens Android's page for it (`Notifier.kt`). With every kind off the app drops its background stream. The same switches and quiet hours hold for pushes, Mordin's too (below). Quiet hours, on Settings itself (22 to 07 or 20 to 08), silence finished chats and runs that ended; what failed or needs you keeps its sound.

On the phone, a chat that asks one single-select question notifies with the question as the body and the options listed as "1. <label>" in the expanded text. With two options each is an action button next to Reply (label clipped to 20 characters); with more, only Reply shows, and a reply that is an option number or a label (any case) answers with that label, other text goes as free text. A tap on a question that is no longer open says "Already answered". Multi-question and multi-select asks keep the plain notice. Two open questions of one chat are two notifications, and they go when the chat has nothing open any more.

Each notification about a chat names it and its Mac, "Gift cards, on Studio", and keeps that Mac's address: a button or a tap goes there, also while the app shows another Mac. When that Mac is away, the notification says "Your answer has not arrived" and the answer is kept (`app/KeptAnswers.kt`). It goes out on the next connect, on Retry, or on an alarm after 1 minute whose wait doubles to 15 minutes, also after Android stopped the app. Take it back drops the answer and shows the question again. An answer the Mac no longer wants shows why, with its words. Stop on a running chat is never kept.

A running chat, or one waiting for an approval, with no new event for 10 minutes (build chats 8) sends one push per
quiet spell (ntfy and menu bar) whose body names the reason: "Waiting for your approval: <ask>", "Running <tool> for N
minutes" for a tool call that has not returned, or "No output for N minutes" (`stallReason` in
`integrations/notify.ts`). A quiet build step is also stopped and retried, and its push adds "the build step was
stopped and is retried"; a build waiting for approval is reported but not retried. The push is skipped while the chat
has a viewer, and goes to the menu bar only while a desktop client was active in the last 3 minutes; the stalled mark
in the chat list shows either way.

On the phone, an approval for Edit, Write or MultiEdit shows the file name and "+N -M" in the title and the first 8 changed lines (prefixed + or -) in the expanded text, so you can decide from the shade. A new or deleted file says so after its name, and so does an edit that replaces "every match" in the file. A request for several files is titled "Change 3 files +N -M", and its text starts with one line per file, marked New, Deleted, Moved to or every match, without the folders they all share. When the names do not fit in 8 lines, the last line says "and 4 more files".

Any other approval shows what is asked, with the chat's title as the sub text: "Run a command" with the command, "Open a web page" with the address, "Search the web" with the words, and "Use a tool" with the tool's name and its inputs, one per line. The agent's own description is left out. The text has 8 lines, and a line that wraps counts as more than one (`askPreview` in `app/NoticeActions.kt`). When it does not fit, or there is nothing to show, the last line says "Open to see all of it".

Allow shows only when the notification holds the whole request. An edit with more changed lines than fit has no Allow either, nor does text with hidden characters: tap to open the request in the app. Deny stays. The quiet "Running chats" notification has Stop while the chat runs, and says "Needs you" without buttons while it waits.

In the background the phone app gets these notifications only over its open event stream. When that stream has been down for 2 minutes with notifications on, it posts one quiet "Notifications paused: not connected to Mekk" notice, cancelled on the next connect or when the app opens (`app/hub/PausedNotice.kt`). An inexact alarm that may fire in Doze (`app/hub/PausedAlarm.kt`) stays armed while the app watches in the background: every 15 minutes while the stream is up, so a frozen app wakes to notice a dead socket, and 2 minutes after a drop, since a plain delay waits while the app is frozen. When Android has stopped the app, the alarm starts it again and posts the notice itself. A reboot clears the alarm and an update stops the app, so after either one, with notifications on and allowed, the app arms the 2 minute step again. With push registered at the Mac in use (Settings > When Mekk is closed, [layout.md](layout.md#settings)) there is no paused notice and no alarm.

With Mekk closed, a push from the server or Mordin becomes the same kind of notification (`app/push/PushReceive.kt`), made from the push alone, without a network read:

- A tap opens the chat on the Mac that sent it, the task, the meeting, the routine, Mordin or Sessions (`Hub.follow`). A chat that was closed is opened again from the saved chats. What is gone, or not on the phone after a sync, leaves you on its list.
- A chat's push has the buttons above. A request that did not fit in the push has none. Mordin's have Done, Snooze 1h, Open, Send reply, Skip, Make task or Retry; only Mordin's own address is called, and a button for another one is left out. When a call fails, the notification says why and keeps its buttons.
- The notification of a build's question shows the question and its example, from a push or the event stream (`app/BuildQuestion.kt`). Two or three answers are buttons, with the result on them when it fits; otherwise the open notification lists every answer with its result. A tap answers only while that question is open, else the notification says "Already answered". A question too long for a push has no buttons.
- What came over the event stream does not show again from the push, nor the other way round (`NoticeLog.kt`): a request by its id, the end of a turn or run when both times are within a minute. A late push shows the time it was sent.
- While the app is on screen, pushes about chats and runs stay silent and Mordin's show. Opening the app clears the chats' notifications and leaves Mordin's.
- Muted chats and a turn inside an active run follow the rules above. A build or job that stops for you sends its own push, "Build needs you in <repo>" with its question or the reason, 2 seconds after it stops (`notifyRunNeeds`). There is none when its chat already told you, or while the chat is open or the desktop app is in use.

Without that registration, the same notifications can go to a topic on your own [ntfy](https://ntfy.sh) server.
Set `ntfyServer` in `~/.mekk/observe.json` to its address and `ntfy` (or `AGENTVIEW_NTFY`) to the topic's full URL there,
then subscribe to it in the ntfy app. `ntfyToken` holds an access token when the server wants one. A topic on ntfy.sh or
any other server is ignored, and the server says so once at start. Tapping the push opens the chat. At 08:00 the server sends one "Overnight: N runs, M need you" push listing each try or job that ended or got a round since 20:00 the evening before (last round line or end note, cost, needs you) and opens the Sessions view; it sends nothing when no run qualifies. The Mordin uses the same topic for meeting and task reminders and the 08:00 morning brief; it sends no reminders from 17:00 to 08:00, and tasks that fell due overnight go out with the first morning check, as does the nudge for a transcript that landed overnight. Tasks of one profile that come due in the same check go out as one "N work tasks due" (or personal) push (first 5 titles, then "+N more") with no Done or Snooze; a single due task keeps Done and Snooze. A meeting gets a heads-up only when there is something to prep (open actions of yours from the previous one, its decisions or open questions, or a calendar link); one that started up to 5 minutes ago still gets it ("starts now"), so an 08:00 meeting is covered. A job run pushes only when it fails or when the job's prompt asks for a push; a successful report shows in the Context fold only. Open tasks roll to today each day (a rolled evening task is caught up on weekday mornings only), but only weekday rolls count toward sending a task back to review after 3.
Urgent Slack and Gmail asks that arrive while a calendar meeting runs (not all-day events, time blocks or
events with no other attendees) are held; an ask the scan marks urgent goes out during the meeting anyway. Within a minute
after it ends, up to 3 held asks go out one by one with their own Open, Send reply and Skip, more as one push "N urgent while
you were in <meeting>". Asks you accepted
or dismissed meanwhile are left out, and a queued push for an ask you already reviewed is dropped.

A chat that runs for 15 minutes without sending anything is reported once the same way and gets a slow yellow dot
in the chat list until its next message.
