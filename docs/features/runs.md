# Runs

## Runs

Every `/tries` and every coding job of the hub ([autopilot.md](../autopilot.md)) is a run, kept in the host in
`~/.agentview/runs.json` (active runs and the latest 100 ended ones, each with its last 50 rounds) and served at
`GET /api/runs`. A round is the outcome of one turn, its one-line summary and its cost. Each try's prompt tells Claude
to answer first in plain sentences and finish the reply with `ROUND: <done|progress|blocked|question|nothing> <one sentence>`;
the line is read by the server and hidden from the transcript, the chat row and push bodies. A round without the line
counts as progress. A run that ends pushes "Tries ended in <repo>" or "Job ended in <repo>" with its reason, unless you
stopped it or the chat is open. A pending approval marks the run paused until the answer.

While a chat has an open build run, its Claude CLI runs lean (`lean` in `agent/claude/options.ts`, switched in `session.enqueue`): only Bash, Read, Edit, Write, Glob and Grep, no user or project settings, the repo's CLAUDE.md appended to the prompt and only `set_status` from AgentView's tools, so each task starts at about 12k tokens instead of 53k.

`/build [auto] [until HH:MM] <request or spec path>` is a build run in its own chat (`shared/build/build.ts`, `session/build/build.ts`):
a request first gets a spec with a Goal line, then each unchecked task runs in a fresh context (`/clear`, then a brief;
the brief waits for the session to change, so a turn that ends before the clear ran, such as a helper reporting back, sends nothing)
that makes the change, runs the checks, commits without pushing, ticks the box and adds to `<slug>.notes.md`. Without
auto the run pauses for "Build all" after the spec and for you on a blocked task or a failed spec turn; a task sent 3 times in a row with its box still unticked pauses the run for you until Resume (`MAX_SENDS`); with auto that task becomes `[~]` ("skipped: sent 3 times, not done") and the run goes on; the count follows the task's text, so tasks set aside one after another are not counted as one; with auto a blocked task becomes `[~]`
and the run goes on. With until it asks for 1 to 3 more tasks for the goal when the list runs out, until that time or two
searches find nothing. It ends with a recap at the stop time, at 95% weekly usage or when the tasks are done; Pause
takes effect after the current task. A message from you in a blocked or failed build sets it Running at once. A running
build chat with no activity for 8 minutes (`BUILD_STALL_MS`; other chats 10) is stopped and told to retry the step with a
2-minute limit on anything that can hang, and a push says so; a second stall in a row pauses it as "Needs you: the task
stalled twice". Task briefs ask for that time limit too. Build all on a spec's Tasks header, Start as Build on the New chat sheet and the
MCP tool `start_build` (any chat; it opens a new chat in the project, linked under the calling chat) start one. `start_build` with a
spec answers "Build not started" and opens no chat when the weekly usage of the build chat's account is at the cap.
Each task brief gives the 5-hour usage, its reset and the points per minute per agent (`burnRate` over the last 15
minutes of usage samples, split over the build chat and the helpers the last brief allowed), and `helperCount` allows
0 to 3 helpers so the projected pct at the reset stays near 90%: the agent then takes that many independent open tasks
at once, one Agent subagent per task in its own worktree, and cherry-picks their commits; none at 95% weekly usage. A build starts no new task at 95% of the 5-hour window: it pauses and
resumes a minute after the reset.

