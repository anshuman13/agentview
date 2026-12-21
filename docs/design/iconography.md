# Iconography

## Two sets
- Glyphs are codicons, except the names in `shared/text/lineIcons.ts` (add, search, sidebar, terminal, globe, folder,
  more, mic, arrow-up, stop, copy, refresh, close, menu): Claude Code's thin outline icons as SVG paths in a 20 x 20
  box with a 1.5 px stroke. Web `Icon` draws them inline; Android `AvIcon` reads them from the generated
  `Codicons.lines` (`./gradlew generateIcons`). Android draws them through an 18-unit viewport (their ink spans 2.75
  to 17.25 of the 20-unit box), so a line icon's ink is as large as a codicon's at the same size.
- Icons are `--fg-muted` at rest and take the colour of the control when it acts.
- File and folder icons in file trees and lists are the exception: coloured in the file-icons theme's palette (`workspace/files/FileIcon.tsx`).

## Sizes
- Web: `--icon` 16px in rows, Buttons, IconButtons and menus, bare (never in a tile) with a 6px `--icon-gap` to the label in
  rows and section headers and 8px in Buttons and menus; a tree row puts a 16px `--twistie` column before it; 24px in the activity bar; `--icon-sm` 14px inline in text; `--icon-xl` 24px in a centred EmptyState.
- Android: 24dp as standard (IconBtn, nav, FAB, row leading, search, menu items), 20 inline in text and 18 in chips
  and buttons.

## Icon-only buttons
- Every icon-only button has a label (`IconButton label`), shown as its tooltip and read by screen readers.
- One icon means one action everywhere; a new action gets an icon from the table below or none.

```do
example: icon-labelled
```

```dont
example: icon-unlabelled
```

## Menus
A menu's items either all carry an icon or none do; a list of choices (times, people) carries none. The same action
has the same icon on web and Android:

| Action | Icon | Action | Icon |
| --- | --- | --- | --- |
| Run now, Build | `play` | Delete, Drop | `trash` |
| Request changes | `request-changes` | Stop | `debug-stop` |
| Ask Claude, Review with fresh eyes | `sparkle` | Hold | `debug-pause` |
| Copy | `copy` | Snooze | `clock` |
| Rename, Edit | `edit` | Tomorrow, Next Monday | `calendar` |
| Open source, Open link | `link-external` | Move to | `arrow-swap` |
| Not mine | `circle-slash` | Open spec | `go-to-file` |

```do
example: menu-icons-all
```

```dont
example: menu-icons-some
```
