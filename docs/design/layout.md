# Layout and grid

## The workbench
- A 48px activity bar, the sidebar (`--sidebar-w`, resizable on a 4px sash), the editor area and a 22px status bar.
  In the desktop window a 35px title bar holds the traffic lights and is the drag region.
- Pane headers are 35px (`--h-header`) with an uppercase 11px title; the activity bar, sidebar, tab bar and agents
  rail sit on `--surf-sidebar`, the editor and pages on `--surf-bg`, the terminal and tool output on `--surf-panel`.
- Below 700px wide the sidebar folds away and only the activity bar stays. There is no phone layout.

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
- Rows are 22px in trees (Source control, explorer, transcript boxes) and 28px in navigation lists (chats, builds,
  Codex, wiki, settings). Controls are 26px, 22px small. Menu items are 24px.
- Rows are one line: label and dimmed description side by side. Two-line rows only where the text is the content
  (wiki claims, search hits).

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
- One line: the label, then the description dimmed beside it. Draft or quoted text in a row is cut short in the
  description, not shown in a separate box. The full text lives on the item's page.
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
  count badges; a transcript hit replaces the meta as a 2-line clamp.

