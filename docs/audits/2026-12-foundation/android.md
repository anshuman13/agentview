# Android findings

Scope: the native app under `android/`: the hub row store and its disk cache (`codex/CodexStore.kt`), the chat outbox,
drafts and saved transcripts (`net/Offline.kt`), the activity lifecycle (`MainActivity.kt`), the read-only flag across
processes, and the 1317 entries of `android/detekt-baseline.xml` grouped by rule. Measured on the emulator in read-only
mode against the audit sandbox (`scripts/audit/sandbox.sh --hub --seed`: 150 chats, 500 hub rows), never the live
server. Not covered: widgets, alarms, voice input, finance and travel screens beyond their baseline entries, and a
release build (see the note under Measurements).

Machine: Mac16,8, Apple M4 Pro, 48 GB, macOS 27.0.1; emulator AVD `avn` (sdk_gphone64_arm64, Android 16, 1080x2400),
headless. App 0.2.14, the debug APK installed at 17:21 today (`DEBUGGABLE`, `run-from-apk`, not AOT compiled).

## Measurements

The installed APK is a debug build that runs from the APK without a compiled profile, so both numbers are an upper
bound: a release build installed with `android/build.sh <serial>` (R8 plus speed-profile) is expected to start and
scroll faster. Rerun the same commands on that build before calling either number a finding.

| What | Number | Command | Notes |
| --- | --- | --- | --- |
| Cold start to first frame | median 1.05 s (1.00 to 1.33 s, 6 runs) | `adb shell am start -W -S -n no.pradhan.agentview.native/no.pradhan.agentview.nativeapp.MainActivity --ez readonly true --es origin http://localhost:<sandbox port>` after `adb reverse tcp:<port> tcp:<port>` | `TotalTime`; first run 1.33 s, the rest 1.00 to 1.17 s; opens on the Codex home with the 500 seeded rows from the disk cache |
| Scroll 500 task rows | 213 frames, 20.7% janky; frame time p50 32 ms, p90 38 ms, p99 53 ms | open Tasks ("500 without a date"), `dumpsys gfxinfo <pkg> reset`, 20 x `input swipe 540 1900 540 400 120`, `dumpsys gfxinfo <pkg>` | The list is a `LazyColumn` (`codex/CodexPages.kt:159`); p50 32 ms is two vsyncs on the emulator's software path, so treat as `slow` only if the release build on a phone repeats it |
| Rotation on Tasks | page, list and scroll position kept | `settings put system user_rotation 1`, screenshot | no reload seen |
| Process death on Tasks | page restored on relaunch | HOME, `am kill <pkg>`, `am start` with the same extras | task brought to front, saved state restored |

Live state: `ls -la ~/.agentview` before and after shows changes only from the live server's own use; the sandbox was
stopped with `scripts/audit/sandbox.sh stop <dir>` afterwards.

## Findings

### AND-01: hub edits made offline are lost when Android kills the app before they are sent

- Status: `confirmed`, code path read end to end.
- Harm: `data loss`.
- Frozen: `yes` (`nativeapp/codex/`).
- Where: `android/app/src/main/kotlin/no/pradhan/agentview/nativeapp/codex/CodexStore.kt:205` (`save()` returns
  early while any row is dirty), `codex/CodexRows.kt:234` (`rowToCache` has no `dirty` field).
- Reproduce: offline, tick a task or edit a note on the phone; the row is marked dirty and only kept in memory. Leave
  the app in the background until the system kills the process (or `adb shell am kill`). On relaunch `load()` reads
  the last synced copy: the edit is gone, and "changes waiting" shows 0. Even when a parked row is stored, the dirty
  flag is not written, so it is never sent again.
- Fix: store dirty rows (with a `dirty` field) in their own outbox file written on every local change, and load it
  over the cache on start. Goes to the Android theme spec.

### AND-02: one refused queued prompt blocks every later prompt in every chat

- Status: `confirmed`, fixed 98bc84bd9; code path read end to end.
- Harm: `wrong result`.
- Frozen: no.
- Where: `android/app/src/main/kotlin/no/pradhan/agentview/nativeapp/net/Offline.kt:106` (`flush` stops at the first
  error and keeps it first), `app/hub/HubCommands.kt:164` (any new prompt joins the outbox while it is not empty).
