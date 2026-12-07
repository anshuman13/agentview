# Providers findings

Scope: how the server and hub notice and handle plan limits for Claude, Codex and OpenRouter, how a chat moves between
Claude accounts, how usage is sampled and stored, and the error text a user sees when a provider refuses. Read:
`server/src/agent/claude/accounts.ts`, `driver.ts`, `openrouter.ts`, `strategy.ts`, `usage.ts`,
`stream/messages.ts`, `stream/limitText.ts`, `stream/receipts.ts`, `server/src/agent/codex/usage.ts`, `stream.ts`,
`driver.ts`, `strategy.ts`, `binary.ts`, `server/src/session/usageLimit.ts`, `turn.ts`, `server/src/usage/*.ts`,
`assistant/src/core/claude.ts` and the hub callers of `isLimited`, plus the `SDKRateLimitInfo` type in the installed
`@anthropic-ai/claude-agent-sdk`. Done alone, by reading code; the one measurement ran the real `limitReset` on sample
notices in a scratch script under `/tmp/provaudit`, and the usage database was read with `sqlite3 -readonly`. Not
covered: `server/src/agent/claude/sessions` (frozen; its summaries call `stopOnOverage` and `verifyLimit` the same way
as the hub), the usage screens (`web/src/ops/Usage.tsx` and the Android usage screens are frozen) and the providers'
own servers.

The model the code implements: a Claude chat notices a limit from the CLI's one-line notice (an assistant message with
`error: 'rate_limit'`, parsed by `limitReset`) or from a `rate_limit_event` that reports extra usage. Either marks the
account in `~/.agentview/limits.json` until the reset, and the chat moves to the next logged-in account with usage
left unless the account was picked by hand. A mark is checked against live usage at most every 5 minutes and cleared
when every window is under 100%. Codex has one account: a `usageLimitExceeded` error ends the turn and names a reset
time. OpenRouter has no plan limits. Usage is sampled every 5 minutes per logged-in account into `usage.db`.

## Findings

### PROV-01: a weekly or model limit on Claude neither marks the account nor moves the chat

- Status: `confirmed` (the parser was run on sample notices; the event path read end to end), fixed 70e086448.
- Harm: `wrong result`. When the weekly window fills, the chat stops on the notice instead of continuing on the other
  account, new chats keep starting on the full account, and a queued message is sent into the same wall.
- Frozen: no.
- Where: `server/src/agent/claude/stream/limitText.ts:7` (the regex needs a clock time right after `resets`),
  `server/src/agent/claude/driver.ts:516` (`onRateLimit` acts only when the event reports extra usage),
  `server/src/agent/claude/stream/messages.ts:72`.
- Reproduce: `TZ=Europe/Oslo bun /tmp/provaudit/lt.ts` printed
  `"You've hit your weekly limit · resets Dec 9, 5pm (Europe/Oslo)" => null` and
  `"You've hit your Opus limit · resets Dec 9 at 5pm" => null`, while the session form
  `"... resets 1:50am (Europe/Oslo)"` parsed. The CLI prints a date once the reset is more than a day away. The SDK
  also sends a structured `rate_limit_event` with `status: 'rejected'` and `resetsAt` (unix seconds) for every limit
  type (`SDKRateLimitInfo` in `sdk.d.ts`), but `overageUntil` returns null for it unless `isUsingOverage` is set.
- Fix: in `overageUntil` (or a sibling `limitUntil`), also return `resetsAt * 1000` for `status: 'rejected'`, so the
  driver and every `stopOnOverage` caller mark the account from the event; keep the text parser as a fallback and teach
  it the `Mon D, Hpm` form. One commit, with unit cases for both.
- Fixed: `70e086448`, test first in `limitText.test.ts` and `accounts.test.ts`.

### PROV-02: hub runs never mark a plain Claude usage limit

- Status: `confirmed` (code path read end to end), fixed 70e086448.
- Harm: `wrong result`. After the 5-hour or weekly limit, every hub scan, wiki update and transcript run still starts
  on the full account and fails, and the hub's own `isLimited` skips (`assistant/src/wiki/learn.ts:238`,
  `assistant/src/wiki/wikiUpdates.ts:271`) only work if a server chat happened to mark the account first.
- Frozen: no (`assistant/src/core/claude.ts`; the hub job runner that calls it is frozen, the call site is not).
- Where: `assistant/src/core/claude.ts:188` calls only `stopOnOverage`; nothing in `assistant/src` calls
  `markLimited` or parses the notice. The comment at `server/src/agent/claude/accounts.ts:24` says the hub marks limits
  in the same file, which holds only for extra usage.
