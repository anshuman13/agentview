# Workspace and notifications

## Workspace

Repos come from the `roots` and `personalRoot` folders in `~/.agentview/settings.json` (default `~/workspace`). `AGENTVIEW_ROOTS` (colon-separated) overrides them.
Chats start only inside these folders or Paseo worktrees.

- Chats keep running in the background. Ones that need you are marked and listed first
- Failing CI on your pull request shows under Needs you, and once autofix is on a fix chat starts by itself, once per pushed
  commit; the item then says "Fixing in" with the chat and opens it. `autofix` in `~/.agentview/attention.json`
  limits that to the listed repo names, `false` or no key leaves it off. The commit to chat map is kept in
  `~/.agentview/autofix.json`, so a restart does not start a second fix chat for a commit
- A chat closes after 10 idle minutes with no one viewing it. Reopen it from Recent
- Chats and Paseo worktrees idle for 12 hours can be deleted (worktree branches are kept)
- A Paseo worktree whose branch has a merged PR and nothing uncommitted shows Merged and can be removed at once

## Source Control history

The GitLens-style history under Source Control on web (spec `.agentview/specs/gitlens-source-control.md`). The server side lives in `server/src/workspace/history/`; `/api/git/` tries `historyRoute` before `gitRoute`, in the chat's code folder.

- `/api/git/graph?skip=&limit=`: one page (200 by default, at most 1000) of commits over all branches, remotes, tags and HEAD in date order, each with parents, author, email, time, subject and refs (the checked-out branch as `head`, local branches, remote branches without `origin/HEAD`, tags). The page also carries the current branch (a short sha when detached), its upstream with ahead and behind counts, `lastFetch` (the mtime of `FETCH_HEAD`, absent when never fetched), `operation` (`cherry-pick`, `revert` or `merge` while git has stopped in one on conflicts: `CHERRY_PICK_HEAD`, `REVERT_HEAD` or `MERGE_HEAD` is present) and `more` when another page follows
- `/api/git/search?q=&skip=&limit=`: the same rows filtered by message (default), `author:`, `sha:` (prefix) or `file:` (a path part, any folder); message and author ignore case
- `/api/git/stats?hashes=a,b`: lines added and deleted and files changed per commit, at most 200 per call, a merge against its first parent
- `/api/git/details?hash=`: one commit's full message, parents, author, email and time, and its files against the first parent (a root commit against the empty tree), each with its status letter, lines added and deleted, and the old path of a rename in `from`
- `/api/git/file?rev=&path=`: a file as it was at a commit (`abc^` for its parent); `exists` is false when the file or the parent is missing, `binary` when it holds a NUL byte or is over 2 MB
- `/api/git/compare?a=&b=&mode=2|3`: files and patch from `a` to `b` (two-dot) or from their merge base to `b` (three-dot), plus the commits in `b` that `a` lacks
- `/api/git/refs`: the ref lists in one call: local branches (current, upstream with ahead and behind, `gone` when the upstream was deleted), remotes with their URL and branches, tags (newest first, the commit an annotated tag points at), stashes (up to 50, each with its files, untracked ones included), worktrees (path, branch, the current one marked) and contributors (`git shortlog -sne` over all refs)
- `/api/git/blame?path=`: blame of the file on disk as line runs per commit, each commit with author, email, time, subject and full message; changed lines carry the all-zero hash and no subject, an untracked file gives no runs
- `/api/git/log?path=&skip=&limit=`: the file's commits following renames, or with `lines=a,b` only those that touched lines a to b (`git log -L`), in the graph row shape; `log` without `path` stays the commits-since list
- POST `fetch` (one `remote`, or all), `pull` (`--ff-only`; git's error when it cannot fast-forward), `push` (never forced; a branch with no upstream is pushed to origin with `-u`), `checkout` (`ref`: a local branch, a remote branch as a new tracking branch or its existing local one, anything else detached; git's refusal over uncommitted changes is shown and nothing is stashed), `create-branch` and `create-tag` (`name`, `at`, optional `checkout` or annotated `message`), `cherry-pick` and `revert-commit` (`hash`, a merge against its first parent; a conflict leaves git's state and returns its error), `stash-push` (optional `message`, `untracked` adds `-u`, optional `paths` stash only those files), `stash-apply`, `stash-pop` and `stash-drop` (`ref` is `stash@{n}`), `cherry-pick-continue`, `revert-continue` and `merge-continue` (with git's prepared message; git refuses while conflicted files are unstaged), `cherry-pick-abort`, `revert-abort` and `merge-abort`

