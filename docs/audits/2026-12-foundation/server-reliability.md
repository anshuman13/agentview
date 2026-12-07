# Server reliability findings

Scope: read end to end, the agent host process and its lifecycle (`server/src/host/main.ts`, `lifecycle.ts`,
`persist.ts`, `restore.ts`, `restoreChats.ts`, `chats.ts`, `state.ts`), the socket between the API server and the host
(`server/src/socket.ts`, `host/connection.ts`, `host/client.ts`), the API server's event stream, ring buffer and client
list (`server/src/index.ts`, `http/stream.ts`, `http/ringGate.ts`, `http/clients.ts`, `http/chatRoutes.ts`), the web
stream's reconnect (`web/src/app/store/stream.ts`), the provider-neutral session: send queue, prompts, turns, stop,
wakeups, event log (`server/src/session/session.ts`, `messageQueue.ts`, `prompts.ts`, `turn.ts`, `stopper.ts`,
`wakeups.ts`, `eventLog.ts`, `events.ts`, `mcp.ts`), and the timers in the Claude and Codex drivers. Left out: build run
state (`server/src/session/build`, frozen), the Claude session store (`server/src/agent/claude/sessions`, frozen), the
Android stream (area 5), and the JSON store races between the server and the host, already written up as DS-04 and not
repeated here. No measurement touched the live server or `~/.agentview`; the one script ran a pure function from
`/tmp`.

## Findings

### SR-01: after a host crash only chats with an open run come back, without their scheduled jobs

- Status: `confirmed`, fixed 0b82da298; code read end to end.
- Harm: `wrong result`. A crash, `kill -9`, out of memory or power loss skips `saveAndExit`, so the next host reads the
  crash save. That save holds only chats with an open run, each with `crons: []` and no `stopped`. Every other open chat
  is closed, and the scheduled jobs (which live only in the CLI process) never fire again, with no message saying so.
  Queued messages are lost the same way (DS-09).
- Frozen: no.
- Where: `server/src/host/persist.ts:50` (`saveSoon`), `server/src/host/restore.ts:81` (`crashSaved`), against the
  clean exit at `server/src/host/persist.ts:28`.
- Reproduce: in the sandbox, open two chats, give one a cron with `CronCreate`, `kill -9` the host pid, let the API
  server respawn it: neither chat is reopened (no run), and `restore.json` held `[]` for both before the kill.
- Fix: write the same `Saved` shape as the clean exit (open chats, crons, stopped work) from `saveSoon`, a second after
  any change to crons or the open chat list, and fix DS-09 in the same place.
- Fixed: `0b82da298`, test first in `server/src/host/restore.test.ts`.

### SR-02: the crash save stops while a restart waits, for up to 30 minutes

- Status: `confirmed`, fixed 658b18975; code read end to end.
- Harm: `wrong result`. While `hub.restarting` is set, `saveSoon` returns without writing, so a chat or job run started
  during the wait is missing from `restore.json` if the host dies before the clean exit; its run is then ended as
  "AgentView restarted" by `runs.endExcept`.
- Frozen: no.
- Where: `server/src/host/persist.ts:54`, `server/src/host/restoreChats.ts:44`.
- Reproduce: start a restart that waits on a busy chat (`POST /api/restart?full` in the sandbox), start a job, `kill -9`
  the host: the job's chat is not in `restore.json`.
- Fix: drop the `hub.restarting` check; the clean exit writes the file again anyway.
- Fixed: `658b18975`, test first in `server/src/host/persist.test.ts`.

### SR-03: a hello that fails leaves the API server stuck on "restarting" with a stale chat list

- Status: `confirmed`, fixed 9e530e26c; that nothing retried was confirmed by code read end to end; the trigger (a restore longer than 60 s, or an error
  while the host builds the live list) was not measured.
- Harm: `wrong result`. The `up` handler returns on any hello error, so `live.restarting` stays true, every new client
  is greeted with a restarting banner, the old chat ids stay in `live.chats`, the host is not told the viewer counts and
  the follow-up restart check is skipped. It clears only when the host restarts again.
- Frozen: no.
- Where: `server/src/index.ts:97` (`if (err) return;`), `server/src/host/client.ts:40` (60 s request timeout),
  `server/src/host/main.ts:104` (hello waits for `ready`, set after every chat is restored at `main.ts:205`).
