# Hierarchy and typography

Two type sizes per screen, body and meta. Hierarchy comes from weight and space, not from more sizes.
The roles and their sizes are in the Type roles table of [docs/design-system.md](../design-system.md#type-roles-apple-ios-text-styles)
and on the Type token page.

## Which role where
- `body` for row titles in dense lists and running text; list row titles use `--row-title` (14px desktop, 15px phone).
- `subheadline` (meta) for the second line of a row, values, times and reasons.
- `headline` for a card or sheet title; `title` for the page title; `large-title` and `display` only on a hero.
- `label` for Chips, Badges and field labels; `section` for section labels, sentence case, no uppercase or tracking.
- `reading` for replies, messages and documents (app font); code stays mono.
- `input` for fields: 16px everywhere so iOS does not zoom.
- `caption` only for badges, nav labels and chart axes; reading text is never below 14px on touch.

## Two sizes per screen
- A screen uses body and meta, plus at most one title. A third reading size is a sign the page does two jobs.
- Weight separates a title from its meta; space (`--sp-6` between groups) separates groups.
- Feature CSS sets no font size: it picks a role.

```do
example: two-sizes
```

```dont
example: many-sizes
```

## Text colour
- Text is `--fg` or `--fg-muted`. Muted is for meta, never for the only label of a control.
- Accent text (`--accent-text`, `--link`) only on things that act.

```do
example: muted-meta
```

```dont
example: muted-title
```