On web, a "Commit graph" section sits below Changes and Committed in Source Control (`web/src/workspace/graph/`). A "Working Changes" row with "+N" (changed files) leads while the tree is dirty. Each commit row shows its lane (a dot and lines per branch, coloured by `--graph-lane-1..8`, laid out by `lanes.ts` as pages arrive), its ref labels (the checked-out branch bold with its ahead and behind counts, local branches, `origin/...` remotes, tags), the author's initials on a hue picked from the email (nothing is fetched from outside), the subject, a short age ("4d", "3mo") and the 7-character sha. The section's More menu turns on a Changes column ("+12 -3" and a small bar) whose stats load in the background, 200 commits per call; the choice is kept in local storage. The graph loads 200 commits per page, the next one when the view comes within 40 rows of the end, and renders only the 22px rows near the view in its own scroll box. It reloads on Refresh, after a commit or other write, and when the branch or its ahead and behind counts change. In a narrow sidebar with Changes on, the bar and age hide first.

Clicking a commit opens its details right below the row (click again to close): the subject, the rest of the message, the author, date and sha with a copy button, then its files with status letter and +/-. The panel is sized in whole rows inside the windowed list and scrolls on its own past 14 rows. Clicking a file opens its diff for that commit in the editor, read-only and titled `<name> (<short sha>)`: the parent side is the first parent for a merge and empty for a root commit, and a renamed file reads its old path there. This is `ui.openRev` in the store, loaded by `graph/RevisionFile.ts`; opening a file any other way clears it. Clicking Working Changes lists the changed files instead, each opening its change against HEAD. With focus in the graph list, Up and Down (Home, End) move the picked row and close its details, scrolling it into view and loading the next page near the end (`graph/graphKeys.ts`, stepping in `panel.ts`); Enter opens or closes the details, Right opens them or steps into their files, where Up and Down move and Left goes back to the row; Enter on a file opens its revision diff. The menu key or Shift+F10 opens the commit menu and `/` focuses the commit search.

A commit row's ⋯ and right-click menu (`graph/CommitMenu.tsx`) has Copy SHA, Copy Message, Open on GitHub (only when `origin` is a GitHub URL, ssh or https; the graph page carries `origin`), Create Branch Here and Create Tag Here (each asks for a name), Cherry-pick Commit and Revert Commit (each asks first; a conflict shows git's error and leaves the conflicted files under Changes); while git is stopped on conflicts the header shows a "Cherry-pick in progress" (or Revert, Merge) Banner whose Continue finishes it once the resolved files are staged and whose menu has Abort, behind a Confirm and Compare with HEAD, which sets the Committed section's base to that commit, and Compare with..., which opens Compare with the commit on the right and a ref picker for the left side.

A search box at the top of the graph finds commits by message, or with `author:`, `sha:` or `file:` first; once typing stops for 250ms the matching commits replace the graph rows (same columns, no lanes, no Working Changes row), paged and windowed the same way, with "No commits match" when none do. Esc or clearing the box brings the graph back.

Under the Source Control title and Refresh, a sync bar (`graph/ScmHeader.tsx`) holds the branch switcher, the last fetch ("Fetched 5m ago", "Never fetched"), Fetch (all remotes), Pull with the commits behind and Push with those ahead. The switcher is a searchable list of local branches, then remote ones; picking a remote branch checks out a tracking branch. Pull only fast-forwards and Push never forces. A git error, such as a pull that cannot fast-forward or a checkout refused over uncommitted changes, shows in a red banner until closed or the next action; each action then refreshes the status and graph.

