# Accessibility

Targets are checked by tests, not just stated.

## Contrast
- Text and link colours (`--fg`, `--fg-muted`, `--accent-text`, `--link`, `--err`, `--ok`, `--warn`) reach 4.5:1 on
  every `--surf-*` surface in both themes, and `--fg` and `--fg-muted` also on every list colour (`--list-hover`,
  `--list-selected`, `--list-focus-selected`); the focus ring (`--focus`) reaches 3:1 on `--surf-bg`.
  `web/src/styles/contrast.test.ts` and `tokens.test.ts` check them in `tokens.css`.
- `--fg-faint` is an alias of `--fg-muted`; on Android `fgFaint` is for icons and disabled states only, never text.
- `--border-strong` (field outlines) is 2:1 in dark and 1.6:1 in light, below 3:1: a field is identified by its
  fill and label, never by its outline alone. The test keeps it from getting fainter.

```do
example: contrast-text
```

```dont
example: contrast-faint
```

## Focus
- Every control shows `--focus-ring` on `:focus-visible` only, never on mouse focus. Outset on Buttons
  and IconButtons; at -1px on rows, tabs and fields, which sit edge to edge.
- Dialogs, popovers and menus return focus to their trigger on close; Esc closes them. A Dialog opens with focus on itself (or on a field that takes autoFocus), so no first control shows a focus ring.
- Every list is a RowList: one tab stop (the selected row, else the first), arrows, Home, End and type-ahead. Menus,
  tabs, SegmentedControls and radio groups move the same way.
- A row's actions show on keyboard focus as well as hover, and its More menu also opens on right-click.
- A pointer-only target gets a key: the diff comment gutter (a `+` CodeMirror hides from assistive tech) is ⌥Enter on
  the caret's line, and its field returns focus to the diff on Enter or Esc.

## Targets
- The web app is for a pointer and keyboard: rows are 22 or 28px and controls 26px, and every row is one click target
  including its actions. The Android app keeps 48dp touch targets.
- Right-click is never the only route to an action: the same action sits in the row's More menu.

## Disabled
- A disabled control or row is drawn at `--disabled` (0.4) opacity, set by the `ui` part; feature CSS never sets its
  own opacity on a disabled state (the `css-opacity` enforce rule).
- Hide an action that cannot apply here (no Merge on a closed PR). Keep an action that can apply once something
  changes, disabled, with a Tooltip saying why ("Add a message to commit").

## Reduced motion
- Every transition and animation sits in `prefers-reduced-motion: no-preference` or under the global override in
  base.css. See [Motion](motion-usage.md).

## Labels and ARIA
- Every icon-only button has a `label`, used as its accessible name and its tooltip.
- Fields have a visible label or an `aria-label`; an error is linked with `aria-describedby` and sets `aria-invalid`.
- Status is a word, not only a colour; a Badge's reason is its `aria-label`.
- Roles such as `dialog`, `menu`, `tab` and `listbox` come from the `ui` components, never from feature code.

```do
example: icon-labelled
```

```dont
example: icon-unlabelled
```
