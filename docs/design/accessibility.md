# Accessibility

Targets are checked by tests, not just stated.

## Contrast
- Text and link colours (`--fg`, `--fg-muted`, `--accent-text`, `--link`, `--err`, `--ok`, `--warn`) reach 4.5:1 on
  `--bg`, `--surface` and `--raised` in both themes; the focus ring (`--focus`) reaches 3:1 on `--bg`.
  `web/src/styles/contrast.test.ts` checks them in `tokens.css`.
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
- Every control shows `--focus-ring` on `:focus-visible` only, never on mouse focus. Outset by `--focus-offset` on
  buttons, chips and fields; inset (`--focus-offset-inset`) on rows and menu items that sit edge to edge.
- Dialogs, sheets and menus return focus to their trigger on close; Esc closes them.
- Arrow keys, Home and End move through menus, tabs and radio groups; typing a letter jumps to the next item.

## Targets
- 44px touch targets on coarse pointers and at max-width 480px (`--touch`), 48dp on Android. IconButtons and Chips
  keep their painted size and get a hit-area layer.
- Long press is never the only route to an action: the same action sits in the row's More menu.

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
