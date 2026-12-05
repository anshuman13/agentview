# Layout and grid

## Page widths and columns
- A reading page or settings page is at most `--page-w` (760px) wide; a side column is `--column-w` (420px); a lone
  field is at most `--field-w` (360px). Values are on the Spacing and size token page.
- The screen margin is `--list-pad` on both sides (16dp on Android). Above 900px chat messages and the composer share
  one centred column of at most 90ch.
- One column below 900px; side panels become sheets or pushed pages.

## The spacing rhythm
- 2px unit: `--sp-N` = N x 2px. Inside a control `--sp-2` to `--sp-6`; between controls `--sp-4`; panel padding
  `--sp-8`; between groups `--sp-6` with one hairline; between sections `--sp-12`.
- Feature CSS uses the steps only, never a one-off value.

```do
example: space-groups
```

```dont
example: boxed-groups
```

## Desktop and touch density
- Dense on desktop: 28 and 36px controls (`--control-sm`, `--control-md`), 48px rows.
- Roomy on touch: 44px controls and rows on coarse pointers and at max-width 480px (`--control-lg`; 48dp on Android).

## Folding
- A screen holds 5 to 7 rows before anything folds; a list shows 5 rows, then a "Show all N" quiet Button.
- Detail that is not the job of the page (activity, spend, logs) is one row that opens its own page.

```do
example: folded-list
```

```dont
example: long-list
```

## Row density
How much a list row may carry. The eye should find the one thing to do without reading.
The phone behaviours below are summarised in [Phone](../features.md#phone).
- Up to two lines of title, two lines of meta. Draft or quoted text in a row is a 2-line clamp in meta type, not a
  separate box. The full text lives on the item's page.
- At most two visible actions per row: the primary (Button sm, the one accent if it is the page's primary
  action) and one IconButton sm "more" opening a Menu with the rest (Edit, Skip, History, Open thread).
  Destructive items go last in the Menu. A row never shows Edit as a button; editing happens on the page or
  inline after a tap on the text.
- Every Row, Section action and Chip has a 44px touch target at max-width 480px and on coarse pointers (`--touch`). Rows are 48px on desktop and at least 44px on touch; IconButtons and Chips keep their painted size and get a hit-area layer.
- Swipe actions: a Row swipe that completes, snoozes, moves or deletes shows the one snack with Undo for 5 s (`showSnack` with an undo, never a bare write); only the latest swipe can be undone. A swipe action added to a Row ships with its Undo.
- Long press menu: phone widths only (max-width 480px), touch only. Holding a row 500ms with under 10px of movement
  gives a haptic tap and opens the row's More menu as the bottom sheet; the click after release is swallowed. Only rows
  that have a More menu take it, and the kebab stays as the visible action. Exception: a chat row's long press renames the chat in place and does not open the menu.
- Haptics: `haptic('tap')` on a swipe action, a drag pick-up and a touch drop on a section, a long press and a pull refresh; `haptic('success')` on completing a task. In the phone app they go through the Tauri haptics plugin (tap is light impact, success is success notification) and fall back to `navigator.vibrate`; on the web and on desktop they do nothing where vibrate is missing. Reopening, kebab and button taps give none.
- Pull to refresh: phone widths only (max-width 900px), at the top of the scroll container, on Overview, Tasks and
  Meetings (Wiki and Jobs share the hook). The indicator is the floating `.as-ptr` spinner chip, not a Row. A pull
  starts after 10px of downward, mostly vertical movement and refreshes at 64px of finger travel; shorter settles
  back. No refresh on desktop.
- Edge swipe back: phone widths only (max-width 900px). A right swipe from within 20px of the left edge, at least 70px
  and mostly horizontal, closes the topmost open page or sheet like the Back button. It does nothing on a list, inside
  a Row swipe or on desktop. Off in the Android app (Tauri, Android 10 or later) where system gesture navigation handles
  the left edge.
- Keyboard inset: touch input at phone widths only (max-width 900px). `useKeyboardInset` writes the covered height of the
  visual viewport to `--kb-inset` on the root once it is at least 100px, so URL bar changes are ignored. The New task
  and date sheets pad their overlay by it and sit on top of the keyboard; the task page pads `.wk-scroll` and scrolls
  the focused title, notes or Reply draft field into view. Unset on desktop and with the keyboard closed.
- Secondary content (history, a reason, earlier replies) is behind the Menu or on the page, not a per-row Fold.
- Batch actions ("Send all", "Copy list") go in the Section header as its one action, not as a band above
  the rows. Two batch actions become a Menu on the header.
- A Badge per row at most one, for state only (To review, Failed, Needs review on a wiki page row, which has only the title, the badge and a More menu with Open and Archive). Badges are not labels for things the
  title already says.
- Jobs rows follow this: one badge (Running, Queued, Failed, Off, set by `jobState`), and a More menu with Run now, Edit,
  Disable or Enable, Delete (long press opens it on phones). Meta is the schedule and next run only. No Run now button, no switch and no last-run line on the row.
- On phones a list restores its scroll position when the user returns from an item page, keyed by route (list and profile filter), once per return. Tasks and Meetings.
- Tasks as built: a Tasks row is the title, a meta line (due, then at most one of Repeats, checklist count, High or
  Medium; no tags, none on done rows), the check as Done, a To review Badge on suggested tasks in the state slot (every row passes the slot, so titles line up) and one More Menu
  (Open, Snooze, Tomorrow, Move, Delete). A task the done check closed has the meta "Closed by Codex · <reason>" and an Evidence link in Done. A task the done check doubts has the meta "Maybe done · <reason>" with an Evidence link in its open row, in the same calm meta style (no badge, no warning color), and its task page has a gray "Not done" button beside Done. Title and meta wrap to 2 lines on the phone too. A touch hold on a web task row starts selection, so it does not open the menu. A day group is a Section header over one Grouped list; the round + is the only add control. The checklist is read and toggled on the task page.
- Meetings as built: a meeting row is the title with the profile dot, a meta line (time with the weekday beyond today,
  room, N people), at most one Badge (Live) in the state slot, which every row passes, and one More Menu on the web (Open calendar, Notes; the phone row has none). No avatars, tile or
  count badges; a transcript hit replaces the meta as a 2-line clamp.

