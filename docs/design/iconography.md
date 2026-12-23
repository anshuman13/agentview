# Iconography

## Two sets
- Glyphs are codicons, except the names in `shared/text/lineIcons.ts` (add, search, sidebar, terminal, globe, folder,
  more, mic, arrow-up, stop, copy, refresh, close, menu): Claude Code's thin outline icons as SVG paths in a 20 x 20
  box with a 1.5 px stroke. The phone's `AvIcon` reads both sets from the generated `Codicons.kt`
  (`./gradlew generateIcons`); the desktop draws its icons by the same names (`theme/icons.rs`). The phone draws line icons through an 18-unit viewport (their ink spans 2.75
  to 17.25 of the 20-unit box), so a line icon's ink is as large as a codicon's at the same size.
- Icons are muted at rest and take the colour of the control when it acts.
- File and folder icons in file trees and lists are the exception: coloured in the file-icons theme's palette (`theme/file_icon.rs`).

## Sizes
- Desktop: 16px in rows, buttons and menus, 14px in the composer's buttons and inline in text, 21px of ink in the activity bar (a 24px box, or 21px for a glyph that fills its box).
  A Mordin row may lead with a small tinted tile (`kit::tile`).
- Phone: 24dp as standard (IconBtn, nav, FAB, row leading, search, menu items), 20 inline in text and 18 in chips
  and buttons.

## Icon-only buttons
- Every icon-only button has a label that says what it does.
- One icon means one action everywhere; a new action gets an icon from the table below or none.

```do
example: icon-labelled
```

```dont
example: icon-unlabelled
```

## Menus
A menu's items either all carry an icon or none do; a list of choices (times, people) carries none. The same action
has the same icon on both clients:

| Action | Icon | Action | Icon |
| --- | --- | --- | --- |
| Run now, Build | `play` | Delete, Drop | `trash` |
| Request changes | `request-changes` | Stop | `debug-stop` |
| Ask the agent, Review with fresh eyes | `sparkle` | Hold | `debug-pause` |
| Copy | `copy` | Snooze | `clock` |
| Rename, Edit | `edit` | Tomorrow, Next Monday | `calendar` |
| Open source, Open link | `link-external` | Move to | `arrow-swap` |
| Not mine | `circle-slash` | Open spec | `go-to-file` |

Memory is `lightbulb` in both apps. On the desktop, Back is `arrow-left` and More is `ellipsis`.

```do
Rename, Copy and Delete, each with its icon
```

```dont
Rename and Delete with an icon, Copy without one
```
