# Chats

Claude chats are kept until the user deletes them: every SDK query AgentView starts passes `cleanupPeriodDays: 36500`
(`shared/node/transcripts.ts`) as flag settings, so Claude Code's own 30-day cleanup does not delete old, pinned or
binned transcripts. The frozen summaries query (`server/src/agent/claude/sessions/summaries.ts`) does not pass it yet.

## Timeline and steering

Claude reports progress through a `set_status` tool added to every chat: current step, finished parts, next steps
and notes. On web the chat header shows only the title (and the PR chip when the chat has a pull request); the line under it shows only when there is something to press: the Agents or Run button and a build's Open spec, Build all or Resume. The phone subtitle reads "Idle · 5m" when idle. Each finished task is one `set_status` call with `done`: one plain sentence saying what changed, such as "Merged Plan first and Spec flow into one Build row", never a process step like "Read the code"; `important` is only for risks, blockers and surprises, and the final reply is one or two short sentences. Subagents get the same rule when they start and report through `set_status` too; their calls carry the agent id and never change the chat's status line. The chat shows each turn as its prompt, its task lines and Claude's final reply: its last text, unless a step the timeline shows comes after it while the turn works on (`replyAt` in `workFold.ts` and `WorkFold.kt`, cases in `shared/fixtures/work-fold.json`). The task lines, styled after the Claude apps' step details (a muted "Tasks · 2 of 5" label while tasks remain else "N tasks", then the tasks in one framed list with a line between rows, two pulsing accent dots on the running one) appear with the turn's first top-level `set_status` call and list every task in full: the `done` sentences checked (a repeated one keeps its first place), then the latest call's `next` items not done yet as open circles; once the turn ends only the done tasks show. While the turn runs the first open item has the dots and shows the latest status text, or with none left that text gets its own row with the dots. Under the tasks the turn's tool steps show inline as a timeline, like Claude desktop: on web the steps and Claude's text between them in the order they ran, each on a 1px rail with a 7px dot: green done, grey for Claude's text, red failed, amber blocked (denied or blocked by Auto mode), orange with a still ring while running (no dot blinks), grey for a step that never finished. A step's line is the tool's name in grey ("Bash", "Edit", an MCP tool's own name), then what it did in brighter text (a Bash step's description, the file, an MCP call's summary), then "N lines" of output (or "+12 −3" for an edit) and a chevron; the command, input and output show only when the line is opened in place. On the phone a summary line (a twistie, the turn's `workTitle` such as "14 tools · 3 files · 2m 5s" with the failed count first in red, or the running step in present tense while the turn runs) folds the steps. Runs of 3 or more good reads and searches fold into one "Explored 2 files, 1 search" line that opens to its steps; ToolSearch lookups, `set_status` and TodoWrite get no line (`timelineRows` in `shared/chat/timeline.ts` and `TimelineLogic.kt`, cases in `shared/fixtures/timeline-rows.json`; `Timeline.tsx` and `Timeline.kt`). On web the timeline stays open once the turn ends; on the phone it is open while its turn runs and folds to its summary once the turn ends, unless this device opened or closed it, and Claude's text between tool calls stays out of it. The Tool calls icon (on web shown on hover above the timeline's right end, with the `workTitle` in its tooltip; on the phone at the end of the summary line) opens that turn's tool calls and Claude's text between them, in order, in a Tool calls tab in the editor area (web desktop; closing it returns to the open file) or a screen (phone), each tool call a 22px row with a leading twistie, its icon, verb and object and duration; pressing it again closes them, another turn's icon switches to that turn, and on web the open turn's icon shows pressed. The rail starts closed in every chat and state, and its close button hides it again; the "N agents ›" button in the status line, opening an agent or opening tool calls shows it again. Blocked and Review
cards, error system rows, spec and sketch cards stay visible, and pending requests stay above
the composer. On web a turn shows its timeline, prompt and reply; its tasks are only in the header dropdown, not repeated above the timeline. The web and the phone share the rule (`workFold.ts`, `WorkFold.kt`).
While a turn runs, a line under the transcript shows three pulsing orange dots, a verb picked per turn ("Stewing...", "Pondering...") and the turn's elapsed time and, once the model has streamed some, its output tokens ("··· Stewing... 6s · 280 tokens", like Claude desktop; on the phone two pulsing accent dots and the time; `turnMeter` in `agents.ts` and `AgentsLogic.kt`). The server keeps them in the session's `turn` field: it starts when the chat begins running, and the Claude driver adds each top-level message's `output_tokens` from the stream's `message_start` and `message_delta` (other providers show the time only). The Tool calls icon's tooltip names the turn's added and removed lines ("lines +12 −3", each left out at 0); Edited and Wrote step rows show them green and red (`editMarks` in `shared/workspace/edits.ts` and `Steps.kt`, `shared/fixtures/edit-marks.json`); an edit step's detail and an Edited file box show each change as a line diff (`editPairs`). A step's output has a Copy output icon button ("Output copied"). An opened Bash step is one rounded box, like Claude desktop: "$ command" with the command words bold and ↪ at the start of each wrapped line, then under a divider its output; output longer than 9 lines shows its first 3 lines, a "N more lines ⌄" row that shows the rest in place, a rule and an Open in editor link that opens the whole output in a new untitled editor tab, then its last 5 lines. A Bash step that pushes or opens a PR is named by what it did: "Pushed <branch>" ("the branch" when the command names none) and "Created PR #6", whose number links to the PR from the URL `gh pr create` printed ("Created a PR" until it has one); a failed one keeps its plain label (`shipStep` in `steps.ts` and `Steps.kt`, `shared/fixtures/ship-step.json`). While a tool runs, the phone's timeline summary line shows the work dots and names the step in present tense ("Running npm test…", "Reading a.ts…"; `runningStep` in `steps.ts` and `Steps.kt`). The server forwards the first line of each non-empty top-level thinking block (max 200 characters, a `thinking` chat event); the running turn's fold shows the latest one muted and italic, wrapped in full, and hides it once the turn ends. Redacted thinking blocks arrive empty and Codex chats send none, so the line often does not show.
A chat row in the Sessions view shows the chat's
cost so far. The status bar usage strip tooltip adds a Spend block with today's and the last 7 days' cost per model across the chats open on the Mac (today is the Mac's day). Spend from before a host restart is not counted, since history reloaded from the CLI transcript has no cost, and a chat past the event cap is approximate because trimming old events counts the first kept total again.

- Sending while Claude works stops whatever it is doing, including an open permission or question, and continues
  with your message
- A message is one request to the Mac and lands or fails visibly; it returns to the box after three failed tries
- On the web the chat's state sits at the right of the chat header ("Idle · 2m ago", "Waiting for you", the live status); the bar under the transcript shows only while a turn runs or a step list exists
- Shell commands Claude left running in the background (Bash with run_in_background) are listed above the composer
  on web and Android, each with its label, elapsed time and a Stop (`session.shells`, from the CLI's `local_bash`
  task events). A stopped one marks its step Stopped and adds "Background task stopped · label" to the transcript,
  without starting a turn. A finished one drops off the list. Each row has a chevron that opens the command and its last 40
  output lines in mono (read from the CLI's output file). Rows come from `shared/chat/backgroundShells.ts`, Android
  `chat/BackgroundShellsLogic.kt`, checked by `shared/fixtures/shell-rows.json`
- The composer shows "No update for Ns" when nothing has arrived from the server for 30 s (the phone shows it above
  the field). The link reopens by itself after 50 s of silence, and a message that cannot be delivered goes back into
  the box with a notice
- A subagent shows in the turn's timeline at the place its Agent call ran, one step in on its own rail: its dot, its description and a muted meta line ("Explore · 8 steps · 52k tokens · 1m 30s": type, tool steps, tokens once known, elapsed; `agentMeta`), live while it runs (the time ticks each second, the start comes from the live agent list when the call is not loaded). Opened in place it shows its latest progress while it runs and its report as Markdown once it ends; an Open in Agents icon opens it in the Agents rail (web) or sheet (phone). Agents started next to each other form one group: the first 3, a "+N more agents" row that shows the rest, and one combined line ("12k tokens · 45 tools · 2m 5s combined", sums over the group; `agentGroup` in `shared/chat/timeline.ts` and `TimelineLogic.kt`, cases in `shared/fixtures/agent-rows.json`). In the Tool calls tab a subagent shows as a collapsible box: a chevron, its description, a meta line (type, duration once it ended, step count), one Badge (Running, Done, Failed or Skipped) and a summary under the header, wrapped in full. While it runs the summary is the SDK's one-line progress, refreshed about every 30 s, until the first one the last step; once it ends it is the first line of the report. A running agent has a Stop button in the header. Boxes start collapsed; the body shows the steps and the report on the web, the last 3 steps and a Steps and report row that opens the Agents pane on the phone. Every transcript box (agents, Explored groups) collapses from its header, and whether it is open is kept per device for the 300 boxes saved last. Summaries are on for Claude chats only (not Codex or OpenRouter), and each costs a small cached fork of the agent every 30 s
- Questions, plan approvals and permissions show as buttons in the chat
- A permission card has "Allow and switch to Auto" (a menu next to Allow on the web, the card's ⋯ menu on the phone): it sets the chat's mode to Auto, then allows this request. Not on plan approvals, the session list's cards, or a chat already in Auto
- A plan approval card splits the plan into paragraphs; tapping one stages a comment on it. Keep planning with comments
- Once answered, the plan folds to one step line: Proposed plan "title" with a muted Approved or Not approved
  sends one message that quotes each commented paragraph (first 80 characters, as `> ...`) followed by its comment, and
  without comments just declines the plan
- The latest to-do list Claude wrote (TodoWrite) shows as a card above the composer: "3 of 7" and the item in progress,
  tap for every item with its status. It hides when there is no list, or when all items are done and the turn has ended.
  A chat row in Sessions adds "3/7" to its meta line while the list has items left
- A hook that blocks a tool or fails shows in the chat in the error colour, for example "Hook blocked Bash: reason" or
  "PostToolUse hook failed: reason". Hooks that run fine show nothing
- `/tries 3 <prompt>` (2 to 4) starts the prompt in that many new chats, each in its own worktree on a `tries/` branch
  off the default branch, so the best attempt can be kept. Paseo makes the worktrees; without Paseo they are plain git
  worktrees in a hidden `.tries` folder next to the repo. These show under Workspace and a clean one can be removed at once
  Each try's prompt ends with the ROUND instruction, and the parent chat gets a `tries` run: every try's report is a round
  ("Try 2: ..."). The Open board button in the parent's run head (Agents rail on the web, Agents sheet on the phone) shows the tries board: a
  column per try (stacked on the phone) with its branch, state, last report, diff size and cost, Open (reopens an idle-closed
  chat) and Keep try N, which asks "Close the other N chats? They stay in Sessions and their worktrees stay on disk." The web board also has a
  Send to all field that messages every try still in the run, reopening closed ones. When every try has reported, the
  parent chat gets one turn ("All N tries reported") that compares them and recommends one with a ROUND line, and the run
  ends ("all tries reported"); it also ends when the parent chat closes or on Keep
- `@chat:` in the web and phone composers lists the other chats by title; picking one inserts `@chat:<session id>`, and the server
  adds that chat's transcript path to the prompt so Claude can read it (the chat shows the prompt as typed)
- "Fork chat" (the palette's Chat: Fork Chat) starts a new chat in the same folder and model
  whose first prompt asks Claude to read the old chat (through `@chat:`) and summarise it in at most 15 lines, so the work
  continues from a short brief instead of the full context
- On web a turn's final reply shows the time it was sent ("10:18 AM") at the right of its copy and fork icons.
- Fork from here (the fork icon under a turn's reply, web and phone, Claude chats only) opens a new chat titled
  "<title> (fork)" that is an exact copy of the conversation up to and with that reply (the SDK's forkSession; a streamed
  reply is found by its text). It ends with a muted "Forked from <title>" line that opens the parent; the parent is left
  as it is. The line is live only and is gone once the fork is reopened
- `/subtask <task>` (Claude chats only; Codex does not list it) copies the whole chat the same way into a new chat titled
  from the task, sends the task there as its first prompt and keeps the user on the parent, which gets a muted
  "Started the subtask in a new chat" line that opens the copy. The server handles it however it is sent (prompt, queue
  or steer), so web and phone need nothing of their own
- In the phone review pager, tapping a changed line opens the comment sheet, which also has Revert this change: the file
  is saved with that one block of changed lines put back to the last commit
- Turns are separated by space only, with a divider only where the day changes
- The chat settings label (the web chip's mode text and the Android Chat settings row) reads model, effort and
  permission mode, such as "Opus 5.5 · Medium · Auto": effort shows only when the model supports it, and the mode is
  always named, Default and Supervised included. Web and Android build it with the same rule (`settingsLabel` in
  `shared/workspace/providers.ts`, mirrored in `ComposerLogic.kt`)
- In the desktop app the composer has a permission mode button on the left and a model button on the right ("Opus 5.6
  Medium"), whose menu lists the newest models with what each is for, then Effort and More models. The mic button turns
  speech into text in the field with Apple's Speech framework (on the Mac itself when the language allows it) until it
  is clicked again, the message is sent or the text is edited by hand; macOS asks for Speech Recognition and the
  microphone the first time (`voice.rs` in `desktop/app/src/chat`)
- The desktop app's permission card shows the whole command, the plan, or each input of any other tool (`asked` in
  `desktop/app/src/chat/pending.rs`). Text sent while a card waits stops the turn, as ⌘Enter does
- On the phone, the composer's settings chip opens Chat settings with the models listed directly (one tap picks), then
  the permission modes (Supervised follows Auto), Account and Effort. The model you pick
  becomes the default for new chats, including the New chat shortcut. The web chip opens the same settings as a pick
  (Permission mode, Model, Effort, Claude account, Find in chat, Side chat, Continue in terminal, Memory).
  The phone's chat menu
  has a Tools… sheet with Memory and Continue in terminal
- In the web and phone transcripts, 3 or more finished Read, Grep and Glob steps in a row fold into one row such as
  "Explored 4 files, 2 searches"; the header opens the steps, and the group keeps its choice like any transcript box
- The New chat sheet (the phone's new chat buttons; on web the Sessions bar's New session in a repo and a repo's +) has Start as: Auto (the default for new chats), Plan first or Build (`/build ` and the request in the composer, nothing sent), for every provider (Plan first starts a Codex chat in Read only), then Provider when more than one is enabled, Repo when none is given, and Model. Model checks the last model used when it is listed, else the first listed model, which the chat gets when none is sent (`checkedModel` in `shared/workspace/providers.ts` with `shared/fixtures/checked-model.json`, mirrored in `chat/NewChatLogic.kt`); Start sends a model only when one was used or picked. The mode is set right after the chat opens (`START_MODES` and `startTexts` in `shared/workspace/providers.ts` with `shared/fixtures/start-texts.json`, mirrored in `chat/NewChatLogic.kt`). After Repo, Continue lists up to 3 closed chats of that repo, newest first (`recentInRepo`, `shared/fixtures/recent-in-repo.json`; hidden in phone read-only mode); a tap opens the chat. ⌘O and the repo picker still start a chat in any folder or a new project
- Review each turn (the Supervised choice in the permission mode list of web and phone Chat settings, which sets Auto and turns review on; picking another mode turns it off; the Chat: Toggle Review Changes palette command and Shift+Tab leave it alone, so a chat can show "Plan · Review") lets Claude edit freely, and after a turn that changed files adds a
  Review N changes card with each changed file's hunks against the file as it was before the turn. Each hunk has Keep and
  Undo, each file Keep file and Undo file, the card Keep all; once everything is decided it shows "Kept 3, undid 1".
  The server reads a file's text in a PreToolUse hook before the first Edit, Write, MultiEdit or NotebookEdit of the turn,
  and Undo puts the hunk back in the file's current text, so a card still works after you send a new prompt. A hunk edited
  since says "This change was edited since; open the file to undo it". Undo file on a new file deletes it; binary and
  files over 1 MB can only be kept. The setting and the open before-texts live in the host's memory, so a host restart
  ends both
- Phone Settings has Notification types under Notifications: it opens Android's page for the app, where Approvals, Finished
  chats and Failed chats are separate channels to turn off or give their own sound. Below it, Quiet hours (Off, 22:00-07:00
  or 20:00-08:00, from a menu, default Off) posts Finished notices (a chat finished) silently inside
  the window, still in the shade; Approvals and Failed chats keep their sound. The window wraps midnight and its end minute
  is outside it (`quietWindow` and `silentNotice` in `app/ExtrasLogic.kt`)
- "Memory" in the Tools sheet of the phone chat menu lists the repo's CLAUDE.md, each account's CLAUDE.md and its memory files for the folder
  (a Codex chat lists the repo's AGENTS.md, or CLAUDE.md when there is none, and ~/.codex/AGENTS.md)
  (name, description, where it comes from); a tap shows the file (like Windsurf's memories panel), from /api/memory.
  The web has the same list under Memory in the chat settings menu. Only the repo instruction file (the first in the chat's `instructionFiles`) can be changed: its file view
  has Edit (the web opens it in the editor tab, where it is editable; the phone shows a field with Save), and the list ends with
  an Add a rule field whose Enter appends `- <text>` to it (created if missing) and shows Rule added with Undo; a failed write
  says "Could not save the rule. Your text is still here." A Claude memory file (a .md file in an account's `projects/<folder>/memory`
  under 20,000 characters, never a CLAUDE.md; `editable` in /api/memory) has Edit in its file view on both clients, a field with Save
  (off while blank) and Cancel; Save posts `{ path, text }` to /api/memory/save, which resolves the path with realpath, writes only a file
  that is editable in the chat's list, keeps the front matter and returns the previous body, and answers 400 for anything else. The
  save shows "Memory updated" with Undo, which writes the previous body back; the phone hides Edit in read-only mode. Account
  instruction files stay read-only. Every file row's meta ends with its age from `at` ("3d ago"; left out when `at` is 0). A
  memory file row (never MEMORY.md) has one state Badge from `memoryMark` (web
  `chat/cards/memoryLogic.ts`, phone `chat/MemoryLogic.kt`, `shared/fixtures/memory-marks.json`): Conflicts (waiting) when its
  description or body is like a Memory claim the user rejected in the chat's profile, else In wiki when a current Memory claim
  restates it, else Stale when its modified time (`at` in /api/memory) is over 90 days old; the file view says it in full under
  the source line ("Similar to a claim you rejected: ...", "Also in the wiki: ...", "Not changed since <date>"). Beside Edit, an
  editable memory file other than MEMORY.md has Forget (hidden in phone read-only mode, no confirm): it posts `{ path }` to
  /api/memory/remove, which deletes the file and the MEMORY.md lines that link to it and returns `{ raw, lines }`, and goes back
  to the list with "Memory forgotten" and Undo, which posts them to /api/memory/restore (only into a memory folder of the chat,
  never over a file); a failed remove says "Could not forget the memory". A file
  view shows its source line and a plain Back button on both clients; Back, web Esc and touch Back and phone system Back return to
  the list (the scrim and drag still close the sheet), asking "Discard the edit?" over an open edit. When /api/memory fails the
  list says "Could not load memory" with the reason and Retry. After the files, a "From the wiki" section (count,
  then the muted line "New chats get these") lists the Memory claims chats of the folder's profile start with (`givenPreferences`),
  each with its age; a tap opens the claim on the Memory wiki page and closes the sheet. Each row's More menu has Open in wiki (the
  same as a tap) and Retire (danger, hidden in phone read-only mode), which retires the claim with "Claim retired" and Undo; the
  next given claim takes its place. With none given the section shows "Nothing from the wiki yet". When the 15 or 1500 character
  limit leaves claims out (`leftOutPreferences`, `shared/fixtures/preferences-left.json`), the section ends with the muted line
  "N more not given: new chats get the 15 newest, up to 1500 characters" and Open Memory, which opens the Memory wiki page and
  closes the sheet.
- A turn that wrote Claude memory files (successful Write, Edit or MultiEdit on `projects/<folder>/memory/*.md`, MEMORY.md only
  when alone: `rememberedOf`, `shared/fixtures/remembered.json`; `shared/fixtures/remembered-history.json` holds what the
  server's `historyFrom` returns for such a Write) adds "remembered N memories" to the tooltip of its Tool calls icon
  (web), after "used N claims" and "proposed N claims"; the turn label holds only the task count and that link. The turn's
  row menu (right click on web, long press on the task head on the phone) lists Used N claims, Proposed N claims and
  Remembered N memories, each left out at 0 (`claimItems` in `TaskLines.tsx` and `WorkFold.kt`). Used lists the claims
  under the head with where each sits and what became of it (`usedClaimState`, `shared/fixtures/used-claim-state.json`), a
  tap opening the claim or what replaced it; Proposed lists each proposal with its hub state (`proposalState`,
  `shared/fixtures/proposal-state.json`) and, on web, a Review button while one waits; Remembered opens the Memory sheet at
  the file when there is one; a read-only chat (folder missing, no composer) leaves it out on web. Picking a shown list again hides it
- On the phone, a prompt starting with ! runs as a shell command in the chat's last terminal (or a new one) and opens the
  Terminal page, as on the web
- Typing 3 or more characters in the phone Sessions search also searches every chat's prompts and replies (from
  /api/sessions/search, newest first, at most 3 per chat); a Messages section lists the matching text with the chat,
  You or Claude and the age, and a tap opens that chat, like Slack's message search. The web sidebar Sessions search
  shows the same Messages list under the repos
- Hovering a sent prompt in the web transcript shows a muted sent time (Just now, 5m, 2h, then the date such as 27 Nov,
  with the year when it is not this year; sentAt, shared sent-at cases), then Use again, which puts that prompt in the
  composer to edit and send again (like editing a Slack message). On the phone a long press on a prompt opens a menu
  headed "Sent 5m" with Use again (not in read-only mode). Queued and stopping prompts have none of these. On web a queued prompt is a dashed bubble with Delete, Edit (back to the composer) and Send now icons; one the agent already holds for its next step has only Send now.
- On the phone, Use again on a sent prompt focuses the composer with the cursor at the end and the keyboard up, as every insert does on web.
- A code block with a language names it in
  muted text at its top left, and Copy shows the "Code copied" snack (web and Android), also in a Markdown file in the
  web file view.
- Scrolled up in a web chat that is running or has new rows, a Jump to latest button shows, with the count of finished
  replies that arrived since you scrolled up (a badge, 9+ at most; the tooltip reads "Jump to latest · 2 new replies"), like
  Slack's new messages pill. It is one control: a pill on a desktop, a round button with the badge on the phone
- The web transcript draws Slack-style day dividers (Today, Yesterday, "Tuesday 3 November") above each prompt that starts a
  new day, like the phone; a chat that stays within today has none
- Prompt hooks come from `~/.agentview/hooks.json`, keyed by repo folder name like `autofix` in attention.json:
  `{"myrepo": [{"name": "tests", "on": "stop", "prompt": "Run the tests"}, {"name": "lint", "on": "save", "glob": "src/**/*.ts", "prompt": "Lint it"}]}`.
  `save` queues the prompt with the path when a matching file changes between turns (once per 30 s per hook), `stop`
  queues it when a turn that changed files ends. The prompt shows in the transcript as "Hook: <name>". A hook turn never
  triggers stop hooks, nothing fires while a permission or question waits, and without the file or an entry for the repo
  no hook exists (an invalid entry is skipped with a log line)
- An unsent draft shows as "Draft:" and its first line in the web Sessions row's tooltip, except for the chat you are viewing; the row itself shows only its age. A draft is stored under the chat's Claude session id (the live id until it has one, `draftKey`), so it survives a server restart and an idle close; a draft stored under a live id is moved on first read
- Opening a chat with replies or steps since you last saw it shows a red New line above the first of them, like Slack's
  unread divider: on the web from the seen time before this page opened the chat, on the phone from when the phone last showed it.
  When a finished reply sits at or after the line (`openAtNew`) and no find or turn link is pending, the chat opens once with the
  line at the top of the transcript and Following off, held there while rows render until you scroll; with no such reply, or new
  content that fits on screen, it opens at the end. Sending a prompt still jumps to the end
- Each finished turn's last reply, when nothing follows it in
  the turn (`turnAnswers`), has its own Copy action under the reply on both clients (an icon button)
- "Find in chat" (the web chat settings menu or Cmd/Ctrl+F; the phone chat menu) opens a bar that searches every loaded prompt and
  top-level reply, also the replies inside a turn's work fold (which the bar scrolls to), for all query words with the sidebar message
  search's rule (`findInChat`, two characters or more), with "n of N", Previous and Next, and scrolls to the hit,
  widening the web row window when the hit is outside it; "· loaded only" shows while earlier events are not loaded, and while a query has
  no hit a Load earlier button replaces Previous and Next. A row under Messages in the sidebar search opens its chat with this bar open on
  the sidebar query, at the hit nearest the message's time (`findStart`); when that time is before the loaded events, the web bar loads
  earlier pages until it is loaded (`hitBeforeLoaded`). On web Cmd/Ctrl+F goes by where focus is (`findScope`; with focus on the page
  body, the pane last clicked, `findFocus`): in the terminal or a
  file editor the browser keeps the key; in Codex, or with Codex shown and no chat, it opens the task search on Tasks, focuses the wiki
  search on the wiki start page and otherwise opens the Codex Search page on the selected text; anywhere else it opens Find in the shown
  chat, on the sidebar search text when pressed from there
- The phone's + sheet has "Choose file" for any document type (kept under its display name, refused over 50 MB, the server's limit); an
  upload is marked `[Image: path]` or `[File: path]` by its type (`attachMark`, used by the web and the phone composer)
- On the phone, images inserted from the keyboard (Gboard stickers, GIFs, clipboard images) upload into the composer's image chips (`KeyboardImages` in `Attach.kt`); Paste from the text field's menu does not take images yet
- "Side chat" in the web chat settings menu, or ⌘; (Ctrl+; off Mac), forks the chat into the side column and keeps the original in the
  main column, so a side question does not land in the running chat (like Claude desktop's side chat).
  The fork starts untitled and takes its name from the first question asked in it
- "Continue in terminal" in the web chat settings menu copies `cd <repo> && claude --resume <id>`, with `CLAUDE_CONFIG_DIR` for
  a Work account, to pick the chat up in the Claude CLI (the server builds the line, `session.resumeCommand`). Stop the chat first so two processes do not write to it. The phone Tools sheet has the same Continue in terminal, copying to the clipboard
- A prompt that changed files has a Rewind files button under the turn's last reply, beside Copy, on web and phone, while the
  agent is idle. It puts the files back to how they were before that prompt (later turns' edits go too); the conversation itself
  stays. Its confirm ("Rewind to this message?") names the chat's provider and the prompt's first line and lists the files it
  will change with a +/- total, from a dry run (`/api/rewind/preview`; the SDK gives totals only, not per-file counts). After a
  rewind the prompt goes back in the composer and the transcript gets a muted "Rewound files to here · N files" line.
  Like Claude.app, the confirm has a Restore choice (a segmented control on web, check rows on the phone): Code only (the
  default, the file rewind above), Conversation only (forks a new chat from the reply before the prompt, with the prompt in
  its composer; files stay) and Code and conversation (both). The conversation options show only when the provider can fork
  and a reply comes before the prompt (`restorePlan` and `replyBefore` in steps.ts and Steps.kt, cases in
  `shared/fixtures/rewind-restore.json` and `reply-before.json`)

## Review findings

"Ask Claude to review" on a pull request and the inbox's review prompt run `/code-review <number>`. The findings
it reports show up in the pull request's pane, most severe first: a row opens the file on that line, Fix sends
the finding to the chat, Fix all (two or more findings) sends them all in one prompt, Dismiss hides it for good (kept per repo in `~/.agentview/findings.json`). "Review changes
with Claude" in the Changes view and "Review changes" in the chat menu (web and phone; off while Claude runs or when no file changed)
run `/code-review` on the working tree; those findings show at the bottom of the Changes view. The Findings header
reads the count, "Reviewed <since>" and Fix all (web and phone). On the phone a working-tree finding opens the file as text,
scrolled to its line (the last line when it is past the end) and tinted for 1.6 s; read-only mode hides Fix, Fix all and Dismiss.

In the web Changes view ⌘-click (Ctrl-click) toggles a file into a selection and Shift-click picks a range within
one section. Discard, Stage and Unstage on a selected row then act on every selected file in that section; Esc
and any git action clear the selection. The phone has no multi-select.

`/spec-review` reports under the target `spec:<slug>`. A repeat review replaces the list and keeps dismissed findings hidden.

A failed check in the web pull request pane has a Fix with Claude button. It starts a new chat in the local checkout or
worktree of the PR's branch (the repo root when none has it, which the prompt says) with the check name, the last 80
lines of its `gh run view --log-failed` log and the instruction to fix it, run the checks and not push.

A pull request Claude opened with `gh pr create` stays linked to its chat: the pull request row shows "Open chat"
while that chat is open. The row matches a chat by PR number and repository: the server gives each listed PR and each
chat with a PR the `repoKey` of its folder (`repo`, `prRepo`), which a linked worktree shares with its repo (`prChat`
in `web/src/ops/githubLogic.ts`), so two repos with the same PR number never open each other's chat. The chat header shows that PR beside the folder name: "#6" with its check icon (pending,
passed, failed), a link that opens the PR on GitHub (`ChatPr` in `web/src/ops/pulls.tsx`); its review state ("#6 · Draft") is in the title tooltip. The phone shows the chat's
PR, else its branch's open PR, as a row under the header with the title, number and checks, which opens the PR pane.

Merge when checks pass is a per-PR switch in the pull request pane (web Row, phone More menu), off until you turn it on
and confirm. The server (`integrations/automerge.ts`, entries in `~/.agentview/automerge.json`) checks each armed PR every
60 s and runs `gh pr merge --match-head-commit <head>` once nothing is draft, conflicting or waiting for review, no check
failed or is pending and at least one check passed. A new commit or a re-run is picked up by the next poll. The row shows
why it waits, a merge posts "Merged in <repo>", and a failed merge posts "Auto-merge failed" and stops until you turn it on again.

## Context

The meter shows the tokens in context and turns red past 200k, or past 80% of the model's context window when the agent
reports one (Codex does). AgentView then compacts the conversation when the turn ends.
A failed compact is retried once the context has grown by another 20k tokens.
Tapping the meter (web) or the Context row in the + sheet (Android) opens the context panel: "N% used" with tokens against the window, a bar, and on Claude chats the CLI's rows (messages, system tools, MCP tools, system prompt, skills, memory files, agents, autocompact buffer, free space) with tokens and share, read on open through `context_usage` (`getContextUsage`; capability `contextUsage`, Codex shows the total only). Compact now sits at its foot. Rows and labels: `contextPanel` on both sides.

## Plan and spec

Two ways to have a change built, lightest first:

- **Plan first** (permission mode Plan, or Start as Plan first on the phone): Claude writes a plan and waits in plan mode; approving it lets Claude build in the same chat. For a change small enough to read as one plan.
- **Start with a spec** (palette "Chat: Start with a spec"): Claude writes `.agentview/specs/<slug>.md` with Requirements, Design and `- [ ]` Tasks, then stops. Open the file to see its Tasks header and Start one task at a time. For work you steer task by task.

## Sub-chats

A chat that sends `/clear` (by hand or in a build run) gets a new Claude session, a sub-chat of the chat's root (the
first session of the chain). The host records the link when the session id changes after a `/clear` left the queue, in
`~/.agentview/subchats.json` as `{ child: { parent, via, at } }` with `via` `build` or `clear`
(`server/src/session/build/subChats.ts`); a fork, a resume or a new chat records nothing. Chats split before this existed are
linked by a scan on start and when the listing changes (`subChatScan.ts`, matching in `linkOlder` in `shared/chat/subChats.ts`):
a session whose transcript starts with `/clear` links to the session in the same cwd, branch and account whose last entry
is the latest one at most 2 minutes before it; a build run in `runs.json` settles a tie, and anything still ambiguous
stays unlinked. The first session of a build chat started from another chat (a key of `spawned.json`) is never linked this way. `/api/sessions` (up to 1000) returns `parentId`, `via` and `startedAt`, and search hits carry `parentId`.

Every list shows one row per chat: Sessions (Pinned, Needs you, repo groups, Recent), Open chats, the sidebar count,
⇧⌘] / ⌥⇧↓ and the phone Sessions list group by root with `groupSessions` (`shared/chat/subChats.ts`, mirrored in
`sessions/SubChats.kt`, both tested on `shared/fixtures/sub-chats.json`). The row has the root's title, the group's last
activity and the count label after the repo and branch ("62 tasks" when every sub-chat came from a build run, else
"12 sub-chats", "1 sub-chat"); its dot and bold come from the latest sub-chat. Pin, Mute, Mark as unread, Rename, Copy
link and Archive act on the root, Archive and Restore move the whole group, and auto-archive goes by the group's last
activity. A sub-chat whose root is missing or in the bin shows on its own.

A build chat whose root has `spawnedBy` folds into the row of the chat that started it (one level only): the row keeps
the parent's title and opens the parent's latest sub-chat, the count label adds "1 build" or "2 builds" ("12 sub-chats
· 1 build"), and the row's last activity, unread dot, running state and Needs you include the builds (`buildMembers`),
so a build that waits for you lifts its parent's row into Needs you. Archive and Restore move the builds too, and
archiving a build chat (from its own row or header) also archives the chat that started it and its other builds. A build
whose parent is not listed shows on its own. A build chat that just started carries `spawnedBy` in the live list, and
it folds by that link at once, before it has a saved session (`buildOfLive`); while its session is not in the saved list the list is read again every 3 s (`unlistedBuild`). The row folds those builds, finished ones too, into one trailing state icon and a twistie; open, each shows as
an indented child row (a state icon, the title and, while it runs, "3 of 18"; the last round line is its tooltip), read
from `/api/chat/spawned` when the row loads, when the builds' state changes and every 30 s (`useChatBuilds` in
`runs/BuildRows.tsx`, `rememberChatBuilds` in `BuildRows.kt`, `shared/fixtures/session-row.json`); a tap opens the build chat. The row's More menu has
Delete build, which moves that build and its sub-chats to the bin and leaves the chat that started it (`DELETE /api/sessions?id=&archive&only`), refused with 409 while that build's run is running);
a build in the bin is left out of `/api/chat/spawned`.

Opening the row resumes the latest sub-chat; `?session=` and `/api/events?session=` take any id of the group, and the
header shows the root's title. Above the live transcript the earlier sub-chats show oldest first as collapsed rows
(`SubChatRows.tsx`, `SubChatRows.kt`, text from `subChatsLogic.ts` / `SubChatsLogic.kt`): the title ("Task 3 of 12:
<task line>" for a build task, else the first prompt without @mentions), the round's result line and the short hash and
subject of its commit (`GET /api/chat/subchats`). More than 5 fold to the last 5 with "Show N earlier". A tap expands
a row to that sub-chat's transcript, read-only and paged from `GET /api/chat/subchat-events`; only the current sub-chat
is live. A message search hit in a sub-chat shows as the root's row (one row per chat), and opening it opens the chat
with that sub-chat expanded and scrolled to the hit (web and phone).

## Agents

Agents in the More menu of the task box header opens a pane that lists the subagents of the chat with their status, elapsed time and tokens.
The plain list has no section header of its own (the rail head or the tab already says Agents; workflow and Running groups keep theirs), and a row's name and meta get a tooltip only when they are cut. Click one for its report, prompt and steps. On the phone it is the Agents sheet of the chat.
In the Agents rail and sheet (web and Android) an open agent replaces the list, and a back arrow at the left of the head returns to it; Escape on the web and system Back on Android do the same before they close the sheet.
Agents started by a Workflow call are listed under a section named after the workflow, and update live while it runs, while the chat is open, also during a turn.
A running agent's elapsed time counts from its Agent call: when that call has scrolled out of the loaded events, the start, name and type come from the server's live agent list instead of the first loaded step, which made a long agent read 18s, then 30s (`withLive` in `shared/chat/timeline.ts` and `TimelineLogic.kt`, cases in `shared/fixtures/agent-rows.json`). An agent the chat reports as running but whose start is not in the loaded events shows as a Running row on both clients, so the web pane says "No agents yet" only when none runs, and the phone's agent chip shows while one runs.
A chat rebuilt from its Claude session file after a host restart puts each subagent's steps right after its Agent call (a nested one inside its parent's steps; one whose call is missing at the end), so its agents keep their names like a live chat's.
