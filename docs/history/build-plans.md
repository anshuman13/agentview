# Build plans

Build order, work plan and open points moved out of the current docs. Kept for history; the docs they came from describe what exists.

## Assistant ([assistant.md](../assistant.md))

1. Mini hub: database schema, sync API, launchd services, nightly backup (done)
2. NetBird identity instead of device keys (done)
3. Web UI bundled into the phone app; AgentView accepts the app's requests from NetBird peers (done)
4. Assistant pane in the web app on one data layer (local copy on the phone, the server on a Mac); remove the separate page (done)
5. Device list and reset of a lost phone copy
6. Scheduler on the mini: work Slack, Gmail and Calendar feeding Tasks (done); Linear not yet
7. Meeting notes and action items, facts and search (done, see [codex-wiki.md](../codex-wiki.md))
8. Share target and widget (pushes with Done and Snooze are done)
9. Personal profile collection

## Autopilot ([autopilot.md](../autopilot.md))

### Build order

1. **Send path and log.** A `replies` table (ask item id, channel, thread, text, tier, confidence, mode, sent_at,
   result url, approved_by: me or hub). A `send_reply` tool in the hub that posts through the work account's Slack
   connector as a thread reply, with `dry_run` in config so the first week only logs. Verify first that the connector
   exposes a send tool on the work account; if it does not, the fallback is a Slack app token in `slack.json` and a
   plain `chat.postMessage` call.
2. **Policy in the draft step.** Add tier, confidence and why to the draft prompt, pass the away window and backup
   name in, and store them on the item. The scan prompt already lists recent asks, so the no-second-reply rule is a
   lookup on `replies`.
3. **Approve from the phone.** The push for a new ask grows Send and Skip actions, and the ask card in Tasks under
   "Is this yours?" shows the draft with Send, Edit and Skip. Send calls `send_reply`; Skip clears the draft. Edit
   opens the draft in the composer and sends on save.
4. **FAQ.** `POST /slack/faq?channel=ai-help&days=90` reads the channel's threads and proposes one claim per answered
   question on a "Support FAQ" page for Review, keyed by permalink so a rerun adds nothing twice (`assistant/src/slack/faq.ts`).
   I approve them before the trip. `ask_context` already feeds live claims into drafts, so nothing else changes.
5. **Away mode.** The scan sends tier A and B as above, at most 10 replies an hour and 40 a day, and at the first
   scan from 17:00 writes the day's digest to `briefs` (kind `away`, `awayDigest`): what it answered, held, escalated
   and skipped, as the same JSON `rows`. One push a day with the counts. `POST /slack/people` proposes "who owns what" claims on a
   "Who does what" page from the hub's chat summaries and decisions of the last 30 days (`assistant/src/slack/people.ts`). Meetings in the window get a decline with the note only if I enable `"decline": true`.
6. **Dry run.** Run assist mode for a week before the trip. The run log shows how many drafts I sent unchanged, edited
   or skipped per tier. Tier A goes live in away mode only if 80% of its drafts went out unchanged.
7. **Day-to-day offload** (after the trip, same machinery):
   - Linear: a weekday 08:30 job that reads my assigned and mentioned issues, adds tasks for anything blocked on me,
     and drafts a comment per question asked of me, approved like a Slack draft
   - `ai-help`: tier A answers go out with one tap all year, so the FAQ keeps growing from what I send
   - Weekly update and standup already exist as presets; the digest from step 5 becomes the daily "while you were in
     meetings" card
   - PR review requests: a job that lists PRs waiting on me and adds a task with the diff summary, no auto-comment

### Open points

- Vacation dates and the backup person's name
- Whether replies go out as me with a marker, or whether a Slack app user for the assistant is worth the admin ask
- The tier C list: manager and named people
- Which channels count as public enough to answer in (default: the watched list minus `temp-*` and `tmp-*`)

## Codex wiki ([codex-wiki.md](../codex-wiki.md))

### Work plan

ALL DONE

Progress checklist:

- [x] 1. Write this design doc
- [x] 2. (removed) Preview page
- [x] 3. Data model: hub tables and column migration, client types
- [x] 4. Nav entries for Meetings and Wiki, view state module, routing in Codex
- [x] 5. Wiki index: overview card, sections of page cards (New page card moved to 9)
- [x] 6. Wiki index: Recently updated feed with contested filter, Ask the wiki composer
- [x] 7. Wiki page: header, headings, claim rows with sources, dates and anchors, On this page rail
- [x] 8. Contest and resolve, superseded claims, feed links to claims
- [x] 9. Wiki search and New page placeholder
- [x] 10. Meetings list
- [x] 11. Meeting page with notes, summary, decisions and action approve cards
- [x] 12. Client sync of pages, facts, meetings and actions (remote and phone local store)
- [x] 13. Polish: light theme, phone spacing, empty states, keyboard focus
- [x] 14. Update assistant.md and features.md

### Claim proposal steps

- [x] 15. Columns `state`, `replaces`, `added_by` and pages `state`; client types; proposed and rejected rows hidden from pages, feed and search
- [x] 16. Server hub helper and `wiki_search`, `wiki_page`
- [x] 17. `wiki_propose` with profile from the chat folder, and the prompt rules
- [x] 18. To review section with approve cards, nav count, Memory card, Claude chip
- [ ] 19. Check in Chrome: a chat proposes, I approve on desktop and on the phone
