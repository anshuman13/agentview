# Keyboard

The keys of the desktop app. The phone app has no shortcuts. Each page binds its own keys next to its code
(`KeyBinding::new` in `desktop/app/src`); letter keys of a list do nothing while a field has the focus.

Holding a key repeats it only where it moves (the arrows, Page Up and Page Down, Home, End, Tab, `j` and `k`, F7) or types in a field,
the editor or the terminal. Every other key acts once until it is pressed again, so a held `d` ticks one task.
In the chat's box ⇧Tab and Enter also act once; a held ⇧Enter goes on adding lines.
`desktop/app/src/shell/repeat.rs` decides this for all pages, before the key bindings run.

## Everywhere

| Key | Action |
| --- | --- |
| ⌘K, ⇧⌘P or F1 | Command palette: pages, actions, chats, open tasks, meetings, Library pages and routines; its last two rows search everything and add the text as a task. In the terminal ⌘K clears |
| ⌘[ / ⌘] | Back and Forward through the pages and items shown ([layout.md](layout.md#back-and-forward)) |
| ⌘Z | Take back the last action, or your last answer in a chat, while its Undo shows. In a field, the editor and the terminal it is their own |
| ⌘N | New chat in the open chat's folder; for another project ⌘K, then "New chat in" and its name |
| ⇧⌘N | The next chat that needs you, then failed and finished ones; after the last it starts again |
| ⌘P | Go to File |
| ⇧⌘F | Find in files; ↓ goes to the results, Enter opens one, Escape goes back to the field |
| ⇧⌘H | Replace in files: Tab goes from the words to the Replace field, ⌘Enter there asks to replace in all files |
| ⇧⌘E | The Explorer |
| ⌃⇧G | Source control, with the keys on its list |
| ⌘B | Close or open the sidebar |
| ⌘J | Open the terminal, or close it and go back to where you typed before |
| ⌘, | Settings |
| ⌘Q | Quit; what was typed in a field is saved first |
| ⇧⌘Space | Raise the window with the composer focused; works from any app |

One picker is open at a time: another of these keys, Escape or a click outside closes the palette or the file switcher.

## Chat and sidebar

An opened chat takes the keys: type to answer. An open request takes them first, unless you have typed something in the box.

| Key | Action |
| --- | --- |
| Enter | Send, or queue while the agent works |
| ⌘Enter | Stop the turn and send; in an empty box the first waiting message goes now |
| ↑ | In an empty box: take the last waiting message back to edit it, or step through the sent prompts |
| ⇧Enter | New line |
| Escape | Stop the turn, or first close what is open |
| Page Up / Page Down | Scroll the chat by a screen |
| End | The latest message |
| ⌥↑ | The nearest line that opens above the end of what is shown: steps, a step's output, a plan or a file |
| ⌥↑ / ⌥↓ | On such a line: the one before or after it, also inside an open one |
| Enter or Space | On such a line: open or close it; a file opens in the editor |
| Escape, ⌥↓ on the last one, or a letter | On such a line: back to the box, where the letter lands |
| ⌘Y | Allow what the agent asks, or approve its plan |
| ⇧⌘Y | Always allow it |
| ⌘D | Deny it, or keep planning: opens the field for the reason; Enter or ⌘D again sends it |
| ↑ / ↓, Page Up / Page Down, Space, Home / End | On a request: scroll it; a cut one first shows in full |
| A letter | On a request: start the reason for a no; Enter sends it |
| ⌘F | Find in the chat; Enter and ⇧Enter step, also into older messages, Escape closes |
| Tab | On to the mode, model, Attach, mic and Send; Space or Enter presses |
| ⌘V | Attach an image from the clipboard |
| ↑ / ↓ | Mordin view: move through the pages. Sessions: move over the listed chats, Enter opens |

## Editor

| Key | Action |
| --- | --- |
| ⌘S | Save |
| ⌘W | Close the tab. When it asks: Enter saves, ⌘D drops the text, Escape keeps the tab |
| ⌥⌘S / ⌥⌘R / Esc | In What differs: keep your text, take the new one, or go back to your text |
| ⌘\ | Split the editor |
| ⌘F, ⌥⌘F | Find, replace |
| ⌃G | Go to line |
| ⌥⇧F | Format the document |
| ⌘-click, F12 | Go to definition |
| ⌥⌘D | Toggle the diff |
| F7 / ⇧F7 | Next or previous change in the diff |
| ⌥F5 / ⇧⌥F5 | Next or previous change in the text |
| ⌃- / ⌃⇧- | Go Back, Go Forward within the files |
| Tab / ⇧Tab | Indent, outdent |
| ↑ / ↓, Enter or Tab, Escape | Pick, take or close a completion |

## Explorer

| Key | Action |
| --- | --- |
| ↑ / ↓ | Move over the files and folders |
| → / ← | Unfold, fold or go to the folder above |
| Enter | Open the file, fold or unfold the folder |
| n | New file in the picked folder |
| F2, ⌘⌫ | Rename or move, delete |

## Terminal

All other keys go to the shell.

| Key | Action |
| --- | --- |
| ⌘T / ⌘W | Open another terminal, close the shown one |
| ⇧⌘[ / ⇧⌘] | The previous or next tab |
| Enter | Close a tab whose session has ended |
| ⌘K | Clear |
| ⌘C / ⌘V | Copy the selection, paste |
| ⇧PageUp / ⇧PageDown | Scroll |

## Pages

| Key | Page | Action |
| --- | --- | --- |
| ↑ / ↓ | Every page with rows | Move between the rows; from the search field ↓ goes to the first one. Back marks the row that was opened |
| j / k | Tasks, Meetings, Search Mordin | The same |
| Enter | Every page with rows, Board | Open the row or card |
| ⌘F or / | Tasks, Meetings, Library, Memory, Search Mordin, Finance's Watchlist and transactions, MCP servers, Sketches, Settings, Design system | Focus the search field |
| Tab, then Enter or Space | Every page with a view switch | Reach the switch, pick a view; on Meetings ↑ and ↓ then move in it |
| ↑ / ↓, Enter | A Library page | Move over its claims, edit one or approve a proposal |
| ↑ / ↓, Enter | Library's Review | Move over the claims, open the claim's page |
| a / r / s | Library's Review | Approve, reject or skip, and go on to the next |
| a / r | Memory, a suggestion on the page, on its own page or in the list | Approve or reject it and go on to the next; ⌘Z goes back to it |
| Space | Tasks | Open the task |
| x | Tasks | Select |
| Enter / Space / x, s | Tasks, the old ones | Tick the task, pick another day for the ticked ones |
| d | Tasks | Done, or back to open |
| d | Home | Tick the task, with Undo |
| Tab, Enter | Home | Go to a button or row, press or open it |
| Escape | Home, All of today and the pages behind it | Back a page; while a reply is written, stop writing |
| s | Tasks | Open Move; Enter then takes tomorrow |
| Delete | Tasks | Delete |
| d / s / Delete | Tasks, a task's page | Act on its task: `d` keeps the page and a second `d` opens the task again, `s` opens Move |
| Enter | A task's page | Edit the title, with the caret at its end; the page opens with no field focused |
| Tab / ⇧Tab | A task's page | Next or previous field: title, note, new step |
| ← / → / ↑ / ↓, Enter | The calendar of Move | Go from day to day, take the day |
| Escape | A task's page | Leave the field and save, then go back to the list |
| n | Tasks | Add a task |
| w | Tasks | The week, and back |
| Escape | Tasks | Back a page, after what is open or typed there |
| ↑ / ↓, ← / → | Tasks, the week | Move within a day, go to the next day with tasks |
| ⌥← / ⌥→ | Tasks, the week | Move the task a day |
| ↑ / ↓, Enter | Source control | Move over the changed files, show the diff; the list keeps the keys |
| Space | Source control | Stage or unstage the file and go on to the next |
| ← / → | Source control | Fold the list the file is in, open a folded list; Enter opens it too |
| Delete | Source control | Undo the file's changes; a line offers to bring them back |
| c / g | Source control | Write the commit message, or have it written and then change it; Escape goes back to the same file |
| ⌘Enter / ⇧⌘Enter | Source control, the message | Commit, or commit and push; then the list has the keys |
| p / u | Source control | Push, pull; u again when your changes are in the way sets them aside for the pull |
| a | Source control | Amend the last commit, starting from its message; Escape gives it up and brings back what you had typed |
| Enter, m / t | Source control, a file in conflict | Open it at its first conflict; in a merge keep my side or take theirs |
| ⌘Enter / a | Source control, git stopped on conflicts | Finish once no conflict is left, or abort (asks first) |
| x | Source control | Remove the copy of your changes that a pull left in the stash, once the clash is solved (asks first) |
| h | Source control | Show the history, which then has the keys |
| ↑ / ↓, Enter | The history | Move over the commits, open one |
| ↑ / ↓ | A commit or a comparison | Go to the next file and show its diff |
| Page Up / Page Down | The history | Go 20 commits further; in a commit read on, first the message and then the diff |
| ⌘F or / | The history | Search the commits; Enter opens the first one found |
| Escape | The history | One step back: from a commit to its row, then out of the search, then to Source control's list |
| F7 / ⇧F7 | Source control | Next or previous change in the shown diff, which opens at its first one |
| ↑ / ↓, Enter | Pull requests | Move over the list, open one; its page then has the keys, and Escape goes back to the list |
| ↑ / ↓, Enter | A pull request | Move over its rows: open a review or a file, or a check or commit in the browser |
| f | A pull request | Fix the failed check of the row, else the first failed one, in a new chat |
| Page Up / Page Down | A pull request | Scroll the page |
| n | Routines | New routine: type the name, Enter, then the prompt |
| r / o / Delete | Routines, on a row or a routine's page | Run now, turn on or off, delete (asks first) |
| e | A routine's page | Edit the prompt; Escape saves it and gives the keys back to the page |
| Arrows | Board | Move between cards |
| ⌥ and an arrow | Board | Move the card |
| Escape | All pages with a detail | Close a field or sheet, then go back |
| Escape | A meeting opened from another page | Back to that page, as ⌘[ |

Escape also goes back on Pull requests, MCP servers, Finance, Travel, Sketches and Design system.

A page takes the keys when it opens. On a line chart in Finance, once it has the focus with Tab, ← and → move the pointed
day, with ⇧ a week, and Escape lets go of it.

## Screen readers on the phone

- TalkBack hears when the agent finishes a turn or asks something, not every streamed word
- Snack messages are announced, with "Undo available" when they have Undo
- Icons without text have a name, and a chart reads as its period and totals
