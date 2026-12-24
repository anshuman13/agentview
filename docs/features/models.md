# Models and accounts

## Models

New chats start in Auto mode: the agent asks only before risky actions. When a browser upload is refused because its
folder is not part of the chat, a card offers Add folder, which adds that folder and tells the agent to retry.

The model menu lists the newest version of each family, models without a version and the current model; the rest are under
More models (desktop) or Older models (phone) (`shared/fixtures/newest-models.json`).

Any chat can ask Fable 5.1 about a hard problem. Each call needs your approval.

A Claude chat or subagent may not run a foreground Bash `sleep` over 5 seconds outside an `until`/`while`/`for` loop;
the call is refused with a hint to poll the real condition or use `run_in_background` (`server/src/agent/claude/sleepGuard.ts`).

**Effort** in the same menu sets how hard the model thinks, from low to max, per chat. New chats start at medium. The composer
shows the current level next to the model.

**OpenRouter** runs new interactive chats in Mekk once you save a key and default under Settings > Models.
On the desktop: search by ID, refresh the catalog, enter a manual ID or save favorites.
On the phone, Settings > OpenRouter asks for the key and nothing else until one is saved. Then it lists models by name with
their maker and "paid" or "free": the one new chats use, the starred ones and the first model in OpenRouter's list of each of
five well-known makers (`chat/router/RouterLogic.kt`). A tap uses a model. One that is not free first shows its price for a million
tokens, or that the price is not known, and waits for Use it. A long press opens the model's sheet with its ID, context, price
and Star. Models for delayed jobs (`:batch`) show only when the search text has "batch". Replace key and Remove key are in the
page's menu. The New chat form and the Chat settings of an OpenRouter chat have the same lists for that chat only.
Messages during a turn queue. Attachments, rewind, MCP management and unattended jobs are unavailable.
Builds run on tool-capable models: each task edits files, ticks its box and commits tracked changes after your
approval. The agent cannot run checks or create files. A model without tools is refused before the build starts.
Approvals apply once. Successful turns report tokens and dollar cost when available.

Legacy OpenRouter aliases and the SDK key remain separate in `~/.mekk/openrouter.json`. Existing SDK chats
keep their original route on resume and fork. The SDK cost is unavailable. Codex continues to show Plan.

The native settings endpoint `/api/openrouter/native` keeps a separate key, favorite IDs and default selection in
`~/.mekk/openrouter-private/settings.json` (0600). POST accepts partial updates. A null key removes it.
GET returns configured status and public model metadata cached for five minutes. Use `?refresh=1` to refresh.
A selection pairs an exact ID with explicit billing (`free`, `paid`, or `manual` to acknowledge possible charges
for an unverified chat-only ID). A removed catalog choice needs a new selection. Each request requires fresh
metadata. Free choices require a free route and zero prices for every listed charge. Offline results are display-only.