- Reproduce: queue a prompt offline for a chat that is then deleted on the Mac (or that the server refuses for any
  other reason that does not go away). On reconnect `flush` gets the server's error for it on every try, so it stays
  at the head; every prompt typed afterwards, in any chat, is queued behind it and never sent until the user finds
  and cancels the stuck one.
- Fix: tell a refusal (`ApiError` with a status) from no connection; drop or park the refused prompt with a notice
  naming the chat, and keep flushing the rest. Unit test on `Outbox.flush` with a send that refuses the first item.
- Fixed: `98bc84bd9`, test first in `OfflineTest.kt`.

### AND-03: an unreadable outbox, drafts or prompts preference is replaced with an empty list on the next write

- Status: `confirmed`, fixed b3bfec5fa; code path read end to end.
- Harm: `data loss` (rare: needs a corrupt or wrong-shape preference, for example after a `Queued` field change).
- Frozen: no.
- Where: `net/Offline.kt:37`, `:54`, `:83` (`runCatching { decode } .getOrDefault(empty)` then `save()` writes the
  empty value over the stored one).
- Reproduce: store an outbox value the current `Queued` serializer cannot read; start the app and queue one prompt:
  the old queued prompts are overwritten. Same shape as DS-01 on the server.
- Fix: on a failed decode keep the raw value under a `.bad` key before the first write, and notify once.
- Fixed: `b3bfec5fa`, test first in `OfflineTest.kt`.

### AND-04: the FAQ bulk send hides why it stopped

- Status: `confirmed`, code path read.
- Harm: `cosmetic`.
- Frozen: `yes` (`nativeapp/codex/`).
- Where: `codex/ReplyLogic.kt:240` (`catch (e: Exception) { break }`, a detekt `SwallowedException` baseline entry).
- Reproduce: send several FAQ answers while the hub refuses one: the snack says "Sent 2 of 5 FAQ answers" with no
  reason. The catch also swallows `CancellationException`, so a cancelled scope reports a partial send.
- Fix: rethrow cancellation and add the first error's text to the snack.

### AND-05: command failures other than server errors all read "Not connected"

- Status: `fixed c6a625220`. `sendFailure` in `net/Offline.kt` throws a `CancellationException` on, says "Not
  connected" only for an `IOException` and shows any other error's text; `SendFailureTest` covers the four cases.
- Harm: `cosmetic`.
- Frozen: no.
- Where: `app/hub/HubCommands.kt:268` (`catch (e: Exception)` returns "Not connected, that did not reach the server").
- Reproduce: any non-`ApiError` failure (a parse error on the reply, a cancelled scope) is shown as no connection,
  which sends the user to check the network for a problem that is not there.
- Fix: rethrow `CancellationException` and show "Not connected" only for `IOException`; other errors show their
  message.

### AND-06: detekt baseline groups and the entries that can hide bugs

- Status: `confirmed` for the counts (`grep -o "<ID>[A-Za-z]*" android/detekt-baseline.xml | sort | uniq -c`);
  each named entry was read.
- Harm: `cosmetic` for the file as a whole; the bugs it hides are filed above as AND-02 to AND-05.
- Frozen: partly (entries under `codex/`, `ui/`, `finance/`, `travel/`, `sessions/`).
- Where: `android/detekt-baseline.xml`.
- Counts: 1317 entries. Style and size rules make up 1185 of them: MagicNumber 288, CognitiveComplexMethod 206,
  CyclomaticComplexMethod 168, ModifierMissing 120, ReturnCount 91, LongParameterList 65, MaxLineLength 64,
  LongMethod 60, others under 30.
