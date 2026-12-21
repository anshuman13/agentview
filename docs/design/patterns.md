# Content patterns

How a screen says it is empty, failed, loading or about to change something. Wording follows
[Voice and tone](voice.md); the components are EmptyState, LoadingBar, Skeleton, Progress, Confirm (a Dialog) and Toast.

## Empty states
- An empty list or pane shows one EmptyState line (`look="line"`): a sentence-case noun phrase with no period and at
  most one action ("New task", "Set up with Slack"). A whole empty view may use the centred form with a grey icon
  and one hint line.
- A block on a page with nothing in it is not rendered at all; only the page itself says it is empty.
- The empty state says what shows here and how it gets here, never how the feature works.
- The Board: an empty column shows the one-line "No cards" (none in a repo lane, so lanes stay short); an empty
  board shows the centred "No cards yet" with the hint "Cards are the work you plan, from an idea to done" and one
  action, Add a card (none in the phone's read-only mode).

```do
example: empty-one-line
```

```dont
example: empty-prose
```

## Errors
- An error says what failed and what state things are in, in one line: "Could not save the note. Your text is
  still here." It sits where the thing failed (the row meta, the field hint, the page's EmptyState), not in a dialog.
- A failed load offers one Retry action; a failed write keeps the user's input and offers Retry in the Toast.
- Never show raw codes, stack traces or "Something went wrong" alone.

```do
Could not load tasks. Retry
```

```dont
Error 500: fetch failed at /api/assistant/changes
```

## Loading
- A loading pane shows the 2px LoadingBar along its top, only after 150ms, so quick loads show nothing. Skeleton rows
  stand in only where the list's shape matters. There are no centred spinners. Inline loading in a row description
  ends in an ellipsis.
- A Spinner is only inline (a Button's `loading`, a row's state), never alone on a pane, and neutral grey, never the
  accent. Work with a known end shows Progress with its count ("3 of 4").

```do
example: skeleton-rows
```

```dont
example: spinner-alone
```

## Confirmations and undo
- Reversible actions (done, snooze, move, archive) act at once and show the one Toast with Undo for 5 s;
  only the latest action can be undone. They never ask first.
- Only actions that cannot be undone (delete for good, send, discard a draft) ask with Confirm: the title states the
  consequence and the button repeats the verb ("Delete"); focus starts on that button and Esc cancels.
- One Toast at a time, at the bottom; a new one replaces the old.

```do
example: undo-snack
```

```dont
example: confirm-reversible
```

## Validation
- Validate on submit. After a failed submit, a field is checked again on blur, and a field that is still invalid is
  checked as the user types, so the error goes away as soon as it is fixed.
- One error per field, in the field's hint (FieldFrame sets `aria-describedby`). Never a live region for field errors.

```do
Name is required (shown after Save)
```

```dont
Name is required (shown on the first keystroke)
```

## Saving
- Switch, SegmentedControl and a single Select save at once; there is no Save button for them.
- Text fields save on Enter or with an explicit Save. A form has one Save, enabled at rest; pressing it with invalid
  input shows the errors instead of doing nothing.
- A failed save keeps the input as typed and says so in one line with Retry (see Errors).

```do
One Save, enabled, at the end of the form
```

```dont
Save greyed out until every field is valid
```

## Toolbar actions
- A header or row shows at most 3 icon actions; the rest go in More (Toolbar does this). Pick the 3 most used, keep
  their order stable, and use existing codicons.

```do
Refresh, New, Filter, More
```

```dont
Refresh, New, Filter, Collapse, Sort, Settings
```

## Offline and degraded
- When the server connection drops, the status bar shows one "Reconnecting" item with the spinning loading icon in
  place of the turn state. After 5 s without the event stream the editor area shows an EmptyState with Retry:
  "The AgentView server is not running" naming the menu bar app when the server is on this Mac, "Can't reach <Mac>"
  otherwise (`web/src/app/shell/Unreachable.tsx`). In the desktop window, for a server on this Mac, a primary
  "Start server" button sits before Retry: it kickstarts the menu bar app's launchd job (`server_start` in
  `app/src-tauri/src/lib.rs`) and the hint then says it is starting, or that the job is not installed and
  `scripts/start.sh` installs it. It goes as soon as the stream is back. No Banner, no error fill, no dialog.
- Panes keep the last data they had. A count that cannot be known is hidden, never shown as 0.
- Core controls stay usable: a prompt sent while reconnecting goes to the outbox and is sent on reconnect.

## Step timeline
`<TurnSteps id hidden work live>` (`chat/transcript/timeline/Timeline.tsx`, `.tr-tl`, Android `TurnSteps` in
`chat/transcript/Timeline.kt` on `RailRow` in `ui/Data.kt`): a turn's tool steps and, on web, Claude's text between
them. Anatomy on web: one line per step, `--h-tree` plus 8px tall, on a 1px `--border` rail with a 7px dot (`--ok`,
`--err`, `--warn`, `--fg-faint` for text and unfinished steps, and `--hue-orange` with a still ring while running; no
animation), and the Tool calls icon on hover above the right end. A step's line is the tool name in `--fg-muted`, then
what it did in `--fg-strong`, then "N lines" and a chevron in `--fg-muted`; it opens in place to its detail. The phone
keeps a summary line with a twistie above the steps. Unlike TimelineRow it has no time column and no icon. Do: one line
per step, the command on open. Don't: a second line for the command, or a pulsing dot.
