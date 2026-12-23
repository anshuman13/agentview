# Accessibility

## Contrast
- Text, link and status colours reach 4.5:1 on the surfaces they are used on, in both themes. `bun run check`
  fails when a pair of [the colour source](../design-system.md#one-colour-source) misses it in either app. The desktop's Colour page shows each token in dark and light.
- Muted text is `fg_muted`. On the phone `fgFaint` is for icons and disabled states only, never text.
- A field is identified by its label or placeholder too, never by its outline alone.

```do
example: contrast-text
```

```dont
example: contrast-faint
```

## Focus and keyboard
- Opening a sheet, picker or search puts focus in its field; closing it gives focus back to the page.
- Escape closes a field, sheet or menu first, then goes back.
- Lists move with the arrows and open with Enter. The picked row scrolls into view. Letter keys of a list do nothing
  while a field has the focus.
- The row that has the keys shows a line in `focus` at its left edge, never a grey alone. It is gone once the mouse moves.
- Shortcuts are in [Keyboard](../features/keyboard.md).

## Targets
- Desktop rows are 22, 28 or 40px and controls 26px, and the whole row is the click target. The phone keeps 48dp touch
  targets.
- Hover, right-click and long press are never the only route to an action.

## Disabled
- Hide an action that cannot apply here (no Merge on a closed PR). Keep an action that can apply once something
  changes, drawn as off, without pointer or hover.

## Labels
- Every icon-only button has a name: its tooltip on the desktop, its content description on the phone.
- Status is a word, not only a colour.
- A field has a visible label or a placeholder that says what goes in it; an error sits under the field.

```do
example: icon-labelled
```

```dont
example: icon-unlabelled
```

## Reduced motion
- The desktop has no repeating animation. The phone follows Android's animator scale. See [Motion](motion-usage.md).