- Entries that can hide real bugs (44):
  - SwallowedException 8 and TooGenericExceptionCaught 10: `CodexStore.kt` (cache load clears the cache on any error,
    acceptable since the cache holds only synced rows, but see AND-01), `HubCommands.kt` (AND-05), `ReplyLogic.kt`
    (AND-04), `HubWrites.kt` (wraps errors with their text, fine), `Hub.kt` alarm (reports the error, fine),
    `NoticeActions.kt` (reported "Not sent: <raw message>"; fixed 9012e85d1 with the `HubWrites.kt` transcript sync
    catch: both go through `sendFailure`, so a network error says "Not connected" and a cancelled scope is thrown on;
    the `SwallowedException:HubWrites.kt$e: Exception` entry is gone), `MeetingsLogic.kt`, `CodexSheets.kt`, `Collect.kt` (rethrows
    cancellation, fine).
  - LambdaParameterInRestartableEffect 11 (`ChangesUi.kt` onBack and onCounts, `CodexPages.kt`, `Collect.kt` fetch,
    `DeployUi.kt` reload, `McpUi.kt` recheck, `MeetingPage.kt`): an effect keeps the first lambda it saw, so a
    callback that captures changed state acts on stale values. The four outside frozen paths were read and none acts
    on a stale value, so their entries stay: `ChangesUi.kt` onBack runs once in the frame that finds no paths and
    leaves the page; onCounts writes `counts[p]`, a keyless remembered map and the page's own path, fixed by the
    pager's `key`; `DeployUi.kt` reload is `rememberLoad`'s `{ tick++ }` on a keyless remembered counter, so the first
    lambda still restarts the load with the current chat and app; `McpUi.kt` recheck reaches only the remembered
    scope, `hub` and the `connectorGroups` state keyed on the chat, and a chat switch resets `sel` (keyed on the chat),
    which removes `McpLoginRow` and cancels its poll. `CodexPages.kt` and `MeetingPage.kt` are frozen; `Collect.kt`
    fetch is AND-08.
  - MutableStateParam 7 (`ChangesUi.kt`, `DeployUi.kt`, `MeetingPage.kt`, `Sheets.kt`, `StickyScroll.kt`): state owned
    by the caller and written by the child; not a bug alone.
  - UnusedParameter 8 (`ChatHeader.kt` cost and cwd, `Transcript.kt` bill, `RunsUi.kt` hub, `ComposerSheets.kt`,
    `CodexSheets.kt` onOpen, `ExtraRoutes.kt`): each is a value the caller computes that the screen never shows;
    worth checking whether the header was meant to show cost and folder. Fixed 7205f8908 outside frozen paths: with
    the six entries deleted, detekt reported five again and `ExtraRoutes.kt` st was stale. None was a missing display:
    the header already shows the folder, the status line under it shows the cost (the web header shows neither cost
    nor more than the folder), and the composer foot shows the upload count. So `ChatHeader` lost `cost`, `ChatMenu`
    `cwd`, `AddSheet` `s` and `uploading` (and `ComposerSheets` the `uploading` it only passed on), `transcriptRows`
    `bill`. The two frozen entries (`RunsUi.kt` hub, `CodexSheets.kt` onOpen) stay. With the stale `ChatMenu`
    LongParameterList entry the baseline went from 1316 to 1309 entries.
- Fix: fix the entries above in their own files and shrink the baseline with `./gradlew :app:detektBaseline`; leave
  the style groups for the Android theme spec.
- Fixed: partly. Each entry fixed so far names its sha above; the frozen and style entries stay in the baseline.

### AND-07: every keystroke in the composer re-encodes and rewrites the whole drafts map

- Status: `confirmed` by reading, closed after measuring: the cost does not show in frame times.
- Harm: `slow`. `ComposerState.set` calls `hub.setDraft` on every changed character, and `Drafts.set` re-encodes the
  whole map of up to 30 drafts (`MAX_DRAFTS`) and hands it to `SharedPreferences.apply()` on the main thread.
- Frozen: no.
- Where: `net/Offline.kt` (`Drafts.set`), `chat/composer/ComposerState.kt:31`, `app/hub/Hub.kt:516` (`setDraft`).
- Reproduce: `dumpsys gfxinfo <pkg> reset`, type 100 characters with `input text`, read gfxinfo; once with 30 long
  drafts held and once with one.
- Measured (task 88, emulator `avn`, installed debuggable 0.2.14 build, read-only mode, 100 characters as ten
  `input text` calls of ten): one 40 character draft held: 62 and 64 frames, 13 and 12 janky (21%, 19%), 90th
  percentile 40 and 38 ms, 99th 73 and 48 ms. 29 drafts of 2000 characters plus the typed one (30, `MAX_DRAFTS`, a
  62 KB prefs file): 70 and 69 frames, 14 and 14 janky (20%, 20%), 90th 42 and 40 ms, 99th 53 and 46 ms. The typed
  text was in the saved drafts map both times.
- Fix: none. The 30 draft runs are within run to run noise of the one draft runs, so the debounce in
  [specs/android-writes.md](specs/android-writes.md) is not worth the changed save timing. Closed.
- Fixed: none, closed after measuring (see Fix).

### AND-08: the `rememberLoad` baseline entry can freeze a fetch lambda

