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
- Ink, near-black in light and white in dark, marks what you can act on and where you are: the one primary action, focus,
  the open tab, switches that are on. Links are underlined.
- Red is only for failed, late or destructive. Agents and running work are grey.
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

## Do not fill the page
- Show what the user has to see or act on now. Older, finished and explanatory things stay where they belong and are not
  repeated or counted here. Mordin brings something up when it matters.
- Before a design is shown, go over each part and take out what the user would not miss. Empty space is fine.
  `write_plan` refuses a new or changed drawing until its agent says what was taken out.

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
- A Mordin page puts each group in one card with hairlines between its rows. Never a card in a card, and never a card per row.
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
- 22px tree rows, 28px sidebar rows, 40px Mordin rows and 26px controls. One trailing slot per row shows the state at rest
  and the actions on hover, in the same place. The phone keeps its own touch sizes.
