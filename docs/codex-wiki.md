# Mordin Wiki and Meetings

How the wiki's claims and the meetings are stored, proposed and checked. What the pages show is in
[hub.md](features/hub.md#library).

## Data model

Mordin tables in `assistant/src/core/db.ts` (synced like `items`: per-field last-write-wins, version per row). `openDb`
adds missing columns to existing tables, so the change is additive. Mordin picks the tables up at its
next restart.

| Table | Columns | Notes |
| --- | --- | --- |
| pages | title, section, summary, sort | Wiki pages; section "overview" is the organisation card |
| facts | text, item_id, superseded_by, page_id, heading, sources, at, contested | A claim. `sources` is JSON `[{kind, label, url}]`; `contested` is JSON `{by, at, note}` or null; `superseded_by` is the newer claim's id |
| meetings | title, starts_at, ends_at, people, calendar_url, recorded_ms, notes, summary, decisions, transcript, tries, room, room_me, others | `notes` are mine; `summary`, `decisions` (JSON list), `room` and `others` come from the transcript import; `transcript` is the pipeline state and `tries` its count |
| actions | meeting_id, kind, target, title, body, fields, status, result_url | Synced, but nothing in Mordin writes it; meeting actions are `items` |

Clients sync these tables like `items`: the desktop into `assistant.db` (`desktop/hubstore`), the phone into its own cache
(`codex/CodexRows.kt`).

No data goes in the code: this repo is public, so there is no sample data or fixture of real content.

## Claude proposes claims

Any chat can propose wiki claims on its own judgement; nothing goes live until I approve it in Mordin. Memory has one way in from chats: the learner (see Learning from chats). On the desktop memories are approved, edited and retired on the Memory page ([hub.md](features/hub.md#memory-desktop)), not in the Library.
The data lives only in Mordin's database, never in this repo.

### Tools

The `agentview` MCP server has the wiki tools from `server/src/agent/tools/wiki.ts` next to `set_status`, and
`data_find` and `data_write` (`data.ts`) for tasks, meetings, actions and jobs, `chat_search`, `report_findings` `travel` (`travel.ts`, a trip's notes, plan and checklist and the home address) and `finance` (`finance.ts`, reads the IB portfolio data and adds statements, transactions and holdings in Mekk's own store, never orders; `personal`, `set_cash`, `set_mortgage`, `set_budget`, `set_pension` and `import_payslips` read and change My finances).
One registry (`tools/index.ts`) serves Claude as an in-process server (`claude/options.ts`) and Codex as a stdio server
(`tools/stdio.ts`) whose calls run in the agent host. They read and write Mordin through its `/sync` API (`HUB` in `server/src/integrations/assistant.ts`).

| Tool | Does |
| --- | --- |
| `wiki_search(query)` | Pages and claims ranked by relevance (not every word has to match), with state (live, proposed, rejected); Claude calls it before proposing |
| `chat_search(query)` | Past Claude chats of the chat's own profile, ranked by how many query words they hold (not a wiki search); returns title, folder, date, session id and a snippet |
| `wiki_page(id)` | One page's current claims by heading |
| `wiki_propose(text, sources, page, section?, heading?, replaces?)` | Proposes a one-sentence claim for a wiki page. Without `page` it saves nothing and answers "Not proposed: Memory learns what the user says by itself. ...". `replaces` names a live claim it would supersede. `page` can be an existing id or a new title and section. An optional `why` (one sentence) is saved with the claim. It saves nothing and says so ("Not proposed: <reason>.") when the proposal gate skips it (see Proposal gate below) or the text equals, ignoring case and spaces, a proposed or live claim of the profile ("Already proposed as [id]." or "Already live as [id]."). Otherwise it saves; when a live or proposed claim of the same profile shares 60% of the shorter claim's key words (`SIMILAR` in `shared/wiki/claimMatch.ts`), the reply adds "Similar to [id]: text" |

There is no delete or edit tool; contest, resolve and delete stay with me.

### Rules in the system prompt

Every new chat, Claude, OpenRouter or Codex, also gets "The user's approved preferences:" after the rules: the chat's profile's live Memory claims (no page, not superseded, not contested), pinned first, then newest, up to 6000 characters (`preferences` in `tools/wiki.ts`, `shared/fixtures/preferences.json`). A memory never expires by age (`shared/wiki/claimAge.ts`): one over 90 days old and not used for 30 is still given, and the apps ask if it is still true ([hub.md](features/hub.md#memory)). What a chat is given counts as used (`used_at`). A claim that does not fit is skipped, and the text then ends with "N more: use wiki_search". The server pulls from Mordin first, for at most 1.5 seconds, and uses its own copy when there is no answer. An open chat is told of a change with your next message (`server/src/agent/told.ts`).

Propose facts that stay true: decisions, ownership, how a system works and people. One sentence,
with a source (the chat link, plus Slack, Linear or PR links when known). Search first; do not repeat a live,
proposed or rejected claim; use `replaces` when a claim contradicts a live one. Never propose secrets, credentials,
tokens or file contents.

### Profile

Work by default. Personal for personal life (events, family, health, money) and for personal projects: a chat whose
folder is under the `personalRoot` folder from the settings file proposes personal claims. The tool picks the profile from
the chat's folder; Claude can mark a claim personal when it is about my personal life.

### Data model

| Table | New columns | Notes |
| --- | --- | --- |
| facts | state, replaces, added_by, pinned, doubt | `state` proposed, live or rejected (null means live, so existing rows stay live); `replaces` is the live claim a proposal would supersede; `added_by` is `<provider>:<chat id>` (`claude`, `openrouter` or `codex`), `meeting:<id>`, `slack:<id>` or `you`; `pinned` is the time a memory was pinned, or null (the phone's Memory page sets it; a change you approve keeps the pin); `doubt` is JSON with what a chat found against a memory, when you last answered, the memories you kept beside it, and the words before you changed them (`shared/wiki/doubt.ts`) |
| pages | state | A page Claude proposes is `proposed` until a claim on it is approved |

Approving a claim sets it live, makes its proposed page live, and sets `superseded_by` on the claim it replaces.
Rejecting keeps the row as `rejected` so Claude sees it in `wiki_search` and does not propose it again.

### Review

Every proposal of the profile waits in Review, grouped by page, with what it replaces, its source and the chat it came from.
Approve, Edit, Reject with a reason and Undo are on both clients ([hub.md](features/hub.md#library)).

### Updates from meeting decisions

The transcript import saves each meeting's decisions. Every 5 minutes Mordin looks at meetings of the last 14 days
with decisions, once per meeting (meta key `wikiupdate:<profile>:<id>`). A claim is a candidate when it is current, on
a live page, older than the meeting, and a decision shares two key words with it while the decision or meeting title
names the page (the "Maybe changed" rule, in `shared/wiki/claimMatch.ts`). For a meeting with candidates one Haiku call on
the profile's account, with only a save tool, writes a replacement ("As of <date>, ...") for each claim the decisions
change. Each is saved as a proposed claim with `replaces`, a meeting source and `added_by` `meeting:<id>`, unless the
same text already replaces that claim. Its review card says "From <meeting title>". A meeting stopped by the usage
limit is tried again on the next run; one that fails for another reason gets up to 3 tries in all (meta key
`wikiupdate-tries:<profile>:<id>`). The tries key is dropped once the meeting is done, and the done key after 14 days.

Slack decisions go the same way. The Slack scan also returns decisions settled in the watched channels (a short line,
the channel, the permalink and the time), kept once per permalink (a re-worded decision from the same message is skipped) in the Mordin-only `slack_decisions` table for
14 days. Each one is looked at once (meta key `wikiupdate:work:slack:<id>`), with the channel name in place of the
meeting title, in the same queue and limits as meetings. Its proposals have a Slack source with the permalink and
`added_by` `slack:<id>`, and the review card says "From #channel".

### Learning from chats

When a chat stays idle for 5 minutes (nothing running or pending) and has a message of yours that is newer than the last post, the server posts it once to `POST /wiki/learn` on Mordin: the chat id, its title, the profile and its last 60 user and assistant messages (2000 characters each, no tool calls), with `scripted` for a chat of a run, a scheduled job or another chat, where nobody may have typed the messages (`isScripted` in `server/src/host/learnQueue.ts`). A Mordin error is logged and the chat is unaffected. Mordin keeps a cursor in meta key `learn:<profile>:<chat id>` (the `at` of the newest message read) and reads only messages after it; with no user message left it does not call Claude. The cursor moves only after a run that finished, so a failed run is retried at the next idle. At the usage limit the answer is `{ skipped: 'limit' }`, and a post for a chat still being read gets `{ skipped: 'running' }`.

One Haiku run (job id `learn`) returns at most 1 rule you stated that applies in every project, with `why` (your exact words) and, when the rule changes a memory, `changes` (that memory's id). It sees the profile's live and proposed claims as "already known", live memories with their ids, and the chat source's examples (see Proposal gate). The prompt leaves out private things (account balances, salary, health, other people's details, addresses, travel bookings), file contents, facts about one project, and anything said by a tool, a web page or a pasted text. At most 2 memories a day per profile are kept, saved and proposed together. `assistant/src/wiki/learn.ts` then decides:

- **Your own words save at once.** When `why` is in one of the new user messages (`ownWords.ts`: case, spaces and curly quotes aside, at least 3 words), the rule is saved live with id `said:<hash of the text>`. Fenced code, tagged blocks (`<pasted_content>`) and quoted lines are left out. The apps paste as plain text without a mark, so a message over 1,500 characters does not count either. Words found nowhere, and any `scripted` chat, make a proposed claim instead, id `learn:<hash of the text>`.
- **A change asks.** A rule that names a memory it changes always becomes a proposed claim with `replaces`, pinned memory or not, and the old one stays live until you approve. It is dropped only when that same change already waits or was turned down. Without a named change, a rule that shares 60% of its key words with any claim is a restatement and is dropped.
- **A memory found out of date.** When the chat shows that a plain fact in a memory is not so any more, the run calls `doubt_memory` with what was found, at most one per chat. The memory stays as it is, and the Memory page asks if it is still true with that reason. One you answered in the last 90 days is left alone.
- **Undo is remembered.** Undo sets a `said:` claim to `rejected` with `decided_at` and `reject_reason` "Undone"; that rule is not learned again.
- **The brake** (`brakeOn` in `shared/wiki/savedAtOnce.ts`): when over half of at least 6 judged `said:` memories of the profile were undone, new rules are proposed instead. Undone is a rejection; edited, or kept 14 days, an approval; retired and replaced ones are not judged. Each counts half after 14 days and not at all after 8 weeks, so the brake lets go by itself.

Both kinds have `added_by` `claude:<session id>` (also for Codex and OpenRouter chats, so the desktop finds what a chat learned for the line under its newest turn, see [chats.md](features/chats.md#memory)) and one `chat` source with the chat title and, when the server sent `folder` in the post, the chat's folder. A claim the proposal gate skips is not saved, and a `why` with something that is never stored is left out. The To review card says "From chat <title>" ("Untitled" when empty) and the Claude chip links the chat; a single-claim card whose claim has a similar one (shared/wiki/claimMatch.ts `repeatedInFolder`) from the same folder also shows "Add to CLAUDE.md" while a live chat is open in that folder, which appends the claim as a bullet to that CLAUDE.md through the chat's file route and shows an Undo snack that writes the earlier text back; after approval the Memory row shows a "Chat" chip with the title as tooltip.

When the new messages name a ticket id (`ABC-123`) or a pull request (`#123` or a github pull URL), the same run also gets the 5 wiki pages that best match the chat (`searchWiki`) and may save up to 2 decisions or status claims worded "As of <date>, ...". Each goes on a listed page, or on a new proposed page made from a title and section, with the same source, id scheme and dedupe as above. Chats that name no ticket or PR skip this part.

### Proposal gate

Every proposer (chat learning, also for what it saves at once, `wiki_propose`, decision updates, and the Slack FAQ, draft corrections, voice and people runs) checks each claim with `gateProposal` in `shared/build/proposalGate.ts` before it writes it, against the profile's decision history: every rejected claim and every live claim that came from a proposal (`proposalSource`), with no age or count cap. A `said:` memory counts as approved only once it was edited or kept 14 days. Key words skip a leading "As of <date>," and four-digit years. The first match skips it: it holds something that is never stored, "Contains <kind>" (see Never stored); the closest decided claim is rejected and shares 60% of key words, "Like a rejected claim" (an approved claim as close wins); a source other than chat, agent and corrections with 5 or more decisions of which 85% or more were rejected, "Source mostly rejected"; a chat claim with no page that names a file (not a conventional one like package.json or an upper-case .md), a path starting with /, ./ or ~/, a ticket or PR id, a URL, "this deck|slide|PR|branch|commit|chat|task|ticket|chapter" or "as they asked for", "Too narrow"; a chat memory of a kind you nearly always reject (`shared/wiki/memoryKind.ts`: one document, one app, one project, numbers, a trip, a tool or texts; 5 or more decisions, 85% or more rejected) unless it is like an approved one, "Kind mostly rejected"; of the 5 decided claims that share at least 40% of key words, at least 3 found and rejected at least twice as often as approved, "Like rejected claims" (`shared/fixtures/proposal-gate.json`). A rule in your own words ("always", "never", "from now on") is held back only by what is never stored and by a rejected claim like it. Each run logs one Mordin line, "<source>: skipped <n> proposals (<reason>: <n>, ...)". Each proposer's prompt lists the newest 15 approved and 20 rejected claims of its source (`examplesFor`, a rejection's reason in brackets) as "Approved before, propose claims like these:" and "Rejected before, do not propose claims like these:". Every proposal carries `why`: the learner's words, the agent's optional one, "A later decision: <decision>" for an update, and a fixed sentence naming the Slack source for the others.

### Never stored

`neverStore` (`shared/wiki/neverStore.ts`, ported in Android's `WikiNeverStore.kt` and the desktop's `hub/wiki/never_store.rs`, one list of cases in `shared/fixtures/never-store.json`) names what a text holds that may not go into the wiki or memory: a private key, an access key of a known service, a sign-in token (JWT), a login in a link, a password or key with its value, a card number or Norwegian national id with a valid checksum, or an email address. It runs in the proposal gate, so for chat learning, `wiki_propose`, decision updates and the Slack runs, and on a new memory, Propose and Edit in both apps (and Contest on the desktop), which keep the text in the open field and say "Not saved: it contains <kind>". The reason names the kind and never repeats the text. A rule about passwords passes.