**Codex**: chats can run on the Codex CLI with a ChatGPT plan (`codex app-server`, one process per chat). Sign in once from
the desktop app: Settings > Models > Codex has Sign in, which opens the ChatGPT page and shows the code to type there. A login that
was lost also has its row on Home (see [hub.md](hub.md)). Start one from the Provider row of the phone's New chat form, or on the desktop by making Codex the provider for new chats. The
"New chats" choice in Settings > Models sets the provider a chat starts on when none is picked
(`defaultProvider` in settings.json); Fork chat keeps the parent's provider. The
model menu lists Codex's models and the effort menu only the levels the chosen model lists. The permission menu
offers the provider's own modes: Default (asks before every edit and command, network off), Auto (never asks, network on) and
Read only (only reads), with no Plan; Plan first on the New chat form starts in Read only. Default and Auto can also write the
repo's git folder, so commits work. Approval cards work as for Claude (Always allow lasts for the session). Commands, file changes
(shown as edits with diffs) and MCP calls appear as steps; Codex's plan fills the checklist and its reasoning summaries
show as thinking rows. /clear starts a new Codex thread and links the old one as a sub-chat, so /build runs task by task.
A message sent while a turn runs joins that turn (`turn/steer`) instead of stopping it, and pasted images go to Codex as
images. Fork from a reply and /subtask copy the thread (`thread/fork`, through the reply's turn). Add folder gives each later turn the folders as extra writable roots, saved per thread. The usage bar shows the plan's 5-hour and weekly windows; there is no cost. Rewind files puts back the files Codex changed with file edits (kept per prompt before each edit, in memory while the server runs); edits made by shell commands are not tracked, and the confirm says so. No stop task. Codex chats are listed with the sessions (marked Codex), reopen with their
transcript, and are kept in `~/.mekk/codex-chats.json`. Codex chats get the same Mekk tools as Claude ones
(status, wiki, data, chat search, report findings, run code, which asks before each run) from a stdio MCP server the host starts for the chat, and the same
instructions; the review buttons send a prompt that ends in report findings, and a plan change reaches the agent
mid-turn. Continue in terminal copies `codex resume <id>` (an OpenRouter chat has no such row). The MCP page of a Codex
chat probes the servers in `~/.codex/config.toml` (read through Codex's own `config/read`) plus `agentview`; Add, Disable and Log in
write that file through Codex (never the `agentview` entry), and the connector rows are the ChatGPT apps, with a toggle and a Sign in
link. Spawned Codex subagents show in the phone's Running sheet, also after a reopen. Chat search, Sessions search and @chat mentions find
Codex chats too, and idle Codex chats get summaries. Every turn records its tokens, and the Usage page has a Codex section with the plan limits. A scheduled coding job can run on Codex: the job page offers the enabled
providers, and the job chat runs in Codex's own sandbox (worktree and temp folder writable, approval never, network only to the
allowed domains).

## Personal and work Claude accounts

`scripts/claude-alt.sh` sets up `~/.claude-alt` for a work Claude login and `scripts/claude-alt.sh 2` sets up `~/.claude-alt2` for a third
account, next to the personal one in `~/.claude`. Each shares settings, skills, plugins and chat history with `~/.claude` and keeps its own
login. Run the script before the first sign-in, then sign in under Settings > Models.

Settings > Models on the desktop lists the Claude accounts of the Mac the app is connected to, which it names. Each
shows the email and organisation it is signed in with, and Sign in, or Switch account when it is signed in. The link is
opened by hand, with Open page or Copy link, in the browser or private window that has that account, and the page's code is pasted
in the row, which then shows the account it got. Two that hold the same email and organisation both say "Same account as Work", and Home
has a Setup row for it.

On the phone, Settings > Accounts has a row per account with its email and how much of the week it has used, then ChatGPT and
OpenRouter. The organisation is in the row only when two accounts share an email. Only an account that is not signed in has a
button; a tap on another one shows its limits and Sign in as someone else. A sign-in is a page of its own ([hub.md](hub.md)).

The list is read when the page opens and after a sign-in (`GET /api/setup/accounts`). Emails are
shown in the apps only, never logged.

A new chat under the `personalRoot` folder starts on
Personal and any other folder on Work; a reopened chat goes back to the account it was last on. Every Ask the agent question opens a new
chat in its profile's own folder: work ones in `~/.mekk/codex-work`, so they get the Work account and the work wiki and data, and
personal ones in `~/.mekk/codex-personal`, which counts as personal (`ASK_DIRS` in `shared/workspace/workspace.ts`). When a turn ends on a usage limit, the chat moves to the next
logged-in account with usage left (the main account, then the second; the third is picked by hand only) and continues where it stopped, and new chats start
there until the limit resets. The phone's Chat settings show the account (Account 1 to 3 unless `accountLabels` in `~/.mekk/settings.json` names them) and switch it by hand, as does Account in the desktop's model menu; a chat that is working has to stop first. The desktop's status bar has a usage strip from `/api/usage` every 5 minutes for the open chat's account: "42% 2h 48m · 59% 4d 6h", the 5-hour then the weekly percent with the time to reset. The phone shows the fullest limit from 80% as one line on top of Sessions; a tap opens Usage. A switch restarts the Claude process, so Claude recreates the chat's scheduled jobs in the new one.
Only the CLI's own usage-limit notice (session, weekly or model, with a time or a date) or the SDK's refused rate limit event counts as a limit, so a reply that mentions a rate limit does not switch. Mordin runs mark the account from the same event.
Before a new chat starts, a limit mark is checked against the account's live usage, at most every 5 minutes and
without sending a prompt. The mark is cleared when the 5-hour and weekly windows are under 100% and no per-model
weekly window is full; a failed check keeps it.

## Usage

Usage shows one logged-in account at a time (Personal, Work and Enterprise for Claude, and Codex), by display name only; organization names and ids are never read or shown. It has one meter per limit (5-hour, weekly, the per-model weekly windows, or the monthly credits of an account with only extra usage) with the time to reset, warn from 90%. On the desktop a limit that will run out before its reset says when, such as "At this pace full at 18:40": its use so far goes on at the same rate, and the first tenth of a window says nothing yet (`full_at` in `ops/usage.rs`). Under them "Last 7 days" shows each day's highest 5-hour and weekly percent, on the desktop always from 0 to 100%. Tokens per day has the tokens per day and the total per kind: on the desktop it opens in place with the last seven days until Show all, on the phone it is a page. Both clients derive the same values, checked against `shared/fixtures/usage.json` (`desktop/app/src/ops/usage_page.rs`, Android `ops/UsageUi.kt`). The phone remembers the picked account and leaves out a limit that is off; the desktop does neither. A failed load on the desktop has Retry.

The data comes from `GET /api/usage?days=30` (days 1 to 366), built by `usageReport` from the store `~/.mekk/usage.db` (`server/src/usage/`). The server fills it three ways: every 5 minutes, and once at start, it reads each logged-in account's live usage without a prompt and saves one sample (each window's percent and reset time, extra usage, and the raw answer), skipping an account whose read fails; every assistant message in a Claude chat or subagent stores its tokens, model, chat and account, keyed by the API message id so repeats are stored once (OpenRouter and Codex chats are not stored), and each call to the ask endpoint stores its tokens the same way under the account it ran on, with chat `ask:<caller>`, so asks count in that account's token totals; and on the first start a background job reads every transcript under `~/.claude/projects` once, one file at a time, taking the account from `chat-accounts.json` or, for an unknown chat, from its folder's profile (marked as guessed). Old samples are not pruned.
