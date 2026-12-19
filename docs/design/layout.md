# Layout and grid

## The workbench
- A 48px activity bar, the sidebar (`--sidebar-w`, resizable on a 4px sash), the editor area and a 22px status bar.
  In the desktop window a 35px title bar holds the traffic lights and is the drag region.
- Pane headers are 35px (`--h-header`) with an uppercase 11px title; the title bar, activity bar and status bar sit
  on `--surf-chrome`, the sidebar, tab bar and agents rail on `--surf-sidebar`, the editor, pages and chat on
  `--surf-bg`, the terminal and tool output on `--surf-panel`.
- There is no phone layout; the window is at least 800px wide.

## Min sizes and overflow
- Min sizes are tokens, read by `useResize.ts`: sidebar `--sidebar-min` 200px to `--sidebar-max` 640px, chat
  `--chat-min` 360px, the page beside them `--page-min` 360px.
- The page is the last pane to give up width. As the window narrows, the chat shrinks to its minimum first, then the
  sidebar to its minimum, until the page has `--page-fit` (440px). When the page would still be under `--page-min`
  the sidebar folds away (below 968px with a chat open) and the chat stays at its minimum: 1100px shows 252, 360 and
  440, 900px shows the chat at 360 and the page at 492. The saved widths stay as dragged and come back on a wider
  window; a drag keeps `--page-fit` for the page and never saves a width under a minimum.
- The Agents rail (300px) sits beside the chat inside the chat's pane while both fit; under `--chat-min` plus the rail
  (660px) it opens over the chat's right edge with `--shadow-md`, and its close button or Escape closes it, so the chat
  never drops under `--chat-min` (`.brief-row` container query in `brief.css`).
- Panes respond to their own width, not the window: a Pane is a size container, and a fold is a `@container` query
  on it. No `@media` width query in feature CSS.
- Text wraps by default. When a row or header runs out of room, its label and description wrap and it grows; the
  icon, counts, badges and actions are `flex: none`, stay inside the pane and sit on the first line. PageHeader and
  SectionHeader wrap their title the same way. Only a `OneLine` (and a ListRow `oneLine` in a windowed list) cuts,
  and it shows the full text on hover.

## Status bar
- Items are 22px tall (`--h-tree`) with `0 5px` padding (`--statusbar-item-pad`) and a 3px margin
  (`--statusbar-item-gap`). Workspace items (repo, turn state) sit on the left; contextual items (runs, usage,
  cache, notify, theme, Mac) on the right and drop first when the bar is too narrow.
- An item is one icon and short text, or one icon with a Tooltip. No custom colours; a warning or error fill only
  for a real failure the user must act on.

## Scroll areas
- A pane has one scroll area (Pane's body); its header stays outside it. No nested vertical scrollers.
- Scrollbars are `--scrollbar` (10px) wide and show their thumb only while the area is hovered or scrolling; the
  gutter keeps its width, so rows never move under it.

## Page widths and columns
- A reading page or settings page is at most `--page-w` (760px) wide; a side column or dialog is `--column-w`
  (420px); a lone field or small dialog is at most `--field-w` (360px). Values are on the Spacing and size token page.
- The page margin is `--list-pad` (16px). On a page, list rows bleed 8px past the column so their text lines up with
  the SectionHeader text. Chat messages and the composer share one centred column.

## The spacing rhythm
- Space is `--space-2|4|6|8|12|16|24`. Inside a control 4 to 8; between controls 4 or 8; page padding 16; between
  sections a SectionHeader, not extra space.
- Feature CSS writes px only as `1px`; anything else is a step or a `calc()` of steps.

```do
example: space-groups
```

```dont
example: boxed-groups
```

## Density
- Rows are at least 22px in trees (Source control, explorer, transcript boxes) and 28px in navigation lists (chats,
  builds, Codex, wiki, settings), and grow when their text wraps. Controls are 26px, 22px small. Menu items are 24px.
- A row is one flow: the label, then the dimmed description after it. Short text fits on one line; long text wraps
  rather than cuts.

## Folding
- A screen holds 5 to 7 rows before anything folds; a list shows 5 rows, then a "Show all N" ghost Button (`ShowAll`).
- Detail that is not the job of the page (activity, spend, logs) is one row that opens its own page.

```do
example: folded-list
```

```dont
example: long-list
```

## Row density
How much a list row may carry. The eye should find the one thing to do without reading.
- The label, then the description dimmed after it; both wrap. Keep the description short: draft or quoted text is
  shortened to a phrase when it is written, not shown in a separate box. The full text lives on the item's page.
- At most two visible actions per row, in the trailing slot: the primary (a small Button or an IconButton) and one
  More IconButton opening a Menu with the rest (Edit, Skip, History, Open thread).
  Destructive items go last in the Menu. A row never shows Edit as a button; editing happens on the page or
  inline after a tap on the text.
- Secondary content (history, a reason, earlier replies) is behind the Menu or on the page, not a per-row Fold.
- Batch actions ("Send all", "Copy list") go in the SectionHeader as its actions, not as a band above
  the rows. Two batch actions become a Menu on the header.
- A Badge per row at most one, for state only (To review, Failed, Needs review on a wiki page row, which has only the title, the badge and a More menu with Open and Archive). Badges are not labels for things the
  title already says.
- Jobs rows follow this: one badge (Running, Queued, Failed, Off, set by `jobState`), and a More menu with Run now, Edit,
  Disable or Enable, Delete. Meta is the schedule and next run only. No Run now button, no switch and no last-run line on the row.
- Tasks as built: a Tasks row is the title, a meta line (due, then at most one of Repeats, checklist count, High or
  Medium; no tags, none on done rows), the check as Done, a To review Badge on suggested tasks in the state slot (every row passes the slot, so titles line up) and one More Menu
  (Open, Snooze, Tomorrow, Move, Delete). A task the done check closed has the meta "Closed by Codex · <reason>" and an Evidence link in Done. A task the done check doubts has the meta "Maybe done · <reason>" with an Evidence link in its open row, in the same calm meta style (no badge, no warning color), and its task page has a secondary "Not done" Button beside Done. A day group is a SectionHeader over its rows; the round + is the only add control. The checklist is read and toggled on the task page.
- Meetings as built: a meeting row is the title with the profile dot, a meta line (time with the weekday beyond today,
  room, N people), at most one Badge (Live) in the state slot, which every row passes, and one More Menu (Open calendar, Notes). No avatars, tile or
  count badges; a transcript hit replaces the meta and wraps in full.