The file editor shows blame (`web/src/workspace/blame/`, one extension in `Editor.tsx`): at the end of the cursor line, "you, 2d · subject" (you when the author's email is the repo's `user.email`, which the blame route returns as `me`) or "Not committed yet" for a changed line. The person button in the editor toolbar, or "Git: Toggle Blame Gutter" in the palette, turns on a gutter left of the line numbers with the author's initials and age on the first line of each run and a bar tinted by age, newest strongest; the choice is kept in local storage. Resting on either opens a hover card with the author, date, full message and sha, and Open commit (Source Control with that commit's details open), Copy SHA and Line history. Edits move the blame with the text and mark the edited lines not committed; a save reloads it. "Git: Open Commit of This Line" in the palette opens the cursor line's commit.

Below the graph, "File history" (`graph/History.tsx`) lists the open file's commits, following renames (`/api/git/log?path=`). "Line history" from the blame hover card, or "Git: Line history" in the palette (the selected lines), lists only the commits that touched those lines and scrolls into view; its close button goes back to File history, as does opening another file. "Git: File history" shows the cursor file's history. The rows act like graph rows without lanes: a click opens the commit's details below it, a file there its revision diff, and the menu the same commit actions; a "Load more commits" row fetches the next 200.

Compare (`graph/Compare.tsx`) opens from a commit's "Compare with..." or "Compare References..." in the graph's More menu. Its bar has a ref button per side (HEAD, branches, remote branches, tags, or any typed commit or ref), a swap button and an `a..b` (two-dot) or `a...b` (three-dot, from the merge base) switch; below it, the commits in b that a lacks and the changed files with their patches, in the same view as Committed (whitespace option included). The close button removes it.

Below those, foldable ref lists (`graph/RefLists.tsx`, one `/api/git/refs` call that reloads with the graph): Branches (open by default; the current one bold with a check, its upstream and ahead and behind arrows; Checkout, Create Branch From... and Compare with... in each row's menu, Create Branch... at HEAD in the header), Remotes (each with its URL and a Fetch button, its branches below with Checkout as a tracking branch), Tags (Checkout detached, compare), Stashes (a click lists the stash's files; Apply, Pop and Drop, which asks first), Worktrees (path and branch; another worktree opens in a new chat in its folder) and Contributors (commit count; a click fills the graph search with `author:<email>`). Clicking a branch, remote branch, tag or worktree picks its commit in the graph, loading further pages until that commit is in one (up to 5000 commits), and scrolls to it. A new or cleared search starts the list at the top.

"Stash Changes..." in the Changes section's More menu, or in a changed file's row menu (the picked files when several are picked), opens a dialog (`graph/StashDialog.tsx`) with an optional message and "Include untracked files" (on by default for an untracked file). It runs POST `stash-push`; the graph and Stashes list reload after.

Every Source Control write goes through `guardedGit` in `history/guard.ts`: a git command matching a `Bash(git ...)` deny pattern in the repo's or the user's `.claude/settings.json` (`*` and a trailing `:*` match anything) fails with "Blocked by the deny rules: <pattern>" before git starts.

## Notifications

When a chat asks a question, needs a permission or finishes a turn, AgentView notifies you. On the Mac the server
shows a system notification with a sound if no window is viewing that chat, at most one per chat every 30 seconds;
clicking it opens that chat in the desktop app when `AgentView.app` is installed (the window is raised and the chat
shown, `app/menubar/Open.swift` and `RunEvent::Opened` in `app/src-tauri/src/lib.rs`), else in the browser (a GitHub
item opens the Sessions view).
The browser shows its own notification while the tab is hidden; clicking it opens the chat. The bell in the status
bar turns browser notifications on or off.

On the phone and in the browser, a chat that stops running notifies "<Provider> finished in <repo>" with the reply's first line as the body (the chat title as the phone's sub text, the first body line on web; the title alone when there is no reply line), and "<Provider> failed in <repo>" when it failed. A chat with an active run (tries or a job) never gets the Finished notice: the run reports when it ends. Muted chats skip Finished notices. The rule is `chatNotices` in `shared/chat/notices.ts` with `shared/fixtures/chat-notices.json`, mirrored in `chatNotice` in `app/ExtrasLogic.kt`.

