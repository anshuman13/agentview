# Content patterns

How a screen says it is empty, failed, loading or about to change something. Wording follows
[Voice and tone](voice.md); the components are EmptyState, Skeleton, Loading, Spinner, Progress, Confirm (a Dialog) and Toast.

## Empty states
- An empty list or page shows one EmptyState: a grey icon, a sentence-case noun phrase with no period, at most one
  short hint line and at most one action ("New task", "Set up with Slack"). md for a whole view, sm inside a panel.
- A block on a page with nothing in it is not rendered at all; only the page itself says it is empty.
- The empty state says what shows here and how it gets here, never how the feature works.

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
- Lists show a Skeleton of the rows they wait for (4 by default); a whole page with no rows shape shows Loading with
  one line of text ("Loading tasks…"). Inline loading in a row meta ends in an ellipsis.
- A Spinner is never alone: it always has its line of text (Loading, or a Spinner sm beside a row meta), and it is
  neutral grey, never the accent. Work with a known end shows Progress with its count ("3 of 4").

```do
example: skeleton-rows
```

```dont
example: spinner-alone
```

## Confirmations and undo
- Reversible actions (done, snooze, move, archive, a swipe) act at once and show the one Toast with Undo for 5 s;
  only the latest action can be undone. They never ask first.
- Only actions that cannot be undone (delete for good, send, discard a draft) ask with Confirm: the title states the
  consequence and the button repeats the verb ("Delete"); focus starts on that button and Esc cancels.
- One Toast at a time, at the bottom above the tab bar; a new one replaces the old.

```do
example: undo-snack
```

```dont
example: confirm-reversible
```
