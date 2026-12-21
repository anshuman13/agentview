# Models and accounts

## Models

New chats start in Auto mode: Claude asks only before risky actions.

The model menu (web and phone) lists the newest version of each family, models without a version and the current
model; **Older models** ("7 more") shows the rest (`newestModels` in `shared/workspace/providers.ts`).

Any chat can ask Fable 5.1 about a hard problem. Each call needs your approval.

A Claude chat or subagent may not run a foreground Bash `sleep` over 5 seconds outside an `until`/`while`/`for` loop;
the call is refused with a hint to poll the real condition or use `run_in_background` (`server/src/agent/claude/sleepGuard.ts`).

**Effort** in the same menu (or the palette) sets how hard the model thinks, from low to max, per chat. New chats start at medium. The footer
pill shows the current level next to the model.

**OpenRouter** on web and Android runs new interactive chats in AgentView once you save a key and default
under Settings > Models. Search by ID, refresh the catalog, enter a manual ID or save favorites. The new chat
sheet shows billing, tool support and context for the selected ID. Confirm the model for this chat before Start.
Messages during a turn queue. Attachments, rewind, MCP management and unattended jobs are unavailable.
Builds run on tool-capable models: each task edits files, ticks its box and commits tracked changes after your
approval. The agent cannot run checks or create files. A model without tools is refused before the build starts.
Approvals apply once. Successful turns report tokens and dollar cost when available.

Legacy OpenRouter aliases and the SDK key remain separate in `~/.agentview/openrouter.json`. Existing SDK chats
keep their original route on resume and fork. The SDK cost is unavailable. Codex continues to show Plan.

The native settings endpoint `/api/openrouter/native` keeps a separate key, favorite IDs and default selection in
`~/.agentview/openrouter-private/settings.json` (0600). POST accepts partial updates. A null key removes it.
GET returns configured status and public model metadata cached for five minutes. Use `?refresh=1` to refresh.
A selection pairs an exact ID with explicit billing (`free`, `paid`, or `manual` to acknowledge possible charges
for an unverified chat-only ID). A removed catalog choice needs a new selection. Each request requires fresh
metadata. Free choices require a free route and zero prices for every listed charge. Offline results are display-only.