- Reproduce: `grep -rn "markLimited\|limitReset\|rate_limit" assistant/src` finds nothing; the only mark in `ask` is
  `stopOnOverage(account, r.value)`, which ignores a `rejected` event without extra usage (PROV-01).
- Fix: the same event helper as PROV-01, called in `ask` next to `stopOnOverage`, marks the account and throws
  `The Claude account is at its usage limit`. Fixing PROV-01 inside `stopOnOverage` fixes both in one commit.
- Fixed: `70e086448` (with PROV-01): the hub's `stopOnOverage` call now marks every limit, through `accounts.ts`; test first in `accounts.test.ts`.

### PROV-03: a Codex limit names the 5-hour reset when the weekly window is the one that is full

- Status: `confirmed` (code path read end to end, and the real function run), fixed 7040cb8e3.
- Harm: `wrong result`. The chat says the limit resets in a few hours when it resets in days, and a build run that
  waits for the reset retries too early.
- Frozen: no.
- Where: `server/src/agent/codex/usage.ts:26` (`limitUntil` sorts by percent, and the stable sort keeps the 5-hour
  window first when both read 100%; with no usage read yet it guesses five hours), called from
  `server/src/agent/codex/stream.ts:90`. The usage it reads can be 10 minutes old (`USAGE_EVERY`, `driver.ts:47`).
- Reproduce: `bun /tmp/provaudit/lu.ts` runs the real `limitUntil({ fiveHour: { pct: 100, resetsAt: t + 2h }, week: { pct: 100, resetsAt: t + 3d } })`
  and printed `2 hours`.
- Fix: among the windows at 100% take the latest reset (or the fullest otherwise), and refresh the rate limits before
  naming the reset. One commit, unit test on `limitUntil`.
- Fixed: `7040cb8e3`, test first in `server/src/agent/codex/approvals.test.ts`.

### PROV-04: a refused OpenRouter key tells the user to log in to their Claude account

- Status: `confirmed` (code path read end to end), fixed 5b0c2fe07.
- Harm: `cosmetic`: the message sends the user to `claude /login`, which does not help; the key in Settings is the
  thing to fix.
- Frozen: no.
- Where: `server/src/agent/claude/stream/messages.ts:74` builds `Logged out of the Main Claude account (...)` from
  `this.account()`, which stays `main` on OpenRouter (`server/src/agent/claude/driver.ts:117`).
- Reproduce: an OpenRouter chat with a revoked key gets an assistant message with `error: 'authentication_failed'`;
  the branch above runs with no provider check.
- Fix: fixed 5b0c2fe07. `Messages` gets no account on OpenRouter and then says `OpenRouter refused the key (...);
  check it in Settings`; `server/src/agent/claude/stream/messages.test.ts` covers both (the OpenRouter case failed
  first).

### PROV-05: the Claude limit notice's time zone is ignored

- Status: `confirmed` (measured with the same script), fixed f47d83d9a.
- Harm: `cosmetic`. The reset is read in the server's local zone, so a notice in another zone is off by the offset;
  the CLI runs on the same Mac, so this only shows when `TZ` differs between the CLI and the server.
- Frozen: no.
- Where: `server/src/agent/claude/stream/limitText.ts:11` (`nextClock` uses local time).
- Reproduce: `"... resets 11pm (America/New_York)"` parsed to `23:00` Oslo time.
- Fix: PROV-01 did not make `resetsAt` the main source, so `limitReset` now reads the trailing IANA zone with
  `Intl.DateTimeFormat` offsets and falls back to local time when the zone is missing or unknown.

### PROV-06: limits.json is rewritten by two processes without a lock, and each keeps its own copy

- Status: `confirmed`, fixed 6ed1362d2 and 18dcd897c; proven by two module instances on one limits folder: a mark cleared in one stayed in the other, and a
  mark written between the other's read and write was lost. Fixed in two parts: the stale copy and the file lock.
- Harm: `wrong result`. `markLimited` reads the file and writes it back; a mark the hub writes between the server's
  read and write is lost. The in-memory `limited` map in each process is the max with the file, so a mark the server
  clears stays in the hub until the hub runs its own `verifyLimit` (only `ask` calls it; `learn.ts` and
  `wikiUpdates.ts` check `isLimited` alone and skip work meanwhile).
