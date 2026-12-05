# Principles

A desktop tool in the manner of VS Code's workbench: function first, little said, quiet solid chrome. Source
control is the reference screen (see [docs/design-system.md](../design-system.md#worked-example-source-control)).

## Calm
- Solid neutral greys, the system font for text and replies, the system monospace for code.
- No borders or boxes where a SectionHeader or space does the job; instant hover; short motion (see [Motion](motion-usage.md)).
- Content first: chrome is quiet grey; controls get louder only when they act or are selected.

```do
example: calm-row
```

```dont
example: loud-row
```

## One accent
- Blue `--accent` marks interaction: focus, selection, links, the one primary action.
- Agents are teal (`--agent`), so they never read as a control. Running work is blue `--accent-fill`.
- Profile marks and status colours follow [Colour usage](colour-usage.md).

```do
example: one-primary
```

```dont
example: many-primaries
```

## Function first
- One job per screen and one primary action. A page that does two things is two pages.
- Honest controls: a Switch only for on and off, a SegmentedControl only for a pick from 2 to 6 values, a
  TextField for text. No decorative chips, no counts that nobody acts on, no numbers in a meta line unless they are the
  value of the row.

## Say less
- A row is a short title and its current value as meta ("Away", "Off"; "Covers", "DMs and 3 channels").
- No sentences, no "how it works" prose and no hint paragraphs on the page; an explanation sits behind one info
  IconButton that opens a dialog, and a field's hint is its placeholder. Wording follows [Voice and tone](voice.md).

```do
Autopilot · Away
```

```dont
Autopilot is currently set to away mode, which means replies are drafted for you
```

## Space, not boxes
- Groups are separated by a SectionHeader, never by cards, nested panels, borders or dividers. Rows are square and
  run the full width of their list.
- Spacing stays on the `--space-*` scale. See [Layout and grid](layout.md).

```do
example: space-groups
```

```dont
example: boxed-groups
```

## Progressive disclosure
- A settings row shows title and value and opens its editor in place or in a dialog.
- Forms are never open by default. Lists show at most 5 rows, then "Show all N".
- Lagom: a screen holds 5 to 7 rows before anything folds. Related detail (activity, spend, logs) is one row
  that opens a page of its own.

## Hierarchy from weight and space
- Four type sizes in the whole app (11, 12, 13 and 16px, plus 15px reading); hierarchy comes from weight, case and
  space, not from more sizes.
  See [Hierarchy and typography](hierarchy.md).

## Dense and even
- 22px tree rows, 28px nav rows, 26px controls (22px small). One trailing slot per row shows the state at rest and
  the actions on hover, in the same place. AgentView is a desktop app; the Android app keeps its own touch sizes.
