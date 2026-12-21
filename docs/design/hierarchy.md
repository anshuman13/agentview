# Hierarchy and typography

Four type sizes in the whole app plus the reading size, and two weights. Hierarchy comes from weight, case and space,
not from more sizes. The sizes are in the Type table of [docs/design-system.md](../design-system.md#type) and on the
Type token page.

## Which size where
- `--text-body` 13px: row labels, fields, menus, running UI text.
- `--text-small` 12px: descriptions, buttons, header lines under a title, tooltips, shortcuts.
- `--text-meta` 11px: SectionHeader labels (uppercase, 600), badges, field hints, chart axes.
- `--text-title` 16px 600: the one page or chat title. No hero sizes, no serif.
- `--text-reading` 15px on 21px: replies, messages and Markdown documents; code stays `--font-code`.

## Weight and space
- 400 for text, 600 for titles, SectionHeaders, field labels and badges. Nothing else.
- A row's description is the same line, dimmed; a group starts with a SectionHeader, not a bigger size.
- Feature CSS sets only these sizes (`styles/typeLadder.test.ts`).

```do
example: two-sizes
```

```dont
example: many-sizes
```

## Message chrome
- In a chat bubble only the message body uses `--text-reading`. Meta lines (queued, time, sender, state) are
  `--text-small` `--fg-muted`.
- Inline actions in a bubble are icon buttons at its end, never raw links or full-size buttons. A queued message is a
  dashed bubble with Delete, Edit and Send now icons.

```do
Dashed bubble: text, then trash, edit and arrow-up icons
```

```dont
Queued, Send now (15px reading size, raw link)
```

## Text colour
- Text is `--fg` or `--fg-muted`. Muted is for descriptions and meta, never for the only label of a control.
- Accent text (`--accent-text`, `--link`) only on things that act.

```do
example: muted-meta
```

```dont
example: muted-title
```