On the phone, a chat that asks one single-select question notifies with the question as the body and the options listed as "1. <label>" in the expanded text. With two options each is an action button next to Reply (label clipped to 20 characters); with more, only Reply shows, and a reply that is an option number or a label (any case) answers with that label, other text goes as free text. A tap on a question that is no longer open says "Already answered". Multi-question and multi-select asks keep the plain notice.

A running chat, or one waiting for an approval, with no new event for 10 minutes (build chats 8) sends one push per
quiet spell (ntfy and menu bar) whose body names the reason: "Waiting for your approval: <ask>", "Running <tool> for N
minutes" for a tool call that has not returned, or "No output for N minutes" (`stallReason` in
`integrations/notify.ts`). A quiet build step is also stopped and retried, and its push adds "the build step was
stopped and is retried"; a build waiting for approval is reported but not retried. The push is skipped while the chat
has a viewer, and goes to the menu bar only while a desktop client was active in the last 3 minutes; the stalled mark
in the chat list shows either way.

On the phone, an approval for Edit, Write or MultiEdit shows the file name and "+N -M" in the title and the first 8 changed lines (prefixed + or -) in the expanded text, so you can decide from the shade.

In the background the phone app gets these notifications only over its open event stream. When that stream has been down for 2 minutes with notifications on, it posts one quiet "Notifications paused: not connected to AgentView" notice, cancelled on the next connect or when the app opens (`app/hub/PausedNotice.kt`). An inexact alarm that may fire in Doze (`app/hub/PausedAlarm.kt`) stays armed while the app watches in the background: every 15 minutes while the stream is up, so a frozen app wakes to notice a dead socket, and 2 minutes after a drop, since a plain delay waits while the app is frozen. When Android has stopped the app, the alarm starts it again and posts the notice itself. A reboot clears the alarm and an update stops the app, so after either one, with notifications on and allowed, the app arms the 2 minute step again.

For a phone in the background, the same notifications can go to an [ntfy](https://ntfy.sh) topic. Push is off
until you set `AGENTVIEW_NTFY`, or `ntfy` in `~/.agentview/observe.json`, to a topic name or a full URL on your own
server, then subscribe to it in the ntfy app. Anyone who knows a public ntfy.sh topic name can read it, so pushes there
carry only the title until `ntfyToken` in `observe.json` holds an access token, sent as a bearer header with the full
text. Without a token, a public topic name under 20 characters logs a warning at server start, since a short name is
guessable. Tapping the push opens the chat. At 08:00 the server sends one "Overnight: N runs, M need you" push listing each try or job that ended or got a round since 20:00 the evening before (last round line or end note, cost, needs you) and opens the Sessions view; it sends nothing when no run qualifies. The assistant hub uses the same topic for meeting and task reminders and the 08:00 morning brief; it sends no reminders from 17:00 to 08:00, and tasks that fell due overnight go out with the first morning check, as does the nudge for a transcript that landed overnight. Tasks of one profile that come due in the same check go out as one "N work tasks due" (or personal) push (first 5 titles, then "+N more") with no Done or Snooze; a single due task keeps Done and Snooze. A meeting gets a heads-up only when there is something to prep (open actions of yours from the previous one, its decisions or open questions, or a calendar link); one that started up to 5 minutes ago still gets it ("starts now"), so an 08:00 meeting is covered. A job run pushes only when it fails or when the job's prompt asks for a push; a successful report shows in the Context fold only. Open tasks roll to today each day (a rolled evening task is caught up on weekday mornings only), but only weekday rolls count toward sending a task back to review after 3.
Urgent Slack and Gmail asks that arrive while a calendar meeting runs (not all-day events, time blocks or
events with no other attendees) are held; an ask the scan marks urgent goes out during the meeting anyway. Within a minute
after it ends, up to 3 held asks go out one by one with their own Open, Send reply and Skip, more as one push "N urgent while
you were in <meeting>". Asks you accepted
or dismissed meanwhile are left out, and a queued push for an ask you already reviewed is dropped.

A chat that runs for 15 minutes without sending anything is reported once the same way and gets a slow yellow dot
in the chat list until its next message.
