# Colour usage

Colour carries meaning, never decoration. The values are on the Colour token page and in the Colour roles table of
[docs/design-system.md](../design-system.md#colour-roles).

## The accent
- The accent is ink: near-black in light, white in dark. It marks what you can act on and where you are: the one primary
  action of a page, focus, the open tab, the cursor and switches that are on. A link is in ink with an underline.
- Selected rows, chips that are on and selected text are grey.
- Never: red or pink on anything that has not failed, two filled primary buttons on a screen.

```do
example: one-primary
```

```dont
example: many-primaries
```

## Status
- `ok` is green for done, `warn` blue-grey for warnings and at risk, yellow (`needs`, `needsYou` on the phone) for what needs you, `err` red for failed, late or destructive. A status colour always appears next to a word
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
- Work blue and Personal violet are the only identity colours on tasks and lists.
- A profile is a dot next to its word in Mordin lists, and never in the chat.

## Agents and pages
- Agents and running work are grey (`agent`) everywhere, so colour is left for what needs you, is done or failed.
- Page and area icons are neutral on the phone: `fgMuted`, on a `sunken` tile in page headers and lists. Colour stays on
  state, Work and Personal, charts and file types.
- No state or interaction role is violet. Replies are `fg`, pure white in dark.

## Surfaces
- Two levels keep the panes apart: pages, the editor and the chat; and, darker, the sidebar, tab strips and the title,
  activity and status bars. The terminal, tool output and code blocks have their own panel tone, and
  menus and dialogs an overlay tone.
- Mordin pages put each group on a card, lighter than the page in dark and slightly darker in light, with hairline separators between the rows.
- Surfaces and list colours are solid, never see-through layers. Contrast targets are in
  [Accessibility](accessibility.md).
