# Colour usage

Colour carries meaning, never decoration. The values are on the Colour token page and in the Colour roles table of
[docs/design-system.md](../design-system.md#colour-roles-eui-semantic-roles).

## The accent
- Blue `--accent` marks interaction only: focus, selection, links and the one primary action of a page.
- Selected rows, segments and chips are neutral `--selected`, not blue.
- Never: a blue heading, a blue icon that does not act, two filled primary buttons on a screen.

```do
example: one-primary
```

```dont
example: many-primaries
```

## Status
- `--ok` done, `--warn` at risk, `--err` failed, late or destructive. A status colour always appears next to a word
  or an icon, never alone.
- Soft tints are the role colour at 14% (`--warn-soft`) and hold a Badge or banner.
- Never: red for emphasis, green for a primary action.

```do
example: status-badges
```

```dont
example: colour-only
```

## Profiles
- Work blue (`--work`) and Personal magenta (`--personal`) are the only identity colours on tasks and lists.
- Work is a dot next to a "Work" label in Codex lists and never in the chat.

## Agents and areas
- Agents are teal (`--agent`), so they never read as a control.
- Codex areas have a hue (28 Nov 2026): tasks blue `--c-task`, meetings violet `--c-meeting`, wiki brown
  `--c-knowledge`, jobs teal `--c-job`, travel sky `--c-travel`, finance green `--c-finance`, each with a `-soft` wash.
  They mark area tiles and icons only, never text.
- Violet is the meeting hue and the syntax keyword hue; no state or interaction role is violet.

## Surfaces
- Page content on `--bg`; chrome behind content on `--surface`; menus, sheets and dialogs on `--raised`.
- Code and inputs sit on `--sunken` or `--field`. Contrast targets are in [Accessibility](accessibility.md).