A build started with `start_build` belongs to the chat that called it. The host keeps the calling chat's session id
with the new build chat and, when the build chat gets its first session id, writes `{ child: { parent, kind, at } }` to
`~/.agentview/spawned.json` (`server/src/session/build/spawned.ts`); a session gets one parent at most, a build started
from a build chat gets the parent of that build chat, and builds started any other way record nothing. `/api/sessions` returns it as `spawnedBy` on the build chat's root. In the calling chat's
transcript the tool call shows as a build card (`BuildCard.tsx`, `BuildCard.kt`, text from `buildCardLogic.ts` /
`BuildCardLogic.kt` on `shared/fixtures/build-card.json`): the spec name, the state (Writing spec, Waiting for approval,
Running, Paused, Needs you, Done, Stopped), "Task n of N", the last round and Open, from `GET /api/chat/spawned`,
refreshed when the chat's events change and every 30 s until the build ends. While the build chat is open, a card
waiting for approval has Build all and a paused or blocked one Resume (the row's `runId`), which sends the run's resume
to the build chat. The MCP tool `approve_build` does the same from the calling chat: every paused build it (or an
earlier sub-chat of it) started resumes, or only the one its `chat` names; agents call it when you say a waiting build
looks good. Once the build's run has a spec, the card, the bar row and the build chat's status line (web; Android
under its status line) offer Open spec: `GET /api/chat/spawned` gives each build its spec's full path (`spec`, checked
in `build-card.json` and `build-rows.json`), and Open spec opens it in the editor on web (`app/openSpec.tsx`,
`setUi({ openFile })`) and in the file panel on Android (`panels.openFile`), so the spec can be read while the build
runs. A card whose build is not found shows the
tool's result text. While a build the chat started is open (not Done or Stopped), a bar pinned under the chat header
(`BuildBar.tsx`, `BuildBar.kt`, rows from `buildRows`) shows one wrapped line per build: its spec, "Task n of N" and the
last round, with the state, Open spec and Build all (or Resume) beside it on web and under it on Android, so a build is
approved without opening its chat. The count comes from the spec's task lines; while the spec waits or is written the
round is left out, since the spec agent's own summary can name a stale count. The bar shows three builds with Show all,
and never takes more than a third of the transcript (web) or screen (Android); past that it scrolls inside. A tap on the
row opens the build chat. The build chat's header shows "Started from <parent title>" with a back arrow under the title (on web also a back
arrow at the left of the header), and a tap opens the parent chat (`startedFrom.ts`, `startedFrom` in `Folders.kt`);
before the build chat's session is saved it reads "Started from another chat" from the live chat's `spawnedBy`. A paused
build chat shows Build all (waiting for approval) or Resume beside its status line on web. On Android under its status line, and on web in the status tooltip, it shows what the build is doing
now: "Task n of N · <task> · until HH:MM" with the whole first line of the first open task, wrapped over as many
lines as it needs, or Writing the spec, Finding more work,
Writing the recap, All N tasks done. The line closes the header block with its own background and the border under it,
so the transcript starts below it (`buildHead` in `sessions/runs/runLogic.ts` and `RunsLogic.kt`, `shared/fixtures/build-head.json`; the run's `task`
is set with its progress from the spec).

On the web a chat's run heads its Agents rail (`RailHead`), on Android its Agents sheet (`RunActions` and `RunRows` in
`RunsUi.kt`): tries show Open board and Stop, jobs Stop, and with no run the header has Stop all agents. Under the state
line ("Tries · 3 chats", "Job · <branch>", "Paused · <why>") come the Now row, the agent's latest status or the last round
("Round 4 · 02:10 · progress: merged X"), whichever is newer, with its meta from `nowMeta` in `sessions/runs/runLogic.ts` and
`RunsLogic.kt` (`shared/fixtures/now-meta.json`: the status time, "Next: ...", the steps left), and the run's what text
with the total cost. The running agents stay in the Agents pane below. The controls take a run id, so they work from
any screen. The chat header (Android) and the web status bar read "Running · 2 agents" while agents run with no turn and
"Idle" only with no run and no agent. Beside it the Android agents chip reads "Agents" when that line already gives the
count, else "N agents", or "Run" for a run with no agents (`agentChipLabel`).

A run needs you while its last round is blocked or a question, or it is paused for your approval, until a later round
or a message from you in that chat (the server decides this, so web and phone agree). There is no separate list of runs:
a run shows in its chat's run head, and a hub job's failed runs on its job page. A coding job's
run that waits for review shows its review card in place of the run head in the Agents rail (web) and above the composer of its chat (phone): the summary row
(last round, branch, size and age) with Needs you, the first 3 changed files with Show all, and Commit, push and open a
PR with Approve (behind a confirm) and a More menu with Revise… and Discard. Sessions and Open chats rows of a chat with
an active run show the run tag ("Paused" in warn, else the sync icon) or "Needs you" in warn. The status bar shows "N running"
and "· M need you" in warn while a chat runs or waits on you (the Overview Running counts), and a click opens Sessions.
