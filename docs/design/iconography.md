# Iconography

## One set
- Icons come from Tilework, with the same names in both apps: codicons, and its own marks, hexagons and thin outline icons.
  A missing one is added there.
- Icons are muted at rest and take the colour of the control when it acts.
- File and folder icons in file trees and lists are the exception: coloured in the file-icons theme's palette (`theme::file_icon`).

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
