# Reliability: desktop update and menu bar process lifecycle

Covers DESK-02, DESK-04, DESK-08, DESK-12, DESK-14 and DESK-17 from [../desktop.md](../desktop.md). Each needs more
than one commit, or Swift and server changes together.

## Problem

The desktop app build runs in the API server's process group, so a server restart kills it halfway through replacing
the app (DESK-02), and the one-build guard lived in memory, so a restart during a build allowed a second one (DESK-04, now fixed with
a pid file).
The bundle is swapped under the running window (DESK-08, dropped, see desktop.md). With no server running, the desktop window shows
"Reconnecting" forever and offers no way out (DESK-12). Quitting the menu bar app leaves the agent host and its CLIs
running, and its own kill fallback never fires (DESK-14). Moving the repo leaves launchd pointing at the old menu bar
binary (DESK-17).

## Behaviour

- The desktop build runs detached, with its pid in a file next to `app-built.sha`; a live pid there means "building"
  across server restarts. Done: `detached: true` in `spawnLogged` (cdfe99734) and `app-build.pid` (a321f1575) in
  `server/src/integrations/selfUpdate.ts`.
- The menu bar watchdog counts no failed probe while a build runs. Done: `nextFailures` and `buildRunning` in
  `app/menubar/Health.swift` (bed14bf8a), tested by `app/menubar/check.sh`.
- When the stream has been down for 5 s, a panel says the server is not running and that the menu bar app starts it,
  with Retry, and hides when the stream is back. Done (first slice of DESK-12, every client, `Unreachable.tsx`). In
  the desktop window it also offers "Start server", which kickstarts the menu bar app's launchd job or says to run
  `scripts/start.sh` when the job is not loaded. Done (second slice, `server_start` in `app/src-tauri/src/lib.rs`).
- Quit asks the server to shut down the host cleanly (so `restore.json` is written), then waits for the pids with a
  deadline before killing them. Done: `stopGroup` in `app/menubar/Health.swift` for the server and relay, and
  `stopHost` sends the host's pid from `host-<port>.sock.pid` SIGTERM first, then its group.
- `scripts/start.sh` reloads the launchd job when its `Program` is not the current repo's binary. Done: `bar_job_state`
  in `scripts/barJob.sh` (1b6f09a7d), tested by `scripts/barJob.test.ts`.

## Acceptance criteria

1. A unit test on `selfUpdate` shows the build spawned with `detached: true` and a pid file written. Done: a321f1575
   ("sees a build a restarted server left running" in `selfUpdate.test.ts`: a second updater finds the pid file and
   does not spawn). The test injects `spawn`, so `detached: true` in `spawnLogged` (cdfe99734) is confirmed by reading.
2. A unit test shows `state()` answers `building` when the pid file names a live process and clears it when not.
   Done: a321f1575 (the same test writes a dead pid and `state()` answers `ready`).
3. A server restart during a sandbox build leaves the build running to the end (named check: build log ends with the
   copy line). Not run: `scripts/audit/sandbox.sh` sets `AGENTVIEW_NO_SELF_UPDATE=1`, and the build replaces the fixed
   `/Applications/AgentView.app` (`APP` in `selfUpdate.ts`), so the check needs a configurable app path first.
4. The desktop window shows the no-server panel within 10 seconds of the sandbox server stopping (e2e stub test). Done:
   `web/e2e/offline.e2e.ts`.
5. After Quit, `pgrep -f agent-host` finds nothing within 10 seconds and `restore.json` has a fresh mtime (named check
   in the sandbox). Done: `scripts/audit/sandbox.sh quit <dir>` runs Quit's order and matches the host by the sandbox
   project path (the host's command line is `bun .../host/main.ts <project>`, so `agent-host` never matched).
6. Running `scripts/start.sh` from a second clone repoints the launchd job (named check with `launchctl print`). Done
   for DESK-17: `scripts/barJob.test.ts` covers the decision with a fake `launchctl` (1b6f09a7d). The live
   second-clone run is not done: it repoints the one menu bar launchd job, which is the live app, so it waits for the
   owner.
7. `docs/features/` desktop page describes the update and quit behaviour.

## Non-goals

- Notarisation and a developer account signature (DESK-16 second half), which needs a developer account decision. The
  first half is done: `app/env.sh` stops a build that would be signed ad hoc, and the status bar build says why.
- A restart of the running window after the swap (DESK-08 dropped: a swap under a running window did not crash it).
- The server host suspicion SR-08, measured and not reproduced (SR-05, SR-06 and SR-07 were confirmed and fixed).

## Touches

`server/src/integrations/selfUpdate.ts`, `app/menubar/AgentViewBar.swift`, `scripts/start.sh`, and the desktop
reconnect view in `web/src/app`.
