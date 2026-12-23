# Principles

A desktop tool in the manner of VS Code's workbench, with a phone app beside it: function first, little said, quiet solid
chrome. Source Control is the reference for the workbench (see [docs/design-system.md](../design-system.md#worked-example-source-control)).

## Calm
- Near-black surfaces with white text in dark, Inter for text and replies, the system monospace for code.
- No borders or boxes where a label or space does the job; instant hover; short motion (see [Motion](motion-usage.md)).
- Content first: chrome is quiet grey; controls get louder only when they act or are selected.

```do
example: calm-row
```

```dont
example: loud-row
```

## One accent
- Pink marks what you can act on and where you are: focus, the open tab, links, switches that are on. The one primary
  action is filled with ink, near-black in light and white in dark. On the phone the open tab and a switch that is on
  are in the text colour.
- Agents are sky blue, so they never read as a control.
- Profile marks and status colours follow [Colour usage](colour-usage.md).

```do
example: one-primary
```

```dont
example: many-primaries
```

## Function first
- One job per screen and one primary action. A page that does two things is two pages.
- Honest controls: a switch only for on and off, a segmented control only for a pick from 2 to 6 values, a field for
  text. Only what acts has a hover. No decorative chips, no counts that nobody acts on, no numbers in a meta line unless they are the
  value of the row.

## Say less
- A row is a short title and its current value as meta ("Away", "Off"; "Covers", "DMs and 3 channels").
- No sentences, no "how it works" prose and no hint paragraphs on the page; a field's hint is its
  placeholder. Wording follows [Voice and tone](voice.md).

```do
Autopilot · Away
```

```dont
Autopilot is currently set to away mode, which means replies are drafted for you
```

## Space, not boxes
- Workbench groups are separated by a section label; rows are square and run the full width of their list.
- A hub page puts each group in one card with hairlines between its rows. Never a card in a card, and never a card per row.
- Spacing stays on the scale. See [Layout and grid](layout.md).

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
- Few type sizes; hierarchy comes from weight, case and space, not from more sizes.
  See [Hierarchy and typography](hierarchy.md).

## Dense and even
- 22px tree rows, 28px sidebar rows, 40px hub rows and 26px controls. One trailing slot per row shows the state at rest
  and the actions on hover, in the same place. The phone keeps its own touch sizes.