- Status: `suspicion`. The entry `LambdaParameterInRestartableEffect:Collect.kt$fetch` is in the baseline and
  `rememberLoad` runs `fetch` inside `LaunchedEffect(*keys, tick)` without `rememberUpdatedState`. The wrong caller the
  helper named (`rememberChatRows` reading `live`) no longer uses `rememberLoad` on main, and the 19 callers read
  show no lambda capturing state outside its keys (`ChatScreen.kt:147` keys `live.pr`).
- Harm: `wrong result` if a future caller captures unkeyed state.
- Frozen: yes (`nativeapp/ui/`). In the Android theme spec.
- Where: `ui/Collect.kt:70`, `android/detekt-baseline.xml:454`.
- Fix: take `fetch` through `rememberUpdatedState` and drop the baseline line.

### AND-09: cold start merges the whole hub cache on the main thread

- Status: `confirmed`, code read; not measured.
- Harm: `slow`. `load()` reads and parses off the main thread, then `apply`, `prune` and `publish` run on the caller's
  dispatcher, which is `viewModelScope` (main). Every pulled page is merged the same way.
- Frozen: yes (`nativeapp/codex/`). In the Android theme spec.
- Where: `codex/CodexStore.kt:192` (`apply(rows.values.flatten())` after the `withContext` blocks), `:166`
  (`restore`).
- Fix: run `apply` and `prune` inside the parsing context and assign only the published state on the main thread.

### AND-10: the sessions list regroups on every live update and its rows have no content type

- Status: `suspicion`. The keys are read; the frame cost was not measured.
- Harm: `slow`. `rememberChatRows` remembers on `live`, which the server replaces on every chat state change, so the
  grouping in `recentRows` reruns while an agent streams; `lazyGroup` passes a key but no `contentType`.
- Frozen: yes (`nativeapp/sessions/`, `nativeapp/ui/`). In the Android theme spec.
- Where: `sessions/SessionRows.kt:93`, `sessions/Sessions.kt:371`, `ui/Components.kt:232`.
- Fix: give `lazyGroup` a `contentType`, and derive the grouping from only the fields it reads.

### AND-11: background notifications last only as long as Android keeps the process

- Status: `confirmed`, code and manifest read: no `<service>` in `AndroidManifest.xml`, no WorkManager or push library
  in `app/build.gradle.kts`.
- Harm: `wrong result`. `onStop` keeps the stream open while notifications are on, and that stream is the only source
  of "needs you" and permission notifications. When Android reclaims the process or Doze cuts its network, they stop
  with nothing in the UI saying so.
- Frozen: no.
- Where: `MainActivity.kt:55` (`onStop`), `android/app/src/main/AndroidManifest.xml`.
- Fix: partly fixed. When the app is in the background with notifications on and the stream has been down for 2
  minutes, one low-priority notice says "Notifications paused: not connected to AgentView"; a reconnect or the app
  coming back cancels it (2f709b3b1, `app/hub/PausedNotice.kt`, `PausedNoticeTest`, failed first with a 1 ms off threshold).
  The foreground service question stays open for the owner in the Android theme spec.
- Doze timing (emulator, 7 Dec): with the app cached (procState 15), network cut and `deviceidle force-idle`, the
  coroutine `delay` alone posted nothing in 10 minutes. The second step now also runs from an inexact
  `setAndAllowWhileIdle` alarm (a920535c5, `app/hub/PausedAlarm.kt`), armed when the stream drops in the background and
  cancelled on reconnect or `onStart`; `PausedNotice.step` is unchanged. Rerun: the freezer froze the app 66 s after
  the cut, the alarm unfroze it and the notice posted 4 minutes after the cut; opening the app cancelled it.
- Process death (emulator, 7 Dec): `Hub` lives with the activity, so an alarm that restarts a killed process found no
  `Hub` to step the rule and the notice was lost. `PausedAlarmReceiver` now posts it itself when no `Hub` is alive in
  the process (4d8409ca2, `alarmOp` in `app/hub/PausedAlarm.kt`, `PausedAlarmTest`, failed first); a live `Hub` still steps
  `PausedNotice`. Run: network cut, app backgrounded (alarm armed), `am kill` at 04:37:38; the alarm started a fresh
  process for the receiver and "Notifications paused" posted at 04:41:00, 3 minutes 22 s later (inexact window end).
  Opening the app cancelled it.
