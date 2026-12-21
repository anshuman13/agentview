| ⌃- | Go Back |
| ⌃⇧- | Go Forward |
# Keyboard

## Shortcuts

⌘ on a Mac, Ctrl elsewhere. Letter shortcuts stay out of the way of text fields. Closing a task page, an inline editor
or a page puts focus back on what opened it.

| Key | Action |
| --- | --- |
| ⌘O | Start a chat in a repo |
| ⌘F | Find in the chat, or search in Codex |
| ⌘; | Ask in a side chat beside this one |
| ⌘P | Open a file |
| ⇧⌘P or F1 | Command palette (one quick input at a time: opening it closes Open a file and the repo picker, and they close it) |
| ⌘B | Toggle the sidebar |
| ⌥⌘B | Toggle the task box |
| ⌘J | Toggle the terminal |
| ⌘N | New untitled file in the editor |
| ⇧⌘S | Save the shown file under another path (Save As) |
| ⌘W | Close the shown file tab |
| ⇧⌘T | Reopen the last closed file |
| ⌘\ | Split the editor into two groups |
| ⌘1 / ⌘2 | Focus the left or right editor group |
| ⌃⌘← / ⌃⌘→ | Move the shown file tab into the left or right editor group (splits first with one group) |
| ⌥⌘← / ⌥⌘→, ⇧⌘[ / ⇧⌘] or ⌃⇧Tab / ⌃Tab | Previous or next file tab |
| ⌘, | Open Settings with the search focused |
| ⌘I | Focus the assistant |
| ? | Show the keyboard shortcuts (outside text fields) |
| ⌘K ⌘S | Open Keyboard Shortcuts: see and change the editor and workbench keys (Settings) |
| ⌘K | Clear the terminal |
| ⇧⌘Space | Show the desktop app with the composer focused (desktop app only) |
| Enter | Send; Shift+Enter for a new line |
| Tab | Accept the suggested command or the ghost text (a Tab chip follows the ghost text on a keyboard device) |
| Shift+Tab | Cycle the permission mode |
| ⇧⌘I | Choose the model |
| ⇧⌘M | Choose the permission mode (in the editor: toggle the Problems panel) |
| ⇧⌘E | Choose the effort |
| ↑ / ↓ | Step through sent prompts when the box is empty |
| Esc | Close a popup or clear a filter |
| y / n / a | Allow, deny or always allow the top permission card |
| 1-9 | Pick an answer on the top question card |
| ⌘Enter | Commit in Source Control |
| ⌥Enter | Comment on the caret's line in a diff (unified, or the changed side in split view); Enter stages it, Esc closes it, focus goes back to the diff |
| j / k or arrows | Move between chat rows in Sessions (stops at the ends; with nothing focused j or k focuses the first row unless Tasks is showing); Enter opens |
| ⇧⌘] / ⇧⌘[ | Next or previous open chat (Sessions view), wraps |
| ⌥⇧↓ / ⌥⇧↑ | Next or previous unread open chat (Done or Needs you) |
| j / k | Move between tasks in Tasks; Enter or Space opens, Esc closes, x done (or back to open on a done task), s snooze, Delete removes |
| n | New task for today (opens Tasks from Overview or other Codex pages) |
| / | Search tasks (on Tasks) |

The palette's Keyboard shortcuts command shows the same list. A search field at its top filters the rows by label or key as you type (Ctrl+Shift+I finds ⇧⌘I off a Mac); Esc clears it, a second Esc closes the list.

The GPUI desktop app binds ⇧⌘P and F1 (palette: every sidebar page, Go to File, Find in Files, Toggle Terminal,
Focus Composer, Open Settings and each chat), ⌘P, ⇧⌘F, ⌘J, ⌘, and ⇧⌘Space, plus each page's own keys; the other
rows above are web only so far. One picker is open at a time: another of these keys, or a click outside, closes the
palette or the file switcher. Up and Down in the Codex sidebar move through its pages. In Sessions they
move over the chats shown and Enter opens one. In the chat box Enter sends or queues, ⌘Enter stops the turn and sends.

## Editor

In an editable file (`web/src/workspace/editor/keymap.ts`; each row is also an `Editor:` palette command). These are
the defaults; ⌘K ⌘S opens Keyboard Shortcuts, which lists the keys in use and changes them (see editor.md). Find, Find
Next, Find Previous and Go to Line also work in the read-only diff. In the find widget: Enter and ⇧Enter step through
matches, ⌥⌘C, ⌥⌘W and ⌥⌘R toggle Match Case, Whole Word and Regex, ⌥⌘L Find in Selection, ⌥⌘P Preserve Case, ↑
and ↓ step through the last 20 queries, ⌘Enter in the replace field replaces all, Esc closes. ⌘F2 takes the word at
the caret when nothing is selected; ⌥Z toggles wrap for the shown file, also when the Word wrap setting is off.
⌘G and ⇧⌘G also find next and previous with the widget closed.
Rows with `-` have no key in VS Code either and run from the palette. Each text transform is one undo step and works on every cursor; Sort and Delete Duplicate Lines with one empty cursor apply to the whole file.

| Key | Action |
| --- | --- |
| ⌘D | Add Selection To Next Find Match |
| ⇧⌘L | Select All Occurrences |
| ⌘F2 | Change All Occurrences |
| ⌘K ⌘D | Move Last Selection to Next Find Match |
| ⌥⇧I | Add Cursors to Line Ends |
| ⌥⌘↑ | Add Cursor Above |
| ⌥⌘↓ | Add Cursor Below |
| ⌥↑ | Move Line Up |
| ⌥↓ | Move Line Down |
| ⌥⇧↑ | Copy Line Up |
| ⌥⇧↓ | Copy Line Down |
| ⇧⌘K | Delete Line |
| ⌘/ | Toggle Line Comment |
| ⌘K ⌘C | Add Line Comment |
| ⌘K ⌘U | Remove Line Comment |
| ⌥⇧A | Toggle Block Comment |
| ⌘L | Expand Line Selection |
| ⌘] | Indent Line |
| ⌘[ | Outdent Line |
| ⌘↩ | Insert Line Below |
| ⇧⌘↩ | Insert Line Above |
| ⌥⌘[ | Fold |
| ⌥⌘] | Unfold |
| ⌘K ⌘0 | Fold All |
| ⌘K ⌘J | Unfold All |
| ⌘K ⌘[ | Fold Recursively |
| ⌘K ⌘] | Unfold Recursively |
| ⌘K ⌘L | Toggle Fold |
| ⌘K ⌘1 | Fold Level 1 |
| ⌘K ⌘2 | Fold Level 2 |
| ⌘K ⌘3 | Fold Level 3 |
| ⌘K ⌘4 | Fold Level 4 |
| ⌘K ⌘5 | Fold Level 5 |
| ⌘K ⌘6 | Fold Level 6 |
| ⌘K ⌘7 | Fold Level 7 |
| ⌘K ⌘/ | Fold All Block Comments |
| ⌘K ⌘I | Show Hover |
| ⌥⇧F | Format Document |
| ⌘K ⌘F | Format Selection |
| - | Format Document With... |
| - | Configure Default Formatter... |
| ⌥⌘S | Save All |
| ⌃⇧⌘→ | Expand Selection |
| ⌃⇧⌘← | Shrink Selection |
| ⇧⌘\ | Go to Bracket |
| ⌘K ⌘X | Trim Trailing Whitespace |
| ⌘K M | Change Language Mode |
| ⌘K ↩ | Keep Editor |
| ⌘K V | Markdown: Open Preview to the Side |
| ⌥Z | Toggle Word Wrap |
| ⌃J | Join Lines |
| - | Change End of Line Sequence |
| - | Change File Encoding |
| - | Sort Lines Ascending |
| - | Sort Lines Descending |
| - | Delete Duplicate Lines |
| - | Transform to Uppercase |
| - | Transform to Lowercase |
| - | Transform to Title Case |
| - | Duplicate Selection |
| ⌘F | Find |
| ⌥⌘F | Replace |
| F3 | Find Next |
| ⇧F3 | Find Previous |
| ⌃G | Go to Line/Column... |
| ⌘E | Use Selection for Find |
| ⌥⌘L | Toggle Find in Selection |

With a file shown also: ⇧⌘O Go to Symbol in Editor and ⌘T Go to Symbol in Workspace (the ⌘P switcher with `@` or
`#`; `:` there goes to a line).

In a file with a HEAD version also: ⌥F5 Go to Next Change and ⇧⌥F5 Go to Previous Change.

In a diff view: F7 Go to Next Difference and ⇧F7 Go to Previous Difference, also ⌥F5 and ⇧⌥F5 there.

With a file shown, palette only (no key, as in VS Code): File: Revert File, File: Compare with Saved and File:
Compare Active File With...

In a TypeScript or JavaScript file also: ⌃Space Trigger Suggest, F12 or ⌘-click Go to Definition, ⇧F12 Peek
References, ⇧⌥F12 Find All References (panel), ⇧⌥H Show Call Hierarchy, ⌘F12 Go to Implementations, ⌥F12 Peek Definition, F2 Rename Symbol, ⌘. Quick Fix, ⌃⇧R Refactor..., ⇧⌥O Organize Imports, ⇧⌘Space Trigger Parameter Hints, F8 / ⇧F8 Go to Next / Previous Problem across open files, ⇧⌘M Toggle Problems (each also an `Editor:`
palette command, with Go to Type Definition). Unbound palette commands: TypeScript: Go to Source Definition, Find File
References, Restart TS Server, Add All Missing Imports, Remove Unused Declarations, Fix All; Python: Restart Language
Server.

## Keyboard and screen readers

- A screen reader hears when Claude finishes a turn (its last reply, or the error it stopped on) and when it asks a
  question or for a permission, not every streamed word
- Answering a question or permission card moves focus to the next card, or to the composer after the last one
- The composer is labeled and its suggestion list is a listbox. The command palette, the file picker and the other
  pickers (repo, model) list results as listboxes; closing a picker or a confirm dialog returns focus
  to where it was
- A read-only diff keeps a caret, so Tab reaches it and the arrows move by line; in any diff ⌥Enter opens the line comment
  that the + gutter opens with the mouse (the gutter is hidden from assistive tech). Its field is named "Comment on
  line N"
- Transcript steps, open editors, Source Control rows, terminal tabs and the collapsible sections in the ops panes open
  with Enter or Space. The file tree is a tree: arrow keys move, Right and Left open and close folders, Enter opens
- Errors and deploy progress in the Deploy, GitHub and MCP panes are announced; closing a detail there
  returns focus to the list
- In Codex, snack messages are announced, with "Undo available" when they have Undo. Related and the
  Slack DMs under Since <meeting> are lists
- On the Board each column is a list with one tab stop: Up and Down move within a column, Left and Right to the
  next column with cards, Enter opens the card sheet, the menu key or Shift+F10 opens the card menu, and Alt with an
  arrow moves the card ("Moved to Building, 2 of 2" is announced)
