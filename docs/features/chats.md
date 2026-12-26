# Chats

Codex threads stay in Codex's own store and OpenRouter chats in Mekk's journal ([models.md](models.md)). Claude
chats are kept until they are [deleted](delete.md), by the user or a week after they were archived: every SDK query Mekk starts passes `cleanupPeriodDays: 36500`
(`shared/node/transcripts.ts`) as flag settings, so Claude Code's own 30-day cleanup does not delete old, pinned or
binned transcripts. The frozen summaries query (`server/src/agent/claude/sessions/summaries.ts`) does not pass it yet.

The server drives every chat the same way for both clients. The phone app has every action below; the desktop app has
the ones under [Desktop](#desktop).

## Status and progress

The agent reports progress through a `set_status` tool, in every Claude and Codex chat and on OpenRouter models with
tools: current step, finished parts and next steps. Each finished task is one call with `done`: one plain sentence saying what changed, never a process step like
"Read the code". Subagents get the same rule; their calls carry the agent id and never change the chat's status line.

The final reply follows one rule for Claude, Codex and OpenRouter (`REPLY_RULES` in `server/src/agent/tools/status.ts`):
the outcome or answer first, in one sentence that makes sense without the question, then only what helps, under 80 words
also for a question about the code, and longer when the user asks for detail. Subagents and lean build tasks keep their own shorter report rules.

`WRITING_RULES` in the same file covers every text a model writes: replies, documentation, specs, commit messages and
drafts. It asks for concise text, lists five AI writing patterns to avoid with an example of the first three, and forbids
invented facts. Chats, lean build tasks and Claude's subagents get it. A project's own style guide comes first.

While a chat works, its last line says what it does now and for how long, in the same words in both apps: the agent's own
status of this turn, else the step that runs, else "Working". It shows no tokens and is gone when the turn ends, unless a
command left running in the background is waited for: then it names the newest one, and the chat still counts as Working
in every list and sends no Finished. A command that runs until it is stopped, such as a dev server or a watcher, is not
waited for (`stays` in `shared/chat/commands.ts`, `commands` in the live list). The rules of the line
are in `desktop/app/src/chat/running/now.rs` and Android `chat/running/Now.kt`, checked by
`shared/fixtures/now-line.json`. The session's `turn` field has the turn's start.

The first line of each non-empty top-level thinking block (at most 200 characters) is sent as a `thinking` event.
Redacted blocks arrive empty and Codex chats send none.

## The open page

`look_at_page` (`server/src/agent/tools/lookAtPage.ts`, `server/src/host/app/openPage.ts`) lets a chat read the page you
have open beside it. The agent calls it only when your message points at something it does not know; nothing about the
page is sent with a message. The server asks the app that shows this chat, the one used last when there are several, and
waits 5 seconds. The answer is the name of the page and at most 20,000 characters of text. A picture is saved in
`~/.mekk/pastes`, so it goes when the chat is [deleted](delete.md). When no app answers, the tool says so in one sentence and the chat
asks you. A chat that runs by itself can't use it, and what was read is not logged.

On the Mac each page writes its own text (`page_text` beside `bridge_state`, put together with `page_text.rs`): what is
open, the ids of cards, tasks, meetings and stocks, and the selected text. The editor gives the open file and the
selection, not the whole file. What a password or key field holds is left out, and so are amounts you have hidden in
Finance. A picture (`page_picture.rs`) has the middle pane alone, without the sidebar and the chat, and is made smaller
until it fits in 2 MB. A key field and the command of an MCP server are covered in it: a new password or key field needs
`page_picture::cover`. A web page inside the pane, such as a sketch, is missing, and the answer says so. The chat alone, or
a search over the page, gives no picture and the reason.

The phone tells the page you were on before the chat (`app/OpenPage.kt`), as text only. The list of chats and other chats
are only the way to it, so they are skipped. Each page tells its own text with `TellPage`; Mordin and the Board are read
from the rows on the phone (`codex/CodexPageText.kt`). Your own amounts in Finance are never in it. The phone answers only
while it is in front and shows the chat that asks.

In both apps the call shows in the transcript as "Looked at" and the page's name, also when the work around it is folded.

## Desktop

- **Transcript** (`desktop/app/src/chat/`): each turn is its prompt, its work and the reply. An older turn's work is
  one line ("Edited 7 files, ran 10 commands · 1 failed · 9m"); a click opens it in place to its finished tasks, notes and
  steps. The newest turn keeps the agent's text and folds each run of steps the same way. A step
  line is the tool's name, what it did and the number of output lines. The tool of a connector says what it did in plain words, such as
  "Read your calendar": the server makes them (`shared/chat/toolWords.ts`), and `doing` has the ones for the last line; a click opens its input and output. A long
  output shows its first part and Show all of it, which loads the rest or says that it is gone. Find opens the
  line its match is in. A file Claude opened with `open_file` stays as a card in every turn; a click opens it. A sketch shows there as itself: the title of its page over a picture of it in the app's theme (`transcript/sketch.rs`), and a click opens it large. `set_status`, `ToolSearch` and `TodoWrite` calls, thinking, and subagents' own steps are left out.
  The rules are in `transcript/fold.rs` and `transcript/rows.rs`
- The last line of a running turn stands right under the last row and scrolls with it. It says what it does now and for how long, and "Stopping" from Stop until it has ended. The last reply
  shows Copy, a menu (Copy, Go on in a new chat, Go back to before this; the header's … has the same for the last reply) and its time under it; an older one shows them on hover and while Copy has the keyboard focus, with the date when it is not from today. A shell block
  has Run, which types it into the terminal, as `!command` in the composer does
- A turn you stopped ends with "You stopped it here" in one muted line, on the phone too, not one that Send now or ⌘Enter ended. The server says it with
  `stopped` on the turn's `result` event. No transcript holds it, so the server keeps it in `~/.mekk/chat-stops.json` and puts
  it back when it loads the chat (`server/src/session/stops.ts`)
- Two or more files at the end of a sent message are one muted line under the words, "8 photos" or "2 files" (`sent-files.json`). On the
  Mac its tooltip has their names, on the phone a tap shows them. Any other file shows as its icon and name, with the whole path in its
  tooltip, and a photo on the phone as itself. The text that was sent keeps the paths
- **By keyboard** (`transcript/marked.rs`): ⌥↑ marks the nearest line that opens and ⌥↑ and ⌥↓ go from one to the next, Enter or Space opens
  and closes it, and Escape or typing goes back to the box without stopping the turn, also when Escape is held. An open
  request gets the keys on Escape while the box is empty. The mark stays on its line while an
  answer comes in, when older messages load, and when the steps of a turn fold into one line. The list does not follow its
  end meanwhile; it does again once you leave, unless you scrolled or opened something
- Page Up and Page Down scroll by a screen, also while you type (`transcript/paging.rs`). Scrolled up, Jump to latest under the box or End
  returns to the end, and text that comes in meanwhile does not move what you read; older messages load at the top. When a page of
  them fails, a line over the first message says why; only its Retry asks again. Text cut at the top fades out under
  the header
- **Place**: a chat opens where you left it (Where a chat opens, below): the same row at the top, loading older pages
  until it is there. The lines you opened are still open for as long as the app runs (`transcript/place.rs`)
- **A failed turn** ends with what happened ("<Provider> stopped: ...", or the text alone when it names the agent) and Retry,
  which sends the last prompt again, not a message that waits. A build that tries again by itself has no Retry (`transcript/retry.rs`)
- **New chat** (⌘N, `start/`, `store/fresh.rs`): one box in the middle of the page. Under it are the project, whether the
  chat works in the project or in its own copy, how it starts (Right away, Plan first or Build) and More, with the
  permission and how it writes. They are filled in as in the last chat of that project (`GET /api/new-chat`,
  `host/start/how.ts`). The project list shows the five used last, a search over all of them and Another folder
  (`start/rules.rs`, as on the phone). No chat is made until you send, so none is left empty. If the start fails, the words and choices stay
  with the reason and Retry; what you type while it starts goes along to the chat
- **Empty chat**: the box in the middle of the page with the project's name over it
- **Header**: the title on one line, in full in its tooltip, the [branch](#a-worktree-per-chat) at its right, and for a chat started from another one a back arrow with
  "Started from <title>" under it. Opened from All chats, the arrow goes back there and a click on that line opens the other chat
- **Permission card** (`composer/ask.rs`): the command, an edit's path with its removed and added lines, a new file's path and text
  (`changes` in `composer/pending.rs`, `Snippet` in `diff/`) while that is 8 lines or less, or each input of any other tool, up to 8 lines and then Show all, which Show less folds again. Allow works at once. A
  request for several files, as Codex makes, shows each under its own path. A path says "New",
  "Deleted", "Moved to ..." or "every match" (the text is replaced everywhere in the file) where that holds, on the
  phone too (`edit-files.json`). A
  text that shows in full takes the height the window has left and scrolls; the buttons and the box stay in view
  (`plan_room` in `composer/pending.rs`). The buttons are Allow and Deny, with Always allow in the menu at the top
- **Plan card**: "Start with this plan?" with Start and Keep planning, the same in both apps. A plan of 12 lines and 800
  characters at most stands whole in the card. A longer one shows its first line and Read the plan, which opens it as a page
  as a long change does. A click on a paragraph, or Comment, writes a comment under it, and Send and keep planning sends
  them all as one text that quotes each paragraph. Comments that were not sent are kept, also after a restart. Without a
  comment Start comes at the end of the plan (`long_plan` and `plan_feedback` in `composer/pending.rs`, phone
  `chat/composer/PlanAsk.kt`, `plan-comments.json`)
- **After a plan**: beside Start stands While it works, with Ask me and Allow changes. The chat's own setting from before
  Plan is chosen already (`changes` on the request). The server sets the permission mode before the plan starts, so the box
  shows it: Ask me is Default, and Allow changes is the chat's own mode when that changes files without asking, else Accept
  edits. The plan does not start when the mode could not be set (`goOn` in `server/src/session/approvals.ts`)
- **One request at a time**: a chat shows only its oldest open request, and a quiet line under it says how many come
  after it ("One more after this"). The next one takes its place after the answer and accepts no click or tap in its
  first 0.5 s, so a double click never answers a request you have not read. The phone does the same (`PendingList` in
  `chat/composer/Pending.kt`)
- **Later**: beside the buttons of a question and in the ··· menu of a permission or plan. It asks until when: In an hour, This
  afternoon (14:00), Tomorrow (08:00) or Pick a time, and offers none after the build stops when a task of a build asks. A
  line takes the place of the card, "It asks again at 14:00", with Answer now, and a half-given answer is kept. The server
  has the time (`until` on the request, `later` on the chat in `shared/protocol.ts`) and keeps it in `later.json` in
  `~/.mekk`, so after a restart the same request of the same chat keeps its time. Until then no app, notification or widget
  counts it. Then it asks again in its old place and notifies once. An answer anywhere ends it everywhere. Answer now shows
  the card only in the app where you chose it, until you look at another chat (`session/later.ts`,
  `chat/later.rs`, phone `chat/later/`, `later.json` in the fixtures)
- **One question everywhere**: a permission asks "Can it run this command?", "Can it change this file?" (or "these files"), or "Can it do this?" for any other tool, with
  Allow and Deny. The server sends the question as the request's title (`shared/chat/ask.ts`) and what it is for as its
  detail, so the chat, a build, Needs you, the notifications and Mordin say the same (`ask-words.json`)
- **What can't be undone**: the server reads the command of each permission, for every provider, and marks one that deletes
  files or data, or overwrites or deletes a branch on the server, whatever the agent said about it. The request carries the
  dangerous parts and one text that says what they do (`cantUndo` in `shared/protocol.ts`, examples in `cant-undo.json`). Outside
  its chat it has Open instead of Allow: in a child's row on the Mac, and in the phone's chat list, notifications and Mordin's
  cards. A build's page leaves it to the chat's own card. Deny works everywhere. The server refuses Allow for it unless the
  message says it was read to its end (`read` in `shared/protocol.ts`), so an app from before this has to be updated first
- **Read to the end**: a request that can't be undone shows its dangerous part in red and says what it does under the
  command. Deny is the main button, and Allow is grey until the end of the command was on screen. A long one has Read to
  the end in the place of Show all. On the phone only the command scrolls: Deny and Allow stay under it. ⌘Y does nothing
  on a marked one (`waits` in `composer/ask.rs`, phone `chat/composer/CutBody.kt`)
- **Read the change**: a change of more than 8 lines, or one that needs a second look, shows its files and Read the change
  in the place of Allow, in both apps. The whole change opens as a page, on the Mac at the left of the chat and on the
  phone over the whole screen. Go to the end jumps there, and Allow comes once the last line was on screen; Deny is always
  there. Back, or Escape, leaves the request open. What you write in the chat's box beside the page denies the change with
  that as the reason. The page has the name of its file, also while it loads. A change that can't be read says so with
  Retry and has no Allow. (`composer/ask/page.rs`, phone `ReadPage.kt` and
  `ChangeAsk.kt` in `chat/composer/`, `read-page.json`)
- **A request has the place of the box**: on the Mac, while a card shows over it the empty box is gone, and its keys go to the
  card. With words in it, or while you speak, the box stays (`put_away` in `composer/mod.rs`). The phone does the same, and
  there a box you wrote in also stays until the keyboard closes (`boxAway` in `chat/composer/ComposerLogic.kt`)
- A new permission takes the keys, unless you are typing: they scroll it, a typed letter brings the box back with it, and
  Enter alone never allows. ⌘Y, ⇧⌘Y and ⌘D answer the one that shows from anywhere on the chat's page.
- **A new card rests** for half a second: its buttons are grey and take no press or key, so the second press of a double one
  does not answer it. Cards that move up after an answer rest too. The same holds for the questions of a build and the
  memories to approve, in the Library too (`theme/rest.rs`, phone `ui/Buttons.kt`)
- **Undo of an answer**: a permission, a plan, a question or another card of a build you answer becomes one line in its
  place, such as "Allowed: Run the tests", with Undo for 5 seconds. Then the answer goes to the agent (`store/held.rs`, phone
  `app/hub/HeldAnswers.kt`). Undo, or ⌘Z on the Mac, brings the card back with what you wrote. One that does not arrive
  brings it back too. A message you send meanwhile goes after the answer, stopping the chat drops it, and it goes out at once
  when you quit, use another Mac or leave the phone app. An answer from a notification has no Undo
- **Deny in one click**: Deny and Keep planning end the request at once, in both apps. The box then says "Say why, or what it
  should do instead" (phone: "Why, or what to do instead"), and what you write is the chat's next message; you can leave it
  empty. The hint goes with your next message or answer, or when another request comes up (`asks_why` in
  `composer/pending.rs`, phone `asksWhy`, `ask-why.json`)
- **The next chat that waits**: after the last answer in a chat, also a Deny, a line above the box says "Next: <title>" with
  Open, in both apps. It names the chat that waits longest, in the order of Needs you, and is gone when no other chat waits
  or this one asks again. The app never opens it by itself (`nextWaiting` in `shared/chat/needsYou.ts`, `chat/next.rs`,
  phone `chat/waiting/NextLine.kt`, `needs-you.json`)
- **What you said to a step** stays in sight outside the folds, in both apps. A step you denied is a muted line, "You denied bun
  add text-sender", with your reason after it on the Mac; a click shows what it was, and it does not count as failed. Your
  answers stay as a card with each question and what you answered (`transcript/answered.rs`, phone `Answered.kt` in
  `chat/transcript/`, `answered.json`)
- **While a request waits** no line with moving dots or a running time shows in the chat. On the phone the box is away then, so
  Stop stands under the card while the chat works (`UnderAsk` in `chat/composer/Pending.kt`)
- **No connection on the phone**: one line at the top says so, with Retry. While a card with an answer that was not sent has
  its own Retry, the line has none (`OfflineBanner` in `app/Shell.kt`)
- **Plan in the chat**: "Proposed plan" with its title, then "Approved", or "Not approved" and your reason. The line stays
  outside the folds, also in an older turn, and a click shows the plan as text (`plan_step` in `transcript/rows.rs`, `plan-step.json`)
- **Question card**: several questions come one after the other, with "1 of 2" at the top. Each choice is a row to click, with a
  circle where you pick one and a box where you may pick several. Where you pick one, Something else is the last row and opens
  the text field. Next goes on, Back shows what you chose, and Send sends all answers together. Later stands on the first
  question only. A single question with one answer goes out
  with a click on a choice. A new question takes the keyboard focus on its first choice, unless you are typing. The arrows
  move, 1 to 9 choose, Space changes a pick, Enter goes on once the question is answered, and Escape stops the turn. The preview of the choice that has
  the keys, or that the pointer was on last, shows under the choices, 8 lines high at most. A question that does not fit
  scrolls in the card, and the buttons stay under it. After the answer the box has the focus again
- **Half-given answers** stay until they have arrived, in both apps: through Back, a look at another chat, turning the phone
  and closing the app. A send that fails says why over the card, and Send becomes Retry. The newest 30 requests are kept, on
  the Mac in `gpui-answers.json` beside the drafts (`store/drafts.rs`), on the phone in `chat/composer/KeptReplies.kt`. How
  picks and words make one answer is in `ask-replies.json`. This also holds for a child's card in the running line
- **Running line** (`chat/running/`): above the box, the builds this chat started and its side chats that ask. One shows
  its name and state. Several are counted ("2 builds, 1 side chat") and a click lists them, what needs you first. A build
  has Build all, Resume or Pause and Open spec, and a child's permission or question is answered in its row. The chat's own
  build has its line above this one. While the chat's own card shows, both lines are muted and leave out that it needs you.
  A click on a row opens its chat. The rules are shared with the phone (`build-rows.json`, `build-card.json`)
- **All work** (`chat/work/`, [below](#all-work)): the line All work over the box, or a click on the line that says what
  runs now, opens the table in the place of the conversation, which stands at the right. Each row has its step, state and
  time, and Stop when it can be stopped. A row opens its own page there, and a step of an agent the page of that step. A
  command's page has Copy once all of its output is here. A side chat or build opens as a chat, and another chat closes
  the page. The rows of a chat are kept while the app runs, so its page opens at once
- **Design of a build in the old loop** (`desktop/app/src/design/step/`, [runs.md](runs.md#design-step)): right of the chat while its build waits for a choice, a
  design or the spec; Build closes it. In a narrow window it takes the chat's place, with a way back. Closed, a line above
  the box says what waits and opens it. It starts with the three paths, the picked one marked with its reason, Change, and
  Start design or Write the spec; Start design also stands beside Build all. Then the steps on top, a tab per screen
  (ticked when approved), its versions and states in one bar, the design, and a foot with what is approved, Compare with
  the reference, and Approve. A tab shows the newest version, also while a turn draws the next: the bar then says "Drawing version 4". What you
  pick stays until the next step, and an approval goes on to the next screen that waits. Approve
  works while a turn or a compact runs, except on a screen that turn draws, and the foot then says which version it waits for. A version being drawn shows "Drawing version 3" with Stop, a turn that failed its reason with
  Try again, and a version that is gone or too large says so and offers the others. The chat has a card for each version
  - A tick box, a choice or a part that opens in the design works as drawn. Any other click pins a numbered note, written in the field under it, since a web view covers what the app draws on
    it. A click on a pin or a note edits it. The notes go along with the next message
  - While the design waits, the box ("Say what to change") is about the version on show, also empty when
    notes are pinned there. "Approve ..." and commands go as typed
  - Compare (`compare.rs`) has a tab per screen, ticked when accepted, and the approved version beside the built picture in the
    state you pick, with the differences numbered on it and listed below. Looks right goes on to the next screen, and Send back
    takes a note, which a screen without differences needs. A missing picture says why, a screen nobody designed says "Not
    designed", and a small change shows the screen from before the build. An answer to send back can be changed until the build goes on
- **Design of a build in the old loop, on the phone** (`chat/design/`, rules shared with the desktop in `design-step.json`): a full page over the
  chat, opened by Show design where the build waits for it (Tasks, build card), Design in the
  menu of the build's chat, and Start design beside Build all under the spec. Back returns to the chat.
  It has the three paths, or a tab per screen, the versions, a menu for the state, the design, Approve and the box
  - A tap pins a numbered note, written in a sheet; a tap on a pin edits it, and "2 notes to send" lists them all, also those
    of another state. A drag scrolls and a pinch zooms
  - The design has the policy of a sketch, never gets the tap itself, and has no interface to the app. Only the app's own call reads
    the text under the finger (`DesignPreview.kt`)
  - Compare shows the approved version with the built picture under it, its differences numbered on it and listed, then Send back
    and Looks right, also for a screen that waits to go back. A picture that is missing says why, and a comparison that
    stopped has Try again
- **Waiting messages** (`waiting/`, `queue-strip.json`): the next one is a line above the box, "Next: ...", with how many
  wait or what they wait for (Send now, or the time a usage limit resets) and Send now. A click opens Waiting messages
  (`waiting/page.rs`) in the place of the conversation, which moves to the right: all of them in the order they are read.
  A click on one reads and changes it where it stands; its files stay. Remove and Remove all offer Undo for 8 seconds. One the
  agent read while you changed it says so, and your words can go as a new message. In an empty box ↑ takes the last one back
  into it and ⌘Enter sends the first one now. One the agent had read by then
  stays in the chat and says "Already read"
- **Changes of a turn**: one at a time as a page, see Review each turn below
- **More**, in the permission menu of an open chat and on the page of a new one (`start/more.rs`): the permission (Ask me, Auto or
  I check after each answer) and how the chat writes (Short or With reasons), which Codex does not have. A change counts
  from the next message at the latest; the permission also counts for what the agent asks to do from then on. The menu
  has the other permissions too, such as Plan. The phone has the same sheet
- **Composer**: Attach, the mic and the permission on the left; the model button on the right ("Opus 5.6 Medium"),
  whose menu lists the newest models with what each is for, then Effort, More models and, with two or more Claude accounts signed in, Account. Enter queues while the agent
  works, ⌘Enter stops and sends; the end button is Stop while the box is empty and Send once it has text. Attach, the mic
  and the end button have a tooltip, for Send and Stop with the key. Tab goes from
  the text to each control and Space or Enter presses it; a new chat's box has the keys, however it was started; after a click, a pick or a closed menu the text has the keys
  again.
  In a narrow chat on the Mac, as beside a page, the permission has a short name (Check, Edits) and it and the model go
  without their arrow. Attach is hidden for providers that take no files. Text sent while a card waits is queued like any other.
  An empty box says "Write a message", also while the agent works, and "Say how it should go on" after you stopped a
  reply, as on the phone (`work-words.json`)
- **A send that fails**: the prompt goes back in the box of the chat it was sent from, in front of anything typed since
  (`restore-unsent.json`), and the line under the box says why: "Not connected, that did not reach the server", or the
  server's own error. The first goes away when the event stream is back, a refusal stays until the next command. The same text sent again keeps its id, so a prompt the server did get runs once. An answer, Stop,
  mode, model, Keep, Undo, or opening a chat that fails says so on that line and leaves the card, choice or chat as it was
- **Attach and paste** (`composer/files.rs`): each file is a row over the text with its name, state and a cross, in the order it was
  picked. Send is grey while one is Uploading or Not uploaded, which has the reason in its tooltip and Retry. A file over
  100 MB says Too large at once and is not sent; the message goes without it. Three rows show at most, one that went wrong
  always among them, and All files opens the rest. The draft keeps the files that are there as marks after the words. The
  phone has the same rows (`composer/BoxFiles.kt`), and both follow `shared/fixtures/file-rows.json`
- **Suggestions** (`composer/suggest.rs`): `/` lists the session's commands, `@` the folder's files and `@chat:` the other saved
  chats with their folder, at most 8 by best match. Up and Down move, Enter, Tab or a click takes the row, Escape or a
  click elsewhere closes the list until the word changes. A recalled prompt or a draft opens it only once it is typed in.
  A path with a space goes in as `@"my file.md"` (`file-mention.json`). Enter on a command typed in full sends it
- **Sent prompts** (`composer/history.rs`): Up in an empty box steps back through this chat's prompts, then the last 50 sent from
  any chat (`gpui-prompts.json` in the data folder), and Down comes forward to the empty box. Shift+Tab sets the next
  permission mode
- **Ask**: a question sent again unchanged after a failure keeps its id, and the server opens the chat it already started
  for that id (`newInFolder` in `server/src/host/chats.ts`). Without an id, as from the phone, each Ask starts a chat
- **Drafts**: each chat keeps its own unsent text, also over an app restart (`store/drafts.rs`, `gpui-drafts.json` in
  the data folder, written half a second after a change). The newest 30 are kept. The Ask bar's text is one of them
- **Find in chat** (⌘F or the search button in the header, `chat/find/`): a page over the conversation. The server searches every prompt and reply of the
  chat for every word typed (`server/src/session/find.ts`), and each hit is a row with who wrote it and the day. A click
  opens the chat there with the word marked, and a small bar says "1 of 4": Enter and ⇧Enter or its arrows step, going
  round at the ends, and Escape closes it. "Go to a day" opens the first message of that day. Only the part of the chat
  around the message loads, and reading to either end of it loads more until it meets the newest messages
  (`shared/fixtures/chat-part.json`). Jump to latest or sending a message goes back to the end. What was said before a
  `/clear` is not searched. In the editor ⌘F stays the editor's own find
- **Mic**: speech becomes text in the field with Apple's Speech framework (on the Mac itself when the language allows it)
  until the message is sent. It keeps listening through pauses and edits by hand, and new words go after the edited text.
  Clicking the mic again or opening another chat or page also turns it off. The icon is
  filled and the line under the box says "Listening…" while the microphone is open. macOS asks for Speech Recognition
  and the microphone the first time; a refusal, a missing microphone or an unavailable recognizer shows on that line.
  Only the installed app can ask (`voice.rs`)

Not in the desktop app: the rest of an earlier prompt shown while typing,
the agents and memory lists, a running subagent's progress and the context panel.

## Phone transcript

- The header is one line: Back, the title over "Working · project", or "Needs you · project" while a request waits and only the project while the chat is idle, and the menu: New chat, Find in chat, Review changes when there are some, the
  pull request when there is one, Chat settings and Archive. A build has [its own line, menu entries and two views](runs.md) there. Archive and Close chat go Back from the chat
- Inside a turn whose prompt starts above the screen, the prompt takes the place of the state and project line unless a request waits, and a tap
  goes to the start of the turn. While you scroll down or the keyboard is open the header is one low line with that
  prompt, or the title when there is none, and the Running line hides. Scrolling up or reaching the end
  brings them back
- An older turn shows its prompt, one line for its work and its final reply. The last turn keeps the agent's text between its
  runs of steps, in order (`foldTurns` in `WorkFold.kt`, `shared/fixtures/work-fold.json`)
- A run of steps is one muted line in words, "Edited 3 files, ran 2 commands", with failures counted in red (`stepWords` in
  `TimelineLogic.kt`, `shared/fixtures/timeline-rows.json`). While it runs the line names the current step
- A tap on that line opens its steps as a page over the chat (`StepsSheet.kt`), and a step opens there to its input and
  output, with Show all of it under one that was cut (`work/WholeOutput.kt`).
  Three or more good reads and searches in a row show as "Explored 2 files, 1 search"
- The last reply has Copy, Read aloud and a menu with Copy, Go on in a new chat, Go back to before this
  and Ask on the side. A long press on an older reply opens the same menu, with Read aloud and Select text (`Reply.kt`).
  The menu is a sheet from the bottom
- An edit shows as a line diff with its added and removed counts (`shared/fixtures/edit-marks.json`). Output longer than
  9 lines shows its first 3 and last 5 lines. A Bash step that pushes or opens a PR reads "Pushed <branch>" or
  "Created PR #6" (`shared/fixtures/ship-step.json`)
- A subagent shows where its Agent call ran, with type, steps, tokens and time. Agents started together form one group:
  the first 3, "+N more agents" and a combined line (`shared/fixtures/agent-rows.json`). Progress summaries are on for
  Claude chats only and cost a small cached fork of the agent every 30 s
- **Running line**: one line above the composer. The left part opens **All work** (below) and says "needs you" when a
  build or side chat of this chat waits. The right part says how many other chats need you, else how many run, by the
  counts Sessions uses, and opens the Chats sheet. While you scroll down or type the line shows only when something
  needs you. A tap on the line that says what runs now opens All work too
- **Waiting messages** (`chat/waiting/`, `shared/fixtures/queue-strip.json`): the next one is a line between the running
  line and the box, as on the Mac, with Send now except while the chat compacts. A tap opens the page Waiting messages:
  a tap on one opens a sheet to read, change or remove it, and Remove all is at the top. Both removals offer Undo. A
  message written offline waits here too, last, until the Mac it was written for answers; it is never sent to another Mac
- **All work** (`chat/allwork/`): every agent, command and side chat of the chat, and the builds it started, one row
  each with its state and time ([below](#all-work)). A chat on a coding job has the job's state under Run in Chat settings
  (`JobSheet.kt`)
- **Work over its chat**: a build or side chat opens with a line on top, the parent's title and "2 of 3". A tap
  returns to where the parent was being read (`ChatPlace.kt`), which is a step like any other. The arrows go to the previous and next one of the
  same kind (`chat/work/`, `Families`)
- A build of the old loop opens on its **tasks** ([runs.md](runs.md)): what needs you, who works on what and on which step, and each finished
  task's result and commit. The two icons in the header switch to the transcript and back, and Back from the transcript goes to the tasks only when you came from them. A round records the task it
  worked on, so results stay right when tasks are done out of order
- **Build page** (`chat/buildpage/`): a chat with a plan, or with a build on the engine, opens on a page in place of its
  tasks and transcript. It shows what needs you first: a question or the plan that waits for Build all, then the build,
  which keeps its page when it is finished (`baseOf` in `PageLogic.kt`). The conversation is a sheet over the page, opened by the
  box at the foot or by a find, and closed by a swipe down or Back. Back then closes what is open on the page, and leaves
  the chat last. A build of the old loop keeps its tasks and two icons
- **What a build says** in the conversation (`Said.kt`), such as a part that is done, is a card that closes the sheet and
  opens the part, the task or the build's page (`shared/fixtures/build-lines.json`, shared with the desktop)
- **Plan, running build, questions, review and result on the phone**: [runs.md](runs.md#plan-page-on-the-phone)
- **Notes on a drawing** (`PlanNotes.kt`): in an opened part a tap on the drawing pins a note, and the box is about that
  spot. The next tap saves it on the server, and Send sends every note of the part. What you typed stays in the box when
  the server refuses it or the drawing is replaced
- **Chat of a task's agent** (`AgentBody.kt`): opened from the task's page, newest at the foot, read again every 5 seconds
  while it works (`TaskFeed.kt`)
- **Spec page**: Open spec shows a build's spec with Build all or Resume at the foot. A tap on a paragraph adds a comment,
  and Send comments sends them all to the build's chat as one message. Back asks before it drops comments
- **Build all waits for your comments**: the server keeps the unsent ones on the build's run (`session/build/specComments.ts`)
  and refuses to start while there is one, from every screen, both apps and `/build` in another chat. Build all is off
  with the reason, and the Mac has Send in its place. Notes on a plan's drawings hold Build all in the same way
- **Ask on the side**, on a reply's menu and in the + menu, sends a question to a copy of the chat (`/subtask`) and leaves
  the draft alone. In the side chat, Use in main chat puts its reply in the main composer
- **Chats sheet**: the other open chats, from the right part of the running line: needs you (the longest wait first),
  failed and finished since you looked, then running, with progress ("7 of 18 done") and what each does now. The first
  chat that asks something shows its permission, plan or question to answer there, and the next one takes its place
  after the answer. Answer on another row shows that one instead, a tap on a row opens the chat, and New chat is at the
  top (`chat/chats/`)
- A swipe left on the chat title goes to the next of these chats, right to the previous one, also from the low line shown
  while reading. It passes each chat once before it starts over (`stepChat` in `ChatsLogic.kt`)
- **Where a chat opens**, in both apps: where you left it, also after a restart. Left at its end, it opens at the start of
  the reply that came since (`shared/fixtures/opens-at.json`). Under the last reply stand the last four things its turn
  finished, and All work for the rest (`shared/fixtures/finished.json`); the All work line above the box is then gone.
  The Mac keeps the places in `gpui-places.json`, the phone in its preferences (`transcript/place.rs`, `ChatPlace.kt`)
- A New line marks the first reply since you last saw the chat. Leaving the app counts as leaving the chat
- A long press on a prompt opens a menu headed "Sent 5m" with Use again. Day dividers separate the days
- "Find in chat" is the Mac's Find as a page (`chat/find/`), with Go to a day behind the calendar. At a hit a bar under the
  header steps to the next and the previous one, a tap on its words goes back to the list, and Back closes it
- The composer shows "No update for Ns" when nothing has arrived for 30 s. The link reopens by itself after 50 s

## Steering

- A message shows muted the moment you send it, until the server's event with the same id takes its place. After 2
  seconds without that event it says "Sending…". When the send fails it goes away and the text is back in the box
  (`shared/fixtures/sent-message.json`). A message the server took but could not send is named by the `unsent` of the
  line that says so
- Sending with stop while the agent works stops whatever it is doing, including an open permission or question, and
  continues with your message. A queued message is read at the agent's next step
- Stop, a failed turn and a crash keep the queued messages, also one the agent was handed but had not read. They wait
  for Send now; a new message goes first and they follow after a turn that ends well. A turn the agent starts by itself
  does not send them. In a build Stop also pauses the run ([runs.md](runs.md))
- A message Claude would read at its next step does not wait for a long command: once the command has run 5 seconds it
  goes on in the background (`stream/longCommand.ts`), Claude reads the message, and the command wakes the chat when it
  ends. Claude only, and never a subagent's command
- Remove takes back any message Claude has not read, also one it was already handed: the CLI says per message when it is
  queued and read (`stream/handed.ts`). One it read by then stays in the chat with `alreadyRead`. The server marks a
  waiting message `removable`; Codex cannot give back a message it was handed, so that one is not
- A changed message keeps its place: Claude reads what it was handed in that order, so the ones after it are taken back
  and handed again (`handAgain` in `messageQueue.ts`). Undo of a removal (`requeue`) puts each back where it was; in a chat
  that rests they wait for Send now. The server forgets what was removed when it restarts
- At a usage limit the chat moves to the other Claude account and the queue goes on there. Without another account it
  waits and goes by itself a minute after the reset, also after a restart; Send now and Remove work meanwhile
- A message is one request to the Mac and lands or fails visibly; on the phone it returns to the box after three failed
  tries
- **Cards on the phone**, in the chat, in a build's tasks and in the Chats sheet, have a text field only for a typed answer to a
  question. Send on the keyboard sends it, an empty field changes nothing.
  With the keyboard open the running line and the waiting messages step aside for the card
- **Question card on the phone** (`chat/composer/QuestionAsk.kt`): each answer is a row to tap, with a circle where you
  pick one and a box where you may pick several, and its example under it. Where you pick one, Something else is the last row and
  opens the text field. Next goes to the next question, Back shows what you chose, and Send sends all answers together. Later
  stands on the first question only
- **Permission card on the phone**: a command stands alone in a grey block, and a long press selects it. The ⋯ menu has "Allow and switch to Auto", which sets the chat's mode to Auto and
  then allows the request, both after the Undo
- A hook that blocks a tool or fails shows in the chat in the error colour. Hooks that run fine show nothing
- **Review each turn** (I check after each answer, under Permission) lets Claude edit freely, and after a turn that changed
  files the line over the box says "It changed 3 files". Look through them (Look on the phone) opens the first change
  you have not decided as a page: its name, its file and its lines, with Undo it and Keep, which both lead to the next.
  Enter keeps on the Mac. After Undo it a note offers Undo for a few seconds. All changes lists them with their state,
  Keep all, and Undo all, which asks and takes the kept ones along. An earlier turn has its line in the chat instead
  (`chat/changes/` in both apps, `shared/fixtures/change-steps.json`). A small model names the changes right after the
  turn (`changeNames.ts`); until then, or without it, one is called after its line. The server reads a file's text in a PreToolUse hook before the first
  edit of the turn, and Undo puts the hunk back in the file's current text. A hunk edited since says so. Undo on a
  new file deletes it; binary files and files over 1 MB can only be kept. The setting, the last five
  reviews and their before-texts are saved with the chat in `~/.mekk/reviews/`, so all three are there again after a
  restart, and a turn the restart cut off gets its line then (`server/src/session/build/reviewStore.ts`). Turned off while
  a turn runs, that turn still gets its line. Once all is decided the chat has one line that opens the list, such as "You undid 3 changes"
- **Bring the changes back** (Bring back on the phone) stands over the box after an undo, until your next message, and from
  then on under that turn's line. Before each undo the server keeps the files as they are, for 30 days, in
  `~/.mekk/undone/<session>/` (`server/src/workspace/kept/undone.ts`), so it works after a restart too. It first asks which
  files changed since (`/api/review/changed`), names them and writes over them only when you agree. After 30 days the line
  says the copies are too old (`shared/fixtures/undone.json`)
- `@chat:<session id>` in a prompt adds that chat's transcript path, so Claude can read it. The phone composer lists the
  chats after `@chat:`
- An upload is marked `[Image: path]` or `[File: path]` by its type; the server refuses files over 100 MB

## A worktree per chat

A new chat in a git project works in a git worktree and branch of its own (`server/src/workspace/chatTree.ts`), so chats do
not change each other's files. It holds for every git project except Mekk's own repo, where only the main checkout
compiles Rust, and for chats started with In the project. Chats from before this, folders outside git and chats started in a worktree stay where they are.

- **When it is made**: Claude and OpenRouter chats get it at the first edit, so a chat that only asks makes none. Claude's
  edit hook refuses a write to the shared checkout and names the worktree's path. A shell command runs in the worktree unless
  every part of it is known to only read (`agent/readsOnly.ts`), and one that names the shared checkout is refused
  (`agent/claude/mcp/treeHooks.ts`). Codex does not say beforehand what a command writes, so it gets the worktree at its first prompt in a mode
  that can write, and its sandbox keeps the shared checkout read-only. A build on the engine works in
  the chat's worktree. One on the old loop has its own from the start, and `/build` typed in a running chat there goes on in a copy
  of it. After In the project both work in the project
- **Not caught**: a script or MCP server that writes to the shared checkout by a path of its own, and edits to other repos
- **Where**: branch `chat/<title>-<time>` from the default branch, with commits not pushed yet when it has any. Paseo makes it for a repo
  that is one of its projects, else it is `.tries/<repo>-<title>` beside the repo. The chat may rename the branch
- **Ready to work** (`readyTree.ts`): untracked settings such as `.env` are copied, `node_modules` is an APFS clone (25,000 files in 0.2 s,
  no extra space), `uv sync` makes the Python environment, and an ignored `.mekk` or `.agentview` is a link, so specs stay in the project
- **Uncommitted changes in the shared checkout** stay there; the chat is told how many files there are
- **When the work is done** the chat commits, rebases onto the default branch, runs the checks and pushes the way the project's
  rules say. A finished build is asked to do the same
- **Removed** once all its commits are on the default branch or in its merged pull request, nothing is uncommitted and the chat has been quiet for 30
  minutes. The next edit makes a new one. With commits made after the merge it stays, and the chat says so once. It also stays while an untracked
  setting such as `.env` differs from the main folder's, even when the chat is archived (`holds.ts`). Archiving the chat removes it at once: uncommitted files are
  committed to its branch first, and a branch that is not merged is kept, so a restored chat goes on from it.
  [Deleting it for good](delete.md) removes that branch too
- **Forks and /subtask copies** get their own, from their parent's last commit
- **What shows**: the Mac's header has the branch with "3 uncommitted" or "2 not merged", or "main, shared folder" (`chat-tree.json`). Explorer, Source
  Control, the diff and new terminals follow the worktree; a terminal from before says which folder it is in
- A worktree that cannot be made leaves the chat in the shared folder, with a line that says why

## New chat, going on and going back

On the phone, unless a line says otherwise. All of it needs a provider that supports it.

- **New chat page** (`chat/start/`, `HubStart.kt`): the words on top, a row each for the project, where it works, how it
  starts and More (the permission and how it writes), and plus and microphone beside Start, which is grey until there
  are words. New chat on the app icon opens it too, with the keyboard up. The rows are filled in as in the last chat of
  the project (`GET /api/new-chat`). Words, files and choices are kept when you leave the page or the app stops, until
  the chat has started. No chat is made before Start. If the start fails, everything stays with the reason and Retry;
  what you write or add while it starts is in the chat's box, and the chat opens after a file you are picking. The chat gets the model of the last chat in the project, else the
  one you picked last. The project sheet shows the five used last (a chat in its own copy counts for its project), a
  search over all of them by name and folder, and Another folder, which goes through the folders of the Mac from the
  home folder (`GET /api/folders`). The desktop app has its own page (New chat, under Desktop)
- **Go on in a new chat** (both apps, Claude and Codex chats) is in the menu of a reply. It opens a new chat with
  everything up to and with that reply, the line "New chat from here" and the cursor in the box. The chat is called New
  chat until your first message names it (`goOnFrom` in `server/src/host/chats.ts`). The first chat stays as it is
- **Go back to before this** (both apps, Claude and Codex chats) is in the menu of the last reply to a message. It puts
  the chat and the files the agent changed back to how they were before that message, later turns' edits included, and
  the message is back in the box. The question names the files, from a dry run (`/api/rewind/preview`). When they can't
  be listed it says so, with only Retry and Cancel, and the server refuses too. When no files changed it says that and
  can go back (`shared/fixtures/go-back.json`). It waits for the agent to stop
- A line then says "3 files changed back" with **Undo**, which brings the chat and the files back and takes the message
  out of the box unless you changed it (`shared/fixtures/went-back.json`). It stays until your next message, also after
  the server restarts. Undo is refused, with the reason, when one of the files was changed since. The server keeps what
  it needs in `back/<session>.json` (`server/src/session/goBack.ts`); the agent's own conversation is cut only when the
  next message goes on from there
- `/subtask <task>` (Claude chats, either client) copies the chat into a new one titled from the task and sends the task
  there; you stay on the parent. The server handles it however it is sent, and records the parent in `spawned.json` with
  kind `side`, which lists of builds leave out (`sideOf` on live and saved chats)
- **Chat settings**: More (the permission and how it writes), the models, Account, Effort and this chat's Transcript
  view. The model you pick becomes the default for new chats. The Tools sheet has Memory and Continue in terminal, which
  copies the `claude --resume` line; stop the chat first so two processes do not write to it
- **Notifications**: one switch per kind in Settings, and quiet hours ([workspace.md](workspace.md))
- A prompt starting with ! runs as a shell command in the chat's terminal, on both clients
- [All chats](layout.md#all-chats) also searches every chat's prompts and replies from 3 characters (`/api/sessions/search`: the
  newest line of each chat, without its Markdown marks)

## Memory

The phone's Memory sheet shows the chat's folder as the Memory page does ([hub.md](hub.md#memory-page-on-the-phone)): its
rule file, the global instructions and the memory files, from `/api/memory` (`codex/memory/FolderMemory.kt`).

- The folder's rule file can be edited, and Add a rule appends `- <text>` to it, both with Undo. In a sheet the Undo shows
  at its top, since toasts draw under sheets
- A Claude memory file (a .md file in an account's `projects/<folder>/memory` under 20,000 characters, never a CLAUDE.md)
  has Edit and Forget, both with Undo. `/api/memory/save` resolves the path with realpath and writes only files that are
  editable in the chat's list; `/api/memory/remove` also takes out the MEMORY.md lines that link to the file
- `GET /api/memory/folders` lists every folder a chat ran in that has rule or memory files, also when its chats are gone.
  The four memory routes take `folder` with one of those, with no chat open, and refuse any other. By folder the list has
  the files of every agent, and the folder's own CLAUDE.md or AGENTS.md (`rules`) can be saved but not removed
- A memory row is marked Conflicts (like a Memory claim you rejected), In wiki (a current claim restates it) or Stale
  (over 90 days old), by `memoryMark` and `shared/fixtures/memory-marks.json`
- On the desktop the files are on the Memory page ([hub.md](hub.md#memory-on-the-desktop))
- **What it remembered**, in the menu of an answer, lists the memories the chat knew when it wrote it. No agent says which
  ones it used, so those that share words with your message and the answer come first (`memory-told.json`). A press opens
  the memory's page, where you correct it. An answer without memories has no such choice, nor does one from before this
  was kept. The server keeps what each chat was told for 90 days in `~/.mekk/told.json` (`server/src/agent/told.ts`)
- **A changed memory** reaches a new chat at once, and an open chat with your next message: which ones no longer hold, and
  which ones hold from now on
- **What a chat learned**: one memory right under the newest finished turn, which scrolls with it. "May every new chat remember this?" has Approve,
  Reject and Open, with what it takes the place of; "Remembered." has Undo, also for one saved from your words. After an
  answer it says how many more wait in Memory. It comes from the synced claims by the chat's session id
  (`chat-learned.json`, `desktop/app/src/chat/transcript/learned.rs`, `codex/memory/Learned.kt`) and goes when the next turn starts.
  The desktop shows it within a minute; the phone asks Mordin once when the chat opens and when a turn ends
- The turn menu (long press on the task head) lists the claims a turn used and proposed and the memories it wrote
  (`shared/fixtures/used-claim-state.json`, `proposal-state.json`, `remembered.json`)

## Review findings

`/code-review <number>` reports findings for a pull request, and `/code-review` for the working tree. `/spec-review` reports
under the target `spec:<slug>`.

- **Order:** a finding is Serious or Small (`weight`). Mekk's own review names it, and for Claude Code's it follows from the
  category, or from CONFIRMED when there is none. The server puts the serious ones first (`ordered` in `findings.ts`).
- **Over the box** of the chat that did the review a line says "The review found 3 things", later "2 findings are left"
  (`chat/findings/` in both apps). It opens the first one that waits: what is wrong, its file and the lines around it. A
  finding in a pull request has no lines, since its files need not be the ones on the Mac.
- **Leave it** leads to the next one and **Fix it** to the chat, which starts on it. Both are kept in
  `~/.mekk/findings.json`: what you left also stays out of later reviews of the same target, what you sent only until the next
  one. "Left as it is" has Undo, which puts the finding back in its place.
- **All findings** lists those that wait, with file, weight and a search field. On the phone a swipe left leaves one.
- When you kept all changes of a turn, the line offers a review of them.
- **The pull request's page and Source control** on the phone show the first three, with the way to all of them and Fix all. A
  tap opens the whole finding with Open file and Fix.
- When the findings can't be loaded, the page says so with Retry. "The review found nothing" and "No findings are left" are the
  two empty lists. Code that was never reviewed shows neither.

A pull request Claude opened with `gh pr create` stays linked to its chat. On the desktop the row matches by PR number and `repoKey`, so
two repos with the same PR number never open each other's chat.

## Context

The meter shows the share of the context in use. Past 200k tokens, or past 80% of the model's window when the agent
reports one, Mekk compacts the conversation when the turn ends. A failed compact is retried once the context has
grown by another 20k tokens. Nothing in a chat says how full it is until 80% of that point. From then on, while the chat rests, a line
above the box says it is almost full and Shorten compacts it, in both apps (`almost-full.json`). On the phone the Context row in Chat settings opens a panel with the CLI's rows (messages,
tools, skills, memory files, free space), read through `context_usage`; Codex shows the total only.

## Sub-chats

A chat that sends `/clear` (by hand or in a build of the old loop) gets a new Claude session, a sub-chat of the chat's root. The host
records the link in `~/.mekk/subchats.json` as `{ child: { parent, via, at } }` with `via` `build` or `clear`
(`server/src/agent/subChats.ts`); a fork, a resume or a new chat records nothing. Chats split before this existed
are linked by a scan (`subChatScan.ts`, `linkOlder` in `shared/chat/subChats.ts`): a session whose transcript starts with
`/clear` links to the session in the same cwd, branch and account whose last entry is the latest one at most 2 minutes
before it; anything ambiguous stays unlinked. `/api/sessions` returns `parentId`, `via` and `startedAt`.

Every list shows one row per chat, the root's title with the group's last activity (`shared/fixtures/sub-chats.json`).
Rename, Pin, Mute and Archive act on the root, and Archive and Restore move the whole group. A sub-chat
whose root is missing or archived shows on its own. Opening the row resumes the latest sub-chat;
`/api/events?session=` takes any id of the group.

A build chat of the old loop folds into the row of the chat that started it, one level deep, and lifts it to Needs you when it waits.
On the phone the chat says how many builds it started (`buildsLine` in `ListLogic.kt`).
Archive and Restore move the builds too, and archiving a build chat also archives the chat that started it. Delete build
archives one build and its sub-chats (`DELETE /api/sessions?id=&archive&only`), refused with 409 while it runs.

The earlier sub-chats are rows of All work, each with its transcript, read-only and paged.

## All work

`GET /api/chat/work?chat=` lists every agent, command and side chat of a chat, the builds it started and its parts from
before a `/clear` (`server/src/host/work.ts`, `session/work.ts`). It reads the events the host holds and, for a long chat,
the older ones from the transcript, so nothing is missing after a restart. The commands an agent ran are on its own page.
What needs you comes first, then what runs (the oldest first), what failed and what is done (the newest first). You can
search in the titles and show only what failed. The order and the times are in `shared/fixtures/all-work.json`.

A row opens its page from `GET /api/chat/work/page?chat=&id=&before=`: a command with its output and Show all of it, an
agent with its prompt, report and steps, an earlier part with its transcript, where its agents open too. A page that
cannot be loaded says so, with Retry. A side chat or build opens as a chat. On the phone a saved one has a page while it
opens (`SavedChatPage.kt`), and that page and a chat that does not come (`ChatLoading.kt`) say so too, with Retry. Stop
is on each row that can be stopped and never asks. Stop all asks first and names what will stop, unless only one runs. The app reads the rows again when work begins or ends,
and the page of a running piece every 2 seconds. A step on an agent's page is one line in plain words (`work-words.json`)
that opens its own page, which goes on while the agent works. An edit shows its changed lines there, a failed one what it
was given and why it failed. An output you loaded whole while the command ran is read
again when it ends.

A chat rebuilt from its Claude session file after a host restart puts each subagent's steps right after its Agent call.
