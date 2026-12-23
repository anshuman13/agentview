# Layout and grid

## The window
- The desktop window has the activity bar, the sidebar (300px, at most 30% of the window), the page or editor,
  the chat, and a 22px status bar. It is at least 800 by 500px.
- The title, activity and status bars sit on the chrome surface, the sidebar and tab strips on the sidebar surface, pages
  and the chat on the page surface, and the terminal and tool output on the panel surface.
- In a window too narrow for the editor and the chat, the chat beside the editor is hidden.
- The phone has one column with a tab bar of pills (the tabs share one, Sessions has its own), a rail from 600dp, and pages in a centred column of at most 760dp.

## Narrow pages
- Text wraps by default. When a row or header runs out of room its text wraps and it grows; icons, counts and buttons
  keep their size and stay inside the page.
- A title bar puts its actions below the title. A sheet beside a list takes the whole page. A board or week view scrolls
  sideways.
- Every page works at 800 by 600.

## Scroll areas
- A pane has one scroll area, and its header stays outside it. No nested vertical scrollers.
- A detail page opens at its top, and going back returns the list to its place.

## Page widths
- A Mordin page is one centred column of at most 780px. A chat's messages and its composer share one centred column.
- An editor, a diff, the Board and the terminal use the full width.

## The spacing rhythm
- Space is 2, 4, 6, 8, 12, 16 or 24. Inside a control 4 to 8; between controls 4 or 8; a section's label is 8 above its
  body. The phone uses the 4dp grid.

```do
example: space-groups
```

```dont
example: boxed-groups
```

## Density
- Desktop rows are 22px in trees (Explorer, Source Control), 28px in the sidebar and 40px on Mordin pages, and grow when
  their text wraps. Controls are 26px.
- Phone rows are 56dp with a title and 72dp with meta, or 56dp with meta too on Mordin Home and in task lists.

## Screen space on the phone
- The content gets the screen: at most one fixed bar at the top and one at the bottom, and no banner, tip or empty section
  with a permanent row. Search and the one row of chips scroll away with the list.
- Tasks and Sessions show at least 8 rows on the first screen when they have them. Home shows less: at most three rows
  under Needs you and three under Today, each with one line to the rest.
- While you read down a chat its header is one low line and the Running line hides. A chat has no tab bar.
- Side margins are 16dp, and a card never sits inside another card.

## Folding
- A screen holds 5 to 7 rows before anything folds; a list shows its first rows, then "Show all N" or "N more". The
  phone says "Show N more", and its headings have no count.
- Detail that is not the job of the page (activity, spend, logs) is one row that opens its own page.

```do
example: folded-list
```

```dont
example: long-list
```

## Row density
How much a list row may carry. The eye should find the one thing to do without reading.
- The title, then one short muted line or description. Draft or quoted text is on the item's page.
- At most two visible actions per row. On the phone a row has only its ring: the rest is on a swipe, a long press and the
  item's own page. A menu there has at most six entries. Destructive items go last in the menu.
- Batch actions sit in the section's header, not as a band above the rows.
- At most one badge per row, for state only (To review, Failed, Running). A badge never repeats what the title says.
- A routine's row is its name, its schedule with the next run, and one badge. On the phone the badge is a word on the
  muted line, and the next run shows only when the schedule does not say it.
- A task's row is its check, its title and one meta line: the due time, then at most one of repeats, the checklist count,
  priority (desktop) or where it came from. Tags and the profile are not on the row.
- A meeting's row is its title and one meta line, with Live while it runs. On the phone the time is at its left,
  and the meeting that is on is the card on top, not a mark on a row. No avatars or count badges.