- Reproduce: in the sandbox, seed a `restore.json` with enough saved chats that reopening them takes over a minute (area
  3 measures the real restore time with 150 chats), start the server: the banner stays after the host is up.
- Fix: retry hello with a backoff while connected, and let hello wait on `ready` without the 60 s limit.
- Fixed: `9e530e26c`, test first in `server/src/host/client.test.ts`.

### SR-04: restored queued messages and a new chat's first message fail without a word

- Status: `confirmed`, fixed ff0cddea1; code read end to end.
- Harm: `wrong result`. Both callers drop the promise with `void`. When the driver cannot start (an OpenRouter chat
  whose key was removed, `server/src/agent/claude/driver.ts:266`), `sendPrompt` has already shown the message as sent,
  `begin` throws, nothing runs, and the only trace is `unhandled:` in `host.log`. Every other caller adds
  `.catch((err) => chat.system('Not sent: ...', true))`.
- Frozen: no.
- Where: `server/src/host/restoreChats.ts:30`, `server/src/host/main.ts:168`, `server/src/session/session.ts:422`.
- Reproduce: unit test: a session whose driver `start` throws, `restoreChats` with one queued message; no error event
  is pushed.
- Fix: catch at both callers and push the same "Not sent" system error.
- Fixed: `ff0cddea1`, test first in `server/src/host/restoreChats.test.ts`.

### SR-05: Stop arms its kill timer only after the interrupt request answers

- Status: `confirmed` (unit test), fixed 5513b5f05. A unit test in `server/src/session/session.test.ts` with a driver whose
  `interrupt` never resolves and fake timers saw no `kill` after 15 s; the timer is now armed before the request.
- Harm: `wrong result`. If `interrupt` never resolves, `stopping` stays true, the 15 s kill never arms, and both a second
  Stop (`stopper.ts:36`) and Send now (`prompts.ts:62`) return early, so the chat cannot be stopped short of closing it.
  Codex RPC requests have no timeout either (`server/src/agent/codex/rpc.ts:71`) and reject only when the process
  exits.
- Frozen: no.
- Where: `server/src/session/stopper.ts:19`.
- Reproduce: unit test with a driver whose `interrupt` never resolves: after 15 s `kill` has not been called.
- Fix: arm the timer before awaiting `interrupt`, so a hung request also ends in a kill.

### SR-06: a prompt to an idle Claude chat waits on an MCP status request with no time limit

- Status: `confirmed` (unit test), fixed 14e57cab4. A unit test in `server/src/session/session.test.ts` with a driver whose
  `pickUpConnectors` never resolves saw neither prompt sent; the pickup in `server/src/session/mcp.ts` now races 5 s
  and logs when it runs late.
- Harm: `wrong result`. Each prompt chains on `pickUpConnectors`, which awaits `mcpServerStatus` and then each
  `reconnectMcpServer` in turn, untimed (only the connector lookup has a 3 s race). If one hangs, this prompt and every
  later one in the chat wait forever behind the same promise chain, with no message.
- Frozen: no.
- Where: `server/src/session/prompts.ts:30`, `server/src/agent/claude/mcp/mcpControl.ts:32` and `:40`.
- Reproduce: unit test with a driver whose `pickUpConnectors` never resolves: the second prompt is never sent.
- Fix: race the whole connector pickup against a few seconds, as `connectorStatus` already is, and send the prompt
  either way. Done: 5 s, with a log line when the pickup is late.

### SR-07: two hosts starting together on a stale socket can both end up serving

