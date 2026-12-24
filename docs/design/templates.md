# Page templates

Four shapes cover every page. A new page picks one and says which in its spec. Widths and the spacing rhythm are in
[Layout and grid](layout.md); the desktop pieces are in `theme/kit.rs`, the phone's in `nativeapp/ui/`.

## List page
- Header: the page title and at most one action (New), then at most one row of controls: the search field when the list can
  pass 20 rows, with one filter button at its right. The header stays while the rows scroll.
- Groups: a section label without a count over the rows; the first 7 rows, then "Show all N".
- Empty: one empty line instead of the groups; empty groups are not rendered.

```do
example: template-list
```

```dont
example: long-list
```

## Detail page
- Title, one meta line (time, place, people) and one primary action. Other actions are quiet, in the header or a menu.
- Sections follow in a fixed order, each a label over rows; detail that is not the job of the page is one
  row that opens its own page.

```do
example: template-detail
```

```dont
example: many-primaries
```

## Settings page
- Title, then groups of title and value rows; the value is the meta ("Away", "Off"). Choices with few short options are a
  segmented control in the row; longer editors open in place; a plain on or off is a switch.
- No explanatory prose on the page.

```do
example: template-settings
```

```dont
example: settings-prose
```

## Sheet or dialog
- A title, the body (rows or one form) and one primary action at the end.
- On the desktop a sheet sits on the right of its list and takes the whole page when that is narrow; Escape closes it. A
  Board task is a page of its own in both apps, since the board needs the width. On the phone a sheet is a bottom sheet, closed by Back, a drag or the scrim. A long form is a `FormSheet`: full height, no
  drag, its one button fixed above the keyboard, and it asks before it drops changes.

```do
example: template-sheet
```

```dont
example: sheet-many-actions
```