- Frozen: no.
- Where: `server/src/agent/claude/accounts.ts:66`, `:73`, `:27`. Same shape as DS-04.
- Fix: write single keys with a file lock (or keep marks in the hub database), and drop the per-process map in favour
  of the file. Done without the lock: the in-memory mark is kept only when the file write failed, and each write
  rereads the file and changes one key. Then the lock: `saveLimit` holds `limits.json.lock` (the DS-04 `pidLock`)
  around the read and write, waits up to 500 ms (sync, as its callers are), and on timeout keeps the mark in memory as
  for a failed write.
- Fixed: 6ed1362d2 and 18dcd897c. a561b1ba6 checks it across two real processes: 2 x 50 marks, none kept in memory
  only, both in `limits.json`; no fix needed.

### PROV-07: usage samples are never pruned

- Status: `confirmed` (no `DELETE` in the store; row size measured read only), fixed f579d8d94.
- Harm: `slow`, low. Each sample keeps its full raw JSON; the live database averages 2.7 KB per sample, so one account
  adds about 0.8 MB a day and about 290 MB a year, read by every usage query.
- Frozen: no.
- Where: `server/src/usage/store.ts:82` (`saveSample`), `server/src/usage/sampler.ts:6` (every 5 minutes).
- Reproduce: `grep -n "DELETE\|prune" server/src/usage/store.ts` finds nothing;
  `sqlite3 -readonly ~/.agentview/usage.db "select count(*), avg(length(raw)) from samples"` gave `130|2746.8`.
- Fix: keep raw JSON for a week and windows rows for a year, pruned on start.
- Fixed f579d8d94: the sampler prunes once a day (raw JSON after 7 days, samples after a year, then `VACUUM`).
  Before and after, one account's year of 5-minute samples with 2.7 KB raw each, fresh `AGENTVIEW_LIMITS_DIR`, this
  Mac: 442.1 MB before, 20.3 MB after; the one-week usage query stays at 0.9 ms; the daily prune takes 61 ms. Command:
  `bun scripts/audit/usageYear.ts $PWD/server/src/usage/store.ts`, with and without `PRUNE=1` (run line in the file).

### PROV-08: failed Claude turns show the SDK's internal subtype

- Status: `confirmed` (code path read end to end), fixed b71f27e1f.
- Harm: `cosmetic`: the user reads `Turn ended: error_max_turns` or `Turn ended: error_during_execution` with no hint
  of what to do.
- Frozen: no.
- Where: `server/src/agent/claude/driver.ts:574`.
- Fix: fixed b71f27e1f. `turnEndText` says `Turn ended: it reached the turn limit`, `... the cost budget`, `... the
  Claude CLI failed` (or the format retries) and keeps the first error after it; an unknown subtype is shown as is.
  Tested in `server/src/agent/claude/driver.test.ts` (failed first).

### PROV-09: limit checks and usage samples depend on an experimental SDK method

- Status: `suspicion`.
- Harm: `wrong result` after an SDK update: `liveUsage` and the chat usage read call
  `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`. If it changes, `verifyLimit` silently keeps every mark
  until its reset (a failed check keeps the mark) and the sampler only logs.
- Frozen: no.
- Where: `server/src/agent/claude/accounts.ts:127`, `server/src/agent/claude/stream/queryInfo.ts:45`.
- Fix: guarded. `server/src/agent/claude/sdkUsage.test.ts` checks the method name against the SDK's `Query` type and
  on a real query object's prototype (a fake process stands in for the CLI), so an SDK update without it fails
  `bun run check`. It stays a suspicion about future SDKs; the test is its fix. TEST-05 (the session test stub lacks
  this method) is the same dependency.
- Fixed: guarded `82cca8bf3`: `sdkUsage.test.ts` fails `bun run check` if the SDK drops the method; no code change.

## Checked and found sound

- Account choice: `otherAccount` skips hand-picked accounts and accounts that are not logged in or are marked;
  `reopenAccount` returns a chat to its last account only while it has usage left (`accounts.ts:180`, `:202`).
- A pinned chat stays on its account at the limit, and a build run waits instead of switching (`usageLimit.ts:37`).
- A switch while a turn runs waits for the turn to end; an idle chat (a background agent reporting) switches at once
  and says so (`usageLimit.ts:22`).
- `verifyLimit` checks at most every 5 minutes per account, shares one check between callers, and does not clear a mark
  that changed while it ran (`accounts.ts:139`).
- The usage check has a 20 second limit and closes its CLI in `finally` (`accounts.ts:121`).
- Codex shares one rate limit read a minute across chats and drops a failed read so the next one retries
  (`codex/driver.ts:264`).
- The OpenRouter key is written with mode 0600 and shown masked (`openrouter.ts:52`, `:34`).
- The sampler reads one account at a time, and a failed read is logged and skipped (`usage/sampler.ts:9`).