- Status: `confirmed` (unit test), fixed 6cf7b642f. `server/src/host/takeover.test.ts` runs two takeovers at once on a temp
  socket path holding a stale file: before the fix both hosts listened (the second unlinked the first one's socket).
- Harm: `wrong result`. Both get `EADDRINUSE`, both probe and find nobody, both unlink and listen; the second unlink
  removes the first host's fresh socket file, so the first keeps running with no way to reach it, after restoring the
  same chats and resuming the same sessions in its own CLI processes. Needs two spawners on one port (the menu bar app
  and `bun run dev`, say); one API server throttles its own spawns to one per 30 s.
- Frozen: no.
- Where: `server/src/host/main.ts:184`.
- Reproduce: the unit test above.
- Fix: take an exclusive lock (an `O_EXCL` pid file next to the socket, checked for a live pid) before unlinking.
  Done: `takeOver` in `server/src/host/takeover.ts` takes `host-<port>.sock.lock` (a dead pid is stale and removed),
  probes once more under it, unlinks and listens, then lets go; the loser leaves before opening any chat.

### SR-08: the host writes to the API server with no backpressure

- Status: `not reproduced`, measured. `scripts/audit/stall.ts` streams a turn of about 100 KB/s from a fake Anthropic
  API (no model) in a `sandbox.sh` sandbox and `kill -STOP`s the API server for 60 s. Host RSS every 5 s: 96, 107, 123,
  137, 150 MB while the server ran; 159, 167, 169, 190, 193, 216, 219, 221, 222, 222, 223, 223 MB while stopped; 257
  then 258 MB flat for 30 s after `kill -CONT`. It grew at the same rate as with the server running and levelled off
  at 223 MB 35 s into the stop, so it does not grow without bound; no cap was added.
- Harm: `slow`. `lines()` ignores the return value of `sock.write`, so while the API server is blocked (a long
  synchronous step, a stop in a debugger) every append and event for every chat buffers in the host's memory.
- Frozen: no.
- Where: `server/src/socket.ts:38`.
- Reproduce: `bun scripts/audit/stall.ts api <port>`, then `sandbox.sh` with `ANTHROPIC_BASE_URL` at that port and
  `ANTHROPIC_API_KEY=x`, then `bun scripts/audit/stall.ts run <server url> <server pid> <host pid>`.
- Fix (if a longer stall ever shows growth): when `sock.writableLength` passes a limit, drop appends and send one marker so the API server sends clients a
  fresh `init`, as the ring buffer already does for a stale resume.

### SR-09: the note on a trimmed chat under-counts hidden events after the second trim

- Status: `fixed 53e717f72`. `server/src/session/events.test.ts` failed first (501 for 1001 hidden); `trimHistory`
  now adds the count from a note at the head.
- Harm: `cosmetic`. Each trim counts only what it drops this time and drops the previous note, so a chat that pushed
  4002 events holds 3002 and says "501 older events are not shown" while 1001 are hidden.
- Frozen: no.
- Where: `server/src/session/events.ts:75`, called from `server/src/session/eventLog.ts:28`.
- Reproduce: push 4002 events through `trimHistory` with the same `> MAX_EVENTS + 500` rule as `EventLog.add`; output
  `pushed 4002 held 3002 note: 501 older events are not shown`.
- Fix: read the count from an existing note at the head and add it to the new one.

### SR-10: a review whose findings cannot be saved shows nothing

- Status: `confirmed`, fixed c71e1fafe; code read end to end.
- Harm: `wrong result`. `reportFindings` swallows the rejection from `saveFindings`, so a review that ran and reported
  findings shows no findings panel and no error.
- Frozen: no for the swallow in `session.ts`; `saveFindings` itself is under the frozen `server/src/session/build`.
- Where: `server/src/session/session.ts:375`.
- Reproduce: unit test with a `cwd` the findings file cannot be written in: no `findings` message and no system event.
- Fix: push a system error such as "Could not save the review findings: <reason>".
- Fixed: `c71e1fafe`, test first in `server/src/session/session.test.ts`.

## Checked and found sound

- Ordering: the host answers `state` synchronously and shares one ordered socket for replies and broadcasts, and the
  API server holds a viewer's broadcasts until its `init` (`host/connection.ts:14`, `http/clients.ts:70`).
- Resume: ring ids rise across server restarts, a resume across an `init` or a skipped chat gets a full `init`
  (`http/stream.ts:21`, `http/ringGate.ts:17`), and the web stream reopens by hand after a chat switch rather than
  resuming the stale URL (`web/src/app/store/stream.ts:49`).
- Reconnect: a closed host socket fails every waiting request at once and reconnects in 200 to 500 ms, respawning the
  host at most every 30 s (`host/client.ts:79`).
- Two opens of one saved chat share one `AgentSession` (`host/chats.ts:156`), and queued messages restored together
  keep their order through the prompt gate (`session/prompts.ts:26`).
- Timers: per-chat usage timers and the shell output poll are cleared on close or process exit; long-lived intervals in
  integrations are one per process.