**Codex**: chats can run on the Codex CLI with a ChatGPT plan (`codex app-server`, one process per chat). Sign in once with
`codex login` on the Mac; until then Settings shows Codex as "Run codex login on this Mac" and the palette entry only says
so. Start one from the command palette (Chat: New Codex Chat) or the Provider section of the phone's new chat sheet. The
"New chats" select in Settings (Models on web, Providers on the phone) sets the provider a chat starts on when none is picked
(`defaultProvider` in settings.json); Fork chat and tries keep the parent's provider. The
model menu lists Codex's models and the effort menu only the levels the chosen model lists. The permission menu and Shift+Tab
offer the provider's own modes: Default (asks before every edit and command, network off), Auto (never asks, network on) and
Read only (only reads), with no Plan; Plan first on the new chat sheet starts in Read only. Default and Auto can also write the
repo's git folder, so commits work. Approval cards work as for Claude (Always allow lasts for the session). Commands, file changes
(shown as edits with diffs) and MCP calls appear as steps; Codex's plan fills the checklist and its reasoning summaries
show as thinking rows. /clear starts a new Codex thread and links the old one as a sub-chat, so /build runs task by task.
A message sent while a turn runs joins that turn (`turn/steer`) instead of stopping it, and pasted images go to Codex as
images. Fork from a reply and /subtask copy the thread (`thread/fork`, through the reply's turn). Add folder gives each later turn the folders as extra writable roots, saved per thread. The usage bar shows the plan's 5-hour and weekly windows; there is no cost. Rewind files puts back the files Codex changed with file edits (kept per prompt before each edit, in memory while the server runs); edits made by shell commands are not tracked, and the confirm says so. No stop task. Codex chats are listed with the sessions (marked Codex), reopen with their
transcript, and are kept in `~/.agentview/codex-chats.json`. Codex chats get the same AgentView tools as Claude ones
(status, wiki, data, chat search, report findings, run code, which asks before each run) from a stdio MCP server the host starts for the chat, and the same
instructions; the review buttons send a prompt that ends in report findings, and a plan change reaches the agent
mid-turn. Continue in terminal copies `codex resume <id>` (an OpenRouter chat has no such row). The MCP page of a Codex
chat probes the servers in `~/.codex/config.toml` (read through Codex's own `config/read`) plus `agentview`; Add, Disable and Log in
write that file through Codex (never the `agentview` entry), and the connector rows are the ChatGPT apps, with a toggle and a Sign in
link. Spawned Codex subagents show in the Agents pane, also after a reopen. Chat search, Sessions search and @chat mentions find
Codex chats too, and idle Codex chats get summaries. Every turn records its tokens, and the Usage page has a Codex section with the plan limits. A scheduled coding job can run on Codex: the job page offers the enabled
providers, and the job chat runs in Codex's own sandbox (worktree and temp folder writable, approval never, network only to the
allowed domains).

## Personal and work Claude accounts

`scripts/claude-alt.sh` sets up `~/.claude-alt` for a work Claude login and `scripts/claude-alt.sh 2` sets up `~/.claude-alt2` for a third
account, next to the personal one in `~/.claude`. Each shares settings, skills, plugins and chat history with `~/.claude` and keeps its own
login; log in once with `CLAUDE_CONFIG_DIR=<dir> claude` and `/login`. A new chat under the `personalRoot` folder starts on
Personal and any other folder on Work; a reopened chat goes back to the account it was last on. Every Ask Claude question opens a new
chat in its profile's own folder: work ones in `~/.agentview/codex-work`, so they get the Work account and the work wiki and data, and
personal ones in `~/.agentview/codex-personal`, which counts as personal (`ASK_DIRS` in `shared/workspace/workspace.ts`). When a turn ends on a usage limit, the chat moves to the next
logged-in account with usage left (the main account, then the second; the third is picked by hand only) and continues where it stopped, and new chats start
there until the limit resets. The composer menu shows the account (Account 1 to 3 unless `accountLabels` in `~/.agentview/settings.json` names them) and switches it by hand. The status bar ends in a usage strip
(`UsageStrip`, from `/api/usage` every 5 minutes): for the account the open chat runs on (none for an OpenRouter chat) its provider icon, a thin Meter (the
closer of the two limits, warning colour from 95%) and "42% 2h 48m · 59% 4d 6h" (5-hour then week, percent and time to
reset, `stripText`); the tooltip adds the even weekly pace (100/7 % a day) and the Spend block, and a click opens Usage. On Android the same line (`UsageLine` in `ops/UsageUi.kt`, account name as the Meter label) shows only the closer limit, "59% 4d 6h", with every limit in its long-press menu (`limitFacts`); it is the first row of Usage and sits at the top of the Sessions tab as "Account usage", read once per visit; a tap opens Usage. A switch restarts the Claude process, so Claude recreates the chat's scheduled jobs in the new one.
Only the CLI's own usage-limit notice (session, weekly or model, with a time or a date) or the SDK's refused rate limit event counts as a limit, so a reply that mentions a rate limit does not switch. Hub runs mark the account from the same event.
Before a new chat starts, a limit mark is checked against the account's live usage, at most every 5 minutes and
without sending a prompt. The mark is cleared when the 5-hour and weekly windows are under 100% and no per-model
weekly window is full; a failed check keeps it.

## Usage

Usage is a page (activity bar `graph`, `?page=usage`; on the phone in the More sheet after Travel) with one card per logged-in Claude account (and Codex), shown only by its display name: Personal (main), Work (alt) and Enterprise (alt2). One account shows at a time: a segmented control at the top (on the phone a row of chips) has one segment per account and the pick is remembered (web `localStorage` `agentview.usage.account`, Android prefs `usageAccount`; the first account by default); with a single account there is no control and its name heads the card. Organization names and ids are never read or shown, and accounts are never merged. The account shows one `ui` Meter per limit (5-hour, weekly, the per-model weekly windows when present, and for an account with only extra usage (Enterprise) the monthly credits as used of limit with the currency, or "off"), each with its percent and "resets in …" as the meta line; the bar turns warn from 90%. Under them "Last 7 days" is one `ui` LineChart of each local day's highest 5-hour and weekly percent (`dayPeaks`), and a plain "Tokens per day" row (no card on the phone, where the chart sits at the list inset) opens a page with the total per kind (input, output, cache write, cache read) as a KeyValueList and a plain BarChart of tokens per day, newest first. No chart is drawn in the feature code (`ops/Usage.tsx`, `ops/usageLogic.ts`; Android `ops/UsageUi.kt`, `ops/UsageLogic.kt`, where Back closes the tokens page); both derive the same values, checked against `shared/fixtures/usage.json`. On the phone TalkBack reads the bar chart as its period and the total per kind (`barsSummary`); each meter reads its percent.

The GPUI desktop app has a native Usage page (`desktop/app/src/ops/usage_page.rs`, `usageLogic.ts` ported with `usage.json`): the account buttons, the limit meters, the last 7 days as two line charts and the Tokens per day page; the picked account is not kept across launches.

The data comes from `GET /api/usage?days=30` (days 1 to 366), built by `usageReport` from the store `~/.agentview/usage.db` (`server/src/usage/`). The server fills it three ways: every 5 minutes, and once at start, it reads each logged-in account's live usage without a prompt and saves one sample (each window's percent and reset time, extra usage, and the raw answer), skipping an account whose read fails; every assistant message in a Claude chat or subagent stores its tokens, model, chat and account, keyed by the API message id so repeats are stored once (OpenRouter and Codex chats are not stored), and each call to the ask endpoint stores its tokens the same way under the account it ran on, with chat `ask:<caller>`, so asks count in that account's token totals; and on the first start a background job reads every transcript under `~/.claude/projects` once, one file at a time, taking the account from `chat-accounts.json` or, for an unknown chat, from its folder's profile (marked as guessed). Old samples are not pruned.
