# Page templates

Four shapes cover every page. A new page picks one and says which in its spec; the Android app follows the same
shapes with its own sheets (see [Layout and grid](layout.md) for widths and the spacing rhythm). The live templates below are built
from the real components and captured by the e2e in both themes.

## List page
- Header: the page title and at most one action (New). Line Tabs under it when the list has two to five views
  (Open, Done); a search field under them when the list can pass 20 rows.
- Groups: a SectionHeader with its count over square, full-width ListRows; 5 rows, then "Show all N".
- Empty: one EmptyState instead of the groups; empty groups are not rendered.

```do
example: template-list
```

```dont
example: long-list
```

## Detail page
- Title, one meta line (time, place, people) and one primary action. Other actions sit in the More menu.
- Sections follow in a fixed order, each a SectionHeader over rows; detail that is not the job of the page is one
  row that opens its own page.

```do
example: template-detail
```

```dont
example: many-primaries
```

## Settings page
- Title, then groups of title and value rows; the value is the meta ("Away", "Off"). Choices with few short options are a
  SegmentedControl in the row; longer editors open in place or in a Dialog; a plain on or off is a Switch.
- No explanatory prose on the page; the info button holds it.

```do
example: template-settings
```

```dont
example: settings-prose
```

## Dialog page
- A centred Dialog (`bare` for a list): a title, the body (rows or one form) and one primary action at the end.
- Esc and the scrim close it, and focus returns to what opened it. There are no bottom sheets.

```do
example: template-sheet
```

```dont
example: sheet-many-actions
```