- Watch while connected (emulator, 7 Dec): the alarm was armed only when a drop was seen, so a kill while the stream
  was up, or a drop after the freezer froze the app, posted nothing. The alarm now stays armed whenever the app
  watches in the background (c29159c0e, `alarmAfter` in `app/hub/PausedAlarm.kt`, `PausedAlarmTest`, failed first): a 15 minute
  check while up, re-armed by each tick from a live `Hub`, and the 2 minute step while down. Runs: `am kill` with the
  stream up at 04:45:58, notice at 05:03:39 (17 minutes 41 s, inside the inexact window); app frozen, then network and
  `adb reverse` cut at 05:05:19, the check thawed it and the notice posted at 05:22:58 (17 minutes 39 s). Opening the
  app cancelled it. Left: in those cases the notice comes up to about 26 minutes late, the inexact window of the
  15 minute check.
- Reboot and update (emulator, 7 Dec): with the alarm armed in the background, `adb install -r` of the same APK kept
  it (same alarm, same due time), but `adb reboot` cleared it and nothing started the app, so no notice came.
  `PausedRearmReceiver` now takes `BOOT_COMPLETED` and `MY_PACKAGE_REPLACED` (`RECEIVE_BOOT_COMPLETED` in the
  manifest) and arms the 2 minute step when notifications are on and allowed (7cc0a0ea8, `rearmAfter` in `app/hub/PausedAlarm.kt`,
  `PausedAlarmTest`, failed first); the alarm then posts the notice through `alarmOp`. Run: boot completed 05:28:11,
  alarm armed 05:28:17, "Notifications paused" posted by 05:30:30. An update re-arms the 2 minute step too, since it
  kills the process.

### AND-12: the offline copy of a chat was written without a temp file and rename

- Status: `confirmed`, fixed e664878ee; unit test (`OfflineTest.diskKeepsTheLastCopyWhenAWriteStopsPartway`, failed first).
- Harm: `data loss`, bounded to the offline copy of one chat. `TranscriptDisk.save` wrote straight onto the chat's
  file, so a kill partway left truncated JSON; `load` then returned null and the chat opened empty without a server,
  the one case the file exists for.
- Frozen: no.
- Where: `net/Offline.kt` (`TranscriptDisk.save`).
- Fix: fixed. The copy is written to `<chat>.json.tmp` and renamed over the chat's file, as `CodexStore` does for the
  hub cache (frozen, so the helper is not shared).

### AND-13: every stream reconnect refetches settings, the workspace and the MCP groups

- Status: `confirmed`, fixed 7c635c9e8.
- Harm: `slow`. `onConnected(true)` ran on every reconnect, and the backoff is 1 to 15 s, so a link that keeps
  dropping refetched three routes every few seconds on top of the stream's own `init`.
- Frozen: no.
- Where: `app/hub/Hub.kt:322` to `:330`, `net/EventStream.kt:13`.
- Reproduce: on the emulator in read-only mode, `adb reverse` to a counting proxy in front of
  `scripts/audit/sandbox.sh`, then kill and restart the proxy ten times 6 s apart, which drops the stream each time.
- Measured: before, the ten reconnects made 80 refetch requests (10 each of `/api/settings`, `/api/mcp/groups` and
  the six workspace routes `/api/sessions`, `/api/sessions/pins`, `/api/sessions/seen`, `/api/repos`,
  `/api/worktrees`, `/api/questions/resolved`) beside the 10 `/api/events`; after, 16 (2 of each, about 32 s apart).
- Fix: `ReconnectRefresh` (`app/hub/ReconnectRefresh.kt`, injected clock, `ReconnectRefreshTest`) skips the three
  refreshes when the last one ran under 30 s ago; the first connect, Retry and a new server address always run them,
  and the outbox flushes on every connect.

## Checked and found sound

- Rotation and process death keep the open page and list position (measured above).
- The read-only flag reaches notification actions in a new process through the `EXTRA_READONLY` intent extra
  (`app/Notifier.kt:109`, `NoticeReceiver.kt:35`), so a read-only check cannot send Allow or Deny after process death.
- The outbox is written to preferences on every add and cancel, so queued prompts survive process death
  (`net/Offline.kt:87`); flush and add both run on the main dispatcher, so they do not race.
- The stream's reconnect generation guard (`net/EventStream.kt`, `StreamLink`) stops a cancelled loop's late "down"
  from marking a live app offline, and a default network change restarts the stream (`app/hub/Hub.kt:336`).
- The hub cache is written with a temp file and rename per table (`CodexStore.kt:233`), so a kill mid-write leaves the
  old copy.
