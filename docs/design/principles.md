# Principles

The look to iterate towards: IKEA, Spotify and Nordic public-sector apps. Function first, little said, space
does the grouping. Applied page by page in the declutter work; the Autopilot page is the reference.

## Calm
- Neutral greys (Claude desktop look, 26 Nov 2026), Space Grotesk for text and replies, JetBrains Mono for code.
- No borders where spacing does the job; hover only under `(hover: hover)`; short motion (see [Motion](motion-usage.md)).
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
- Honest controls: a Switch only for on and off, Chips only for a pick from 2 to 5 values, a Field for
  text. No decorative chips, no counts that nobody acts on, no numbers in a meta line unless they are the
  value of the row.

## Say less
- A row is a short title and its current value as meta ("Away", "Off"; "Covers", "DMs and 3 channels").
- No sentences, no "how it works" prose and no hint paragraphs on the page; an explanation sits behind one info
  IconButton that opens a sheet, and a field's hint is its placeholder. Wording follows [Voice and tone](voice.md).

```do
Autopilot · Away
```

```dont
Autopilot is currently set to away mode, which means replies are drafted for you
```

## Space, not boxes
- Groups are separated by whitespace and one hairline, never nested panels or borders.
- Spacing stays on the `--sp-*` scale; the big gaps between groups are `--sp-6`. See [Layout and grid](layout.md).

```do
example: space-groups
```

```dont
example: boxed-groups
```

## Progressive disclosure
- A settings row shows title and value and opens its editor on tap (a sheet on the phone, inline on desktop).
- Forms are never open by default. Lists show at most 5 rows, then "Show all N".
- Lagom: a screen holds 5 to 7 rows before anything folds. Related detail (activity, spend, logs) is one row
  that opens a page of its own.

## Hierarchy from weight and space
- Two type sizes per screen (body and meta); hierarchy comes from weight and space, not from more sizes.
  See [Hierarchy and typography](hierarchy.md).

## Dense on desktop, roomy on touch
- 28 and 36px controls with a pointer, 44px on coarse pointers (48dp on Android). See [Accessibility](accessibility.md).
