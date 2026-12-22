# Colour usage

Colour carries meaning, never decoration. The values are on the Colour token page and in the Colour roles table of
[docs/design-system.md](../design-system.md#colour-roles).

## The accent
- Blue marks interaction only: focus, the picked item, links and the one primary action of a page.
- Selected rows are neutral; only the selected row of the focused list and a chip that is on are accent-tinted.
- Never: a blue heading, a blue icon that does not act, two filled primary buttons on a screen.

```do
example: one-primary
```

```dont
example: many-primaries
```

## Status
- `ok` is done, `warn` at risk, `err` failed, late or destructive. A status colour always appears next to a word
  or an icon, never alone.
- A soft tint of a status colour holds a pill, badge or banner: 10% behind coloured text, 14% behind the icon of a tile.
  The phone uses the solid status containers instead.
- Never: red for emphasis, green for a primary action.

```do
example: status-badges
```

```dont
example: colour-only
```

## Profiles
- Work blue and Personal magenta are the only identity colours on tasks and lists.
- A profile is a dot next to its word in Codex lists, and never in the chat.

## Agents and pages
- Agents and running work are teal (`agent`) everywhere, so they never read as a control or as failed.
- Page and area icons are neutral on the phone: `fgMuted`, on a `sunken` tile in page headers and lists. Colour stays on
  state, Work and Personal, charts and file types.
- No state or interaction role is violet.

## Surfaces
- Three levels keep the panes apart: pages, the editor and the chat; the sidebar and tab strips; and the title, activity
  and status bars, the darkest in both themes. The terminal, tool output and code blocks have their own panel tone, and
  menus and dialogs an overlay tone.
- Hub pages put each group on a card, slightly off the page colour, with hairline separators between the rows.
- Surfaces and list colours are solid, never see-through layers. Contrast targets are in
  [Accessibility](accessibility.md).
