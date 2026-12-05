# Page templates

Four shapes cover every page. A new page picks one and says which in its spec; web and Android follow the same
templates (see [Layout and grid](layout.md) for widths and the spacing rhythm). The live templates below are built
from the real components and captured by the e2e at desktop and phone width.

## List page
- Header: the page title and at most one action (New). Line Tabs under it when the list has two to five views
  (Open, Done); a search field under them when the list can pass 20 rows.
- Groups: a Section header with its count over a grouped list of Rows; 5 rows, then a "Show all N" quiet Button.
- Empty: one EmptyState instead of the groups; empty groups are not rendered.

```do
example: template-list
```

```dont
example: long-list
```

## Detail page
- Title, one meta line (time, place, people) and one primary action. Other actions sit in the More menu.
- Sections follow in a fixed order, each a Section header over rows; detail that is not the job of the page is one
  row that opens its own page.

```do
example: template-detail
```

```dont
example: many-primaries
```

## Settings page
- Title, then groups of title and value rows; the value is the meta ("Away", "Off"). A row opens its editor
  (a sheet or a pushed page); only a plain on or off is set in place.
- No explanatory prose on the page; the info button holds it.

```do
example: template-settings
```

```dont
example: settings-prose
```

## Sheet
- A handle, a title with Back, the body (rows or one form) and one primary action at the bottom.
- Esc, the scrim, the back gesture and Back close it, and focus returns to what opened it. Above 900px a sheet is a
  centred dialog.

```do
example: template-sheet
```

```dont
example: sheet-many-actions
```
