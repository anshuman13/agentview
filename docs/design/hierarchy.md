# Hierarchy and typography

Few sizes. Hierarchy comes from weight, case and space first. The sizes are in the Type table of
[docs/design-system.md](../design-system.md#type) and on the Type token page; the phone has its own ladder under
[Phone](../design-system.md#phone-native-android).

## Which size where
- 14px: row labels, fields, menus, running text.
- 13px: descriptions, buttons, meta lines, shortcuts.
- 12px: section labels, badges, chart axes.
- 16px: the title of a workbench page or a chat.
- 28px medium: the title of a Mordin page, once.
- 14px: replies, messages and Markdown documents.

## Weight and space
- Regular for text, medium for titles, section labels and badges.
- A row's description is dimmed, not smaller by more than one step; a group starts with a section label, not a bigger size.
- Views take their sizes from the tokens.

```do
example: two-sizes
```

```dont
example: many-sizes
```

## Message chrome
- In a chat only the message body uses the reading size. Meta lines (queued, time, state) are small and muted.
- Actions on a message are small and sit at its end. A queued message sits above the box, has Send now, and says what it waits for only when it
  does not go by itself.

```do
Waiting until 14:00 · Send now (small, muted)
```

```dont
Queued, Send now (14px, as large as the message)
```

## Text colour
- Text is the primary or the muted colour. Muted is for descriptions and meta, never for the only label of a control.
- Accent text only on things that act.

```do
example: muted-meta
```

```dont
example: muted-title
```
