# Editor

## File tab

File tab follows Claude's edits and shows the file live: the eye toggle in the file bar is on by default and remembered per browser (`agentview.follow`); the first file the shown chat edits with its edit tools in a turn takes the editor, the editor then stays there and later edited files wait behind an "N more changed" button in the file bar; other writes in the folder (a shell command, another chat, test screenshots) and logs, databases, locks and temp files never move it (`followChange` in `web/src/app/store/followLogic.ts`). Opening a file by hand pauses following until the chat's next turn starts. A chat can also open a file itself with the `open_file` tool (relative to its folder or absolute, optional line; the server sends `open_file` to the clients showing the chat), which pauses following for the rest of that turn; the call shows as a file card with Open on web and on Android, where nothing opens by itself and a tap opens the file sheet. The editor shows the diff against HEAD, inline (removed lines carry a - mark and their old line number) or side by side (the split button in the file bar, remembered per browser: last commit on the left, the file on the right, lines aligned with blank rows). Markdown files open as a rendered document with an outline, and the preview button shows the source. In the rendered document each top-level block has a pencil (on hover, or after a tap on touch) that swaps it for a Markdown box with Save (Cmd+Enter) and Cancel (Esc); Save writes only that block back and refuses when the file changed under it. Selecting text shows an Ask Claude button that opens a "What should change?" field and sends the quoted passage with the path to the chat (`docAskPrompt` in `shared/wiki/docEdit.ts`). Saving works for project files and for Markdown files in any work folder. A Markdown file the agent writes or edits (other than a Claude memory file, which stays in the work fold for its Remembered chip) gets a doc card in the chat (the latest one per file stays visible outside the work fold, "Updating…" while the edit runs) that opens it here. On Android the doc card opens the file in a sheet, and the rendered file is split into blocks at blank lines (a fenced code block stays whole, `docBlocks` in `workspace/DocEdit.kt`); a long press on a block offers Ask Claude (a sheet with the block and a "What should change?" field) and Edit (an inline field with Save and Cancel), both disabled in read-only mode. CSV and TSV files open as a table (delimiter sniffed from the first line, sticky header and row numbers, a Filter rows field, click a header to sort, first 1000 rows drawn); the table button shows the raw text. In chat replies, a file path in inline code or a link (absolute, `~/` or relative to the chat's folder, with an optional `:line`) opens in this pane, from any folder; relative paths need a folder part unless they are `.md` or `.csv`. A link is read through the chat whose transcript holds it (a sub-chat or build card's own chat, found again by session id after a host restart), so relative, absolute, `~` and hidden-folder paths such as `.claude/handoff/spec.md` resolve against that chat's folder, not the shown chat's (`fileChat` in `chat/fileLink.ts` and `chat/ChatScreen.kt`). Android keeps Markdown links whose target is a file path, not only http and mailto links. On Android the same paths in a chat's replies show in the link colour and open the file in a sheet at that line (`filePath` in `ui/FilePath.kt`, checked by `shared/fixtures/file-path.json`); a link target is URL-decoded first on both clients, so `docs/My%20notes.md` opens the file; Markdown outside a chat leaves them plain. Selecting lines in a file (not on the last commit's side of the split view) shows an Add to chat button under the selection that puts `path:start-end` and the whole lines as a quote into the composer (`linesQuote` in `shared/text/linesQuote.ts` and `workspace/FilesLogic.kt`, with `shared/fixtures/lines-quote.json`); on Android a long press on a line in the file viewer picks it, taps on other lines stretch the pick, and a bar at the bottom shows Line N or Lines N-M with Add to chat and an X (Back clears it too). In the diff, a long press or a right click on a line quotes it into the composer as `path:line`; on a changed block the same gesture opens a menu with Quote line, Stage and Unstage this change (while the text matches the disk) and Revert this change, which puts that block back to the last commit in the buffer as one undo step and marks the file dirty (not offered for new or binary files). The file view is an editor at once, and so is the file side of the diff against HEAD and of Compare with Saved (inline, or the right side of the split view): the same keymap, find and replace, format and save, with the change marks updated as you type, on one buffer with the file view (one dirty state, hot exit); the last commit's side and revision diffs stay read-only. Save or Cmd+S writes it back (project files only, never inside credential folders); when the file changed on disk since it was read, the save is refused (409 from `PUT /api/file` with the read's `mtime`) and a "Changed on disk" banner offers Reload (drop the edits) and Overwrite. A server restart reloads open pages to pick up new code, except over unsaved editor text, where a "Reload" notice shows instead, and never in the desktop app, whose UI is bundled (`bootAction` in `web/src/app/store/bootLogic.ts`). Gitignored `.env` files show in the explorer without the eye toggle.

## Format Document

`POST /api/format {path, text}` formats a file's text with the project's own formatter and answers `{text}` or
`{error}` (`server/src/workspace/language/format.ts`). `formatterFor` walks from the file's folder up to the project root and
takes the nearest Biome config (`biome.json`, `biome.jsonc`) or Prettier config (`.prettierrc*`, `prettier.config.*`, a
`"prettier"` key in `package.json`) whose binary is in a `node_modules/.bin` on the way up, run with its config's folder
as working directory. Without one it picks by language: `gofmt` for Go, `rustfmt --emit stdout` for Rust,
`ruff format -` for Python (the nearest `.venv` or `venv` ruff, else the one on PATH), and AgentView's own Biome for JS, TS, JSON and CSS. The text goes in on stdin; a run over 10
seconds is stopped and reported, a failed run answers with the first line of its stderr, and a file no formatter fits
answers `{error: 'none', none: true}`. The path goes through `safeResolve` like `/api/file`.

## Unsaved text

Unsaved text is kept per chat and file in `web/src/workspace/editor/buffers.ts` while other files are shown, through
follow-the-agent switches, and a reload of the file from disk never replaces it (the shown file stops reloading while it
is dirty). A dirty file keeps the view it was edited in (typing in the file view stays there after a save; a diff stays a diff) and has a dot in
Open editors. Saving later still sends the `mtime` the edit started from, so a file the agent changed meanwhile meets
the "Changed on disk" banner. Closing a dirty file from Open editors (Close, Close Others, Close All) or the file tab
asks Save, Don't Save or Cancel.

⌘N (palette: File: New Untitled Text File) opens an "Untitled-1" tab (the lowest free number) with an empty editable
buffer, Plain Text until Change Language Mode picks a language or Save As names it. ⌘S on an untitled file and ⇧⌘S
(palette: File: Save As...) on any file open a Save As quick input (`editor/tabs/saveAs.tsx`) prefilled with the
file's folder (the last file tab's folder for an untitled file); a path that exists asks to replace it, the text is
written through `PUT /api/file` and the tab takes the new path in place (`swapTab` in `tabs.ts`). Closing a dirty
untitled tab asks Save, Don't Save or Cancel, and Save asks for the path first. Save All and Auto Save skip untitled
files, closed untitled tabs do not join the reopen stack, and hot exit keeps their text like any unsaved buffer.

Hot exit (`web/src/workspace/editor/tabs/hotExit.ts`) keeps the unsaved buffers (text, chat and path, the disk `mtime` they
were read at) and each chat's open tabs and editor groups in this browser's localStorage (`agentview.hotExit`, last 20
chats), written 300 ms after an edit and on page hide; a save or Don't Save drops the buffer. A page reload, a
server-restart reload or reopening the desktop app brings back every dirty tab with its dot and reopens the chat's tabs
when no file is shown. A restored buffer whose file changed on disk since shows the "Changed on disk" banner at once.

## Desktop app (GPUI)

The GPUI window's editor (`desktop/app/src/workspace/editor/`, see architecture.md) opens from the Files page's
explorer, the ⌘P switcher and the ⇧⌘F search results (`workspace/files/`), at the result's line. It has tabs in one or
two groups (⌘\ splits, both groups edit one buffer, ⌘W closes and asks Save, Don't Save or Cancel over unsaved text),
⌘S save with the mtime check and the "Changed on disk" banner, hot exit (`gpui-editor.json` in the app data folder,
last 20 chats), ⌘F find and ⌥⌘F replace, ⌃G Go to Line, ⇧⌥F format through `/api/format` as one undo step,
tree-sitter highlighting for the languages web highlights, and for TypeScript and Python completions, hover,
diagnostics (500 ms after an edit) and go to definition through `/api/ts`. Its gutter shows the change markers
(green, blue and red bars from a Rust port of `changeRanges`, `gutter.rs`), and a strip under each group shows the
blame of the caret's line in the inline blame's words (`you, 3d · subject`, or "Not committed yet" for a line changed
since the last save or commit). The Diff button at the end of a group's tab strip, or ⌥⌘D, steps the shown file
through the editor, an inline diff and a split diff against HEAD (read-only, `desktop/app/src/diff/`), where F7 and
⇧F7 jump to the next or previous change and Stage, Unstage and Revert act on the block F7 last moved to (the first
before that; Revert edits the text as one undo step, `editor/blocks.rs`). An image or binary file has no diff. The explorer creates,
renames or moves (by editing the path) and deletes (a second click confirms); open tabs follow a moved file or folder
with their unsaved text, and a deleted file's tabs close unless they hold unsaved text. A preview click leaves the keys
in the explorer, so F2 and Delete act on the row. Open files, change bars and git marks are read again after a save, a
git action and when the window comes back; unsaved text is never replaced. A Timeline row shows what that commit changed
in the file, in the history view. Search across files replaces the shown hit lines per file or in all files with JS replacement rules. Everything else on this page is web only for now: the follow eye and agent
edit cards opening files, Compare with Saved and Compare with Selected, Changes only and whitespace options in the
diff, the change peek and its Stage, Unstage and Revert Change, ⌥F5 change navigation, the blame gutter and hover card, Add to chat, completion details
and auto-imports, signature help, snippets, sticky scroll, Local History, minimap, links and
colors, Go to Symbol, Go Back and Forward, and the editor settings.

## Change markers

The editable file view of a file with a HEAD version shows bars in a gutter after the line numbers
(`web/src/workspace/changes/changeGutter.tsx`): green for added lines, blue for modified lines and a red triangle where
lines were deleted, built by `changeRanges.ts` from the file's `original` text and rebuilt as the buffer changes. A click
on a bar opens a peek under the change with the HEAD text, Stage Change and Unstage Change (that block only, see workspace.md), Revert Change (one undo step, the file turns dirty) and
previous and next arrows; Esc closes it. ⌥F5 and ⇧⌥F5 (palette: Editor: Go to Next Change, Go to Previous Change) move
the caret to the next or previous change, wrapping around the file.
In every diff view (inline or split against HEAD, Compare with Saved, Compare with Selected) F7 and ⇧F7, also ⌥F5 and
⇧⌥F5 there (palette: Editor: Go to Next Difference, Go to Previous Difference, `changes/diffNav.ts`), move the caret to
the next or previous hunk, wrapping around; the split sides scroll together and Changes only keeps the rest collapsed.

## Keys and editing aids

The file view takes VS Code's default keys (`web/src/workspace/editor/keymap.ts`, listed under Editor in
[keyboard.md](keyboard.md)): add next occurrence, select all occurrences, add a cursor above or below, move and copy
lines, delete line, line and block comments, select line, indent and outdent, insert a line below or above (keeping the
line's indent), and fold, unfold, fold all and unfold all. Fold folds the innermost block around the caret. Cmd+K
Cmd+[ and Cmd+K Cmd+] fold and unfold that block with every block inside it, Cmd+K Cmd+L toggles it, Cmd+K Cmd+1 to
Cmd+K Cmd+7 fold every block at that nesting level except those holding a cursor, and Cmd+K Cmd+/ folds each
multi-line comment to its first line (`editor/folds.ts`). Cmd+K Cmd+I shows the TypeScript hover card at the caret;
Escape, typing or a caret move closes it (`editor/ts/showHover.ts`). `// #region` to `// #endregion` (`#region` in Python and Shell, `/* #region */` in CSS, `<!-- #region -->` in Markdown, nested regions counted) folds as one block, ahead of the syntax folds, so Fold All folds whole regions (`editor/regionFolds.ts`). Alt+click
adds a cursor and Shift+Alt+drag makes a column selection. It also has fold chevrons in the gutter (shown on hover,
always on a folded line), bracket matching, auto-closed and auto-wrapped brackets and quotes, an active line highlight,
indent guides, and a highlight on other occurrences of the selection, coloured from the tokens in both themes. Every
binding is also a palette command (`Editor: ...`, from `editor/commands.ts`) while an editable file is shown; the diff
and other views do not list them. Outside TypeScript and JavaScript, suggestions list the words of the open editors like VS Code's `wordBasedSuggestions`: while typing a word of two or more letters and on Ctrl+Space, words of this file first, then of the other open editors, the word at the caret left out, next to the language's own completions such as CSS properties (`editor/wordCompletions.ts`, off in large files).

Snippets (`editor/snippets/`) show in the suggestions by prefix with a snippet icon: built-in `log`, `for`, `foreach`, `if`, `fn` and `imp` in TS and JS, `code` and `link` in Markdown, and the project's `.vscode/*.code-snippets` (JSONC; `prefix` a string or a list, `body` a string or lines, `scope` a comma list of VS Code language ids), which `GET /api/snippets` reads (`server/src/workspace/language/snippets.ts`, cached 10 s by the web). Bodies are converted from VS Code syntax (`$1`, `${1:x}`, `${1|a,b|}`, `$0`, `$TM_FILENAME` and other variables) to a CodeMirror `snippet()`: Tab and ⇧Tab step through the fields, Esc leaves. Palette Snippets: Insert Snippet picks one by name and replaces the selection (`$TM_SELECTED_TEXT`). tsserver's own snippet entries (`includeCompletionsWithSnippetText`, `snippet: true` on the completion) insert the same way. Off in large files.

Tags in JSX, TSX and HTML: typing `>` after an opening tag closes it (`autoCloseTags` from `@codemirror/lang-javascript` with JSX and `@codemirror/lang-html`). Linked editing (`editor/linkedEditing.ts`, Settings > Editor, on): with the caret in an opening or closing tag name, typing or deleting in it changes its partner in the same transaction, so one undo step reverts both. In `.jsx`/`.tsx` the pair comes from tsserver's `linkedEditingRange` (`/api/ts` op `linkedEditing`), in HTML (and XML) from the syntax tree's `Element`; whitespace, `<`, `>` or `/` end the link. Off in large files.

Emmet (`editor/emmet/`, Settings > Editor, on) works in HTML, `.jsx`/`.tsx` and CSS/SCSS/Less files, built on the `emmet` core package. Tab after an abbreviation (`div.row>span*3`, `ul>li.item$*2`, `m10` in a CSS rule) expands it as a snippet with tab stops, and the suggestion list shows it as an "Emmet Abbreviation" item with the expansion as its preview. JSX output uses `className`. The syntax tree turns it off in strings, comments, tags and attribute values, in CSS outside a rule block, and in `.ts`/`.js` files. In JSX code (outside elements) it only expands after `(`, `return`, `=>`, `?`, `:`, `&&` or `||`, and a plain word only expands when it is an HTML tag name. Palette Emmet: Wrap with Abbreviation asks for an abbreviation and wraps the selected lines (the caret's line when nothing is selected); Emmet: Expand Abbreviation runs the Tab action. Off in large files.

Shift+Alt+F (palette: Editor: Format Document) sends the file's unsaved text to `/api/format` and applies the reply
as minimal edits in one undo step, so cursors and folds stay and the file turns dirty; Cmd+K Cmd+F (Format Selection)
formats the whole text the same way but applies only the changes inside the selected lines (the caret's line when
nothing is selected; `formatEdits` in `web/src/workspace/editor/save/format.ts`). A file no formatter fits shows "No
formatter for <language>", an error shows "Format failed:" and the formatter's first stderr line, and a reply that
arrives after more typing is dropped. Palette Format Document With... lists the formatters that fit the file
(`formattersFor`: the project's Biome and Prettier, nearest config first, then the language's formatter; `/api/format
{path, list: true}` answers `{formatters}`) with Configure Default Formatter... last, and formats with the pick
(`formatter` in the body; a formatter that does not fit falls back to the first). Configure Default Formatter... stores
a formatter per language in this browser (`agentview.defaultFormatter`), sent by Format Document, Format Selection,
Format on save, paste and type (`editor/save/FormatterPick.tsx`). Format on paste (Settings > Editor, off, `editor/save/formatOnInput.ts`) sends the
file to `/api/format` after a paste and keeps only the edits inside the pasted lines, in the paste's undo step; it is
skipped quietly with no formatter, on an error, over 2000 pasted lines or after more typing. Format on type (off)
re-indents the line after typing `}` or `;`, or the line Enter left, with the language's indent service. A save runs VS Code's save steps in order (`savePipeline` in
`web/src/workspace/editor/save/saveActions.ts`): the file settings Trim Trailing Whitespace (skipped in Markdown, where two
trailing spaces are a line break), Trim Final Newlines (empty lines at the end down to one newline) and Insert Final
Newline, then the code actions on save, Organize Imports (TS/JS through tsserver, Python through ruff) and Fix all
(the project's Biome, ESLint or ruff safe fixes, from `/api/lint`), then Format on save, then the write; each is off by default in
Settings > Editor. A failed step shows "<step> failed:" and is skipped, so the file still saves; a file with no
formatter saves without a toast. The result shows in the editor as one undo step, and the saved text becomes the
file's disk text in place, so the editor keeps focus, caret and undo history after a save. Save All (⌥⌘S) writes
every file with unsaved text through the same steps. Auto Save (Off, After delay, On focus change) writes every
unsaved file 1 second after the last edit (only the file settings, keeping trailing whitespace on the lines with a
cursor, as in VS Code) or when an editor loses focus
(with the save steps). The palette's File: Revert File puts the file back to its disk text, dropping the unsaved text
and its hot-exit copy after a Confirm; File: Compare with Saved shows the existing diff view with the saved file as
the original and the unsaved text as the change, closed by its toggle in the file bar or by opening another file. Compare Files: the Explorer menu's Select for Compare
holds a file and Compare with Selected on another opens the two in the split diff view (the left side the
selected file), or the palette's File: Compare Active File With... picks the right side in the ⌘P switcher. It
opens in a read-only tab of its own titled `a.ts ↔ b.ts` (`compare:` paths, `ComparePane.tsx`), shows unsaved text
of either file, and Swap Sides in its bar swaps the two; Esc or closing the tab returns to the file it was opened
from. ⌃⇧⌘→ / ⌃⇧⌘← expand the selection to the enclosing syntax node and shrink it back, ⇧⌘\ goes to
the matching bracket, ⌘K ⌘X trims trailing whitespace. Alt+letter keys run by physical key, since macOS types a character for them.

## Find, Replace and Go to Line

Cmd+F opens a find widget at the top right of the file (`web/src/workspace/editor/find/FindWidget.tsx`, CodeMirror's search
panel drawn with `ui` controls), filled with the selection when there is one; Cmd+Alt+F opens it with the replace row.
It has Match Case, Match Whole Word and Use Regular Expression toggles (Alt+Cmd+C, W, R), a "3 of 12" count ("No
results", or "Invalid pattern" with the regex error as its tooltip), Previous and Next (Shift+Enter, Enter, F3 and
Shift+F3 or Cmd+G and Shift+Cmd+G from the text, also with the widget closed), Replace (Enter in the replace field) and
Replace All (Cmd+Enter), which is one undo step. Find in Selection (Alt+Cmd+L) keeps matches and Replace All inside the
range selected when the widget opened (the caret line when nothing was), shaded while on, highlighting only the matches inside it, and following
edits (`findScope` in `findQuery.ts`, `findScopeShown` in `find.ts`); it turns off when the widget closes. Preserve Case (Alt+Cmd+P) gives each replacement
the case of its match (lower, UPPER or Capitalized). Up and Down in the find and replace fields step through the last 20
queries. Cmd+E in the text puts the selection, or the word at the caret, in the query without opening the widget.
Typing moves the selection to the first match from the caret. Esc closes it and returns focus to the text. The
read-only side of a diff has find without the replace row, and Cmd+F in a file never opens the chat's find. Ctrl+G opens a Go to
Line quick input (`line` or `line:col`, `parseGoTo` in `editor/find/findQuery.ts`) that puts the caret there with the line
centred. All of them are `Editor:` palette commands.

## Tabs

The editor strip has one tab per open file (`web/src/workspace/editor/tabs/tabs.ts` for the logic, `tabStore.ts` for the
list of the shown chat, which starts from its five most recent files); the Explorer's Open editors list is the same
list in the same order. A dirty file shows a dot in place of the close button (the close button on hover); a middle
click or Cmd+W closes the shown file, and closing the shown file shows its right neighbour, else its left one. Tabs drag
to a new place within the pinned or unpinned group. The context menu of a tab and of an Open editors row has Close,
Close Others, Close to the Right, Close Saved, Close All, Pin or Unpin, the copy path items and Reveal in Explorer.
Pinned tabs sit first with a pin button that unpins, and Close Others, Close to the Right and Close Saved leave them.
Cmd+Shift+T reopens the last closed file (a stack of 10), Cmd+Alt+Left/Right and Ctrl+Tab step through the tabs. Dirty
files ask Save, Don't Save or Cancel before any close. Tool calls and pages keep their own tabs after the file
tabs. The palette has View: Reopen Closed Editor, View: Close Other Editors (files with unsaved text stay open) and
View: Pin or Unpin Editor while a file is shown.

A single click in the Explorer, a quick open (Cmd+P) pick, a search result, a References row or a Problems row
opens the file in a preview tab (italic name) that the next preview open replaces in its place (`openPreview` in
`tabStore.ts`, `openTab` in `tabs.ts`). Editing the file, a double-click on the tab or the Explorer row, pinning it, or
Keep Editor (Cmd+K Enter, palette: Editor: Keep Editor) keeps it as a normal tab. A file new to Open editors shows there after the double-click
window (500 ms), so the Explorer tree stays still between the two clicks of a double-click. Untitled files, files with unsaved text
and opens from the chat, the tab strip or Go to Definition never open as preview. Hot exit keeps which tab is the preview.
Settings > Editor > Enable preview (on) turns it off.

The "nothing lost" e2e tests in `web/e2e/editor.e2e.ts` cover the diff
(inline, split, Changes only), revert, Add to chat, the conflict banner and the Markdown and CSV toggles. Each
file keeps its own preview toggle per group (rendered or table at first, `useDocView` in `tabStore.ts`).

## Split editor

Cmd+\ splits the editor into two groups side by side (`CodePane` renders them): the shown file opens again in a new
right group, which takes focus. The editor strip splits in two above the groups: the left group's tabs (with Tool calls
and pages) over the left group and the right group's tabs, with the chat toggle, over the right one. The
same file open in both groups is one buffer: typing in either view shows in the other at once (`sharedDoc` in
`editor/sharedDoc.ts`), both tabs show one dirty dot, and each view keeps its own undo history. `tabStore.ts` holds the groups: the tab list and `ui.openFile` are always the focused group's, and the
other group waits in the groups store until it takes focus (a click or focus inside it, a click on one of its tabs,
Cmd+1 or Cmd+2), so following the agent, chat links, Open a file and Open editors act on the focused group, and the
palette's `Editor:` commands run on its view. Closing the focused group's last tab removes the split; switching chats
drops it.

A file tab moves between groups (`moveToOtherGroup` in `tabStore.ts`): drag it onto the other group's tab strip (at the
tab it lands on, else the end) or editor area, which shows a drop shade while the tab is over it; Ctrl+Cmd+Left/Right
or the palette's View: Move Editor into Previous/Next Group move the shown tab, splitting first with one group; the
tab menu has Split Right and Move to Other Group. The tab keeps its unsaved text, pin, preview mark and document view,
the target group takes focus and shows it, a group that already has the file just shows it, and a group left empty
closes.

Cmd+K V or the palette's Markdown: Open Preview to the Side (`openPreviewToSide` in `tabStore.ts`) shows the focused
Markdown or CSV file's source in this group and its rendered document or table in the other, splitting first if
needed; focus stays on the source. The document follows the unsaved text 150 ms after the last key, and a Markdown
preview scrolls to the heading at the source caret (`headingIndexAt` in `docs/markdownRender.ts`). While the text is
unsaved the rendered blocks have no edit pens.

Markdown authoring (`editor/markdown/`): in a Markdown source buffer, typing `](` suggests repo paths relative to the
file (picking a folder opens the list of its entries), and `](#` or `](file.md#` suggests that file's heading slugs.
Pasting a URL over selected text makes `[text](url)`, and dropping an Explorer file inserts a relative link (`![](...)`
for images). A link to a missing file or heading gets a warning squiggle and a Problems row (`linkProblems` in
`mdLinks.ts`, run by `fileLinter.ts`).

CSS custom properties (`editor/css/cssVars.ts`): in `.css`, `.scss` and `.less` buffers, typing `var(--` suggests the
custom properties defined in the repo's CSS files, with value and file. F12 and ⌘+click on a `--name` go to its
definition (several, such as one per theme in `tokens.css`, open the References panel), ⇧F12 lists its uses, and hover
shows the value per selector with a swatch for colours. Scripts count as definitions without a value: `{ '--x': ... }`
style keys, `setProperty('--x', ...)` and `--x: ...` inside a style string. A `var(--x)` without a fallback that nothing
defines gets a warning squiggle and a Problems row. The index comes from `GET /api/css-vars`
(`server/src/workspace/language/cssVars.ts`, parser in `shared/workspace/cssVars.ts`), which reparses a file when its mtime changes; the open buffer's own text replaces its
saved entries.

JSON schemas (`editor/json/jsonSchema.ts`): a JSON file whose `$schema` is a repo path (like `biome.json`'s
`./node_modules/@biomejs/biome/configuration_schema.json`) uses that schema, read by `GET /api/json-schema`
(`server/src/workspace/language/jsonSchema.ts`, relative paths only, no network); `package.json` and `tsconfig*.json` without one
use the small schemas in `shared/workspace/configSchemas.ts`. Keys get completions with type and description, values
get their enum, const and boolean choices, hover on a key shows its description, and unknown keys (where the schema has
`additionalProperties: false`), wrong types and values outside an enum get warning squiggles and Problems rows next to
the parse error. The walker is `shared/workspace/jsonSchema.ts` (`$ref`, `anyOf`/`oneOf`/`allOf`, `patternProperties`,
`additionalProperties`, `items`; no dependency).

## Status bar

While the file tab is shown the status bar adds VS Code's editor items (`app/shell/statusbar/EditorItems.tsx`, fed by
`statusInfo` in `web/src/workspace/editor/statusInfo.ts` on the next frame after a caret, text or indent change):
`Ln 12, Col 4` (tabs count as tab size columns) with `(5 selected)` or `(2 selections, 9 selected)`, which opens Go to
Line; `Spaces: 2` or `Tab Size: 4`, detected from the file (tabs when more lines start with a tab, else the most common
indent step; the Tab size and Insert spaces settings when no line is indented), which opens Indent Using Spaces or Tabs (then a tab size), Detect Indentation from Content and, in an
editable file, Convert Indentation to Spaces or Tabs; a picked indent holds for that file until the page reloads. Then
the file's encoding (the server detects UTF-8, UTF-8 with BOM and UTF-16 LE/BE by BOM, else Windows 1252 when the bytes are not valid UTF-8; the editor gets the text without the BOM and every save writes the same encoding back), which opens Change File Encoding (also in the palette): Reopen with Encoding reads a clean file again in the picked encoding, Save with Encoding marks it dirty and writes the picked one on the next save. Then `LF` or `CRLF` (detected from the file on disk; saves, rename edits and Replace All write the file's own line endings back), which opens Change End of Line Sequence: the picked one marks the file dirty and is written on the next save. Then the language name, which opens Change Language Mode (also ⌘K M): the picked language highlights that file until the page reloads. They have negative `data-drop` values,
so a narrow bar hides them before its own items: encoding first, then EOL, language, indent and Ln/Col.

## Breadcrumbs and sticky scroll

The file bar shows the path, then the symbol path at the caret: class, function, method, interface or enum (an arrow
function constant counts as a function; in Markdown the headings around the caret), from the syntax tree by `scopes.ts`
in `web/src/workspace/editor/`. A folder or the file name lists that folder (a folder entry lists its own, a file
opens); a symbol lists the file's top-level symbols (every heading in Markdown) with their line, and picking one moves
the caret there and scrolls it to the top (`editor/nav/Breadcrumbs.tsx`). Sticky scroll (`editor/nav/stickyScroll.ts`, on by
default, Editor: Toggle Sticky Scroll in the palette) pins the header lines of the scopes the top line is inside, at
most 5, over the file view (not the diff); a click on one scrolls to it.

## Outline

The Explorer's Outline section, under the file tree (closed by default, its open state kept per browser), lists the
shown file's symbols as a tree with kind icons: TS/JS from tsserver's `navtree` op on `/api/ts` (each symbol with the
end of its span), other languages and Markdown headings from `allScopes` in `editor/nav/scopes.ts` (and large files,
which skip tsserver). It refreshes 500 ms after typing stops. Follow Cursor (on by default) highlights the innermost
symbol around the caret, opens its parents and scrolls its row into view; a click moves the caret to the symbol and
centres it. The header has Collapse All and a menu with Follow Cursor and Sort By: Position, Name or Category (VS
Code's symbol kind order), both kept per browser. `editor/nav/Outline.tsx`, tree building in `outlineTree.ts`.

## Local History and Timeline

Every write through `PUT /api/file` (Cmd+S, Save All, Auto Save, format on save, Save As over a file) keeps the text it
replaces as a "Saved" snapshot, and when the shown file reloads with new disk text (an agent write) the editor posts
the old text as an "Agent edit" (`POST /api/local-history`). Snapshots live in `~/.agentview/local-history/<repo
hash>/<path hash>/<ms>-<kind>`, at most 50 per file, none over 1 MB, none equal to the newest
(`server/src/workspace/localHistory.ts`). The Explorer's Timeline section, under Outline (closed by default), lists the
shown file's snapshots mixed with its commits (`/api/git/log?path=`), newest first. A click opens the compare view of
that entry against the current text; the context menu has Compare with File, Restore Contents (the whole text in one
undo step, the file turns dirty) and Delete for snapshots. The palette's Local History: Find Entry to Restore picks an
entry and restores it. `editor/history/`.

## Minimap

The Minimap setting (off by default, Editor: Toggle Minimap in the palette) adds an 80px canvas on the file view's
right (not the diff), drawn by `editor/decor/minimap.ts`: each line 2px tall, each character 1px wide in its token colour.
A long file scrolls the minimap along with the editor. The shaded band is the visible range; a click centres that
line, and dragging from there scrolls. It hides while the editor is narrower than 900px. Typing redraws it once the
keys pause for 150 ms; scrolling redraws it at once.

## Links and colors

http(s) URLs in comments and strings (anywhere in a file with no syntax tree) underline on hover, with a Follow link
(⌘ + click) hint; Cmd+click opens them in the browser. A string holding a relative path (`./x`, `../x`) opens that
file in the editor on Cmd+click; in a TS or JS file an import without an extension, or one of `.js`/`.ts`, is left to
go to definition. In CSS, SCSS, Less and Sass files (outside comments) and in TS/JS strings, every `#rgb(a)`,
`#rrggbb(aa)`, `rgb()`/`rgba()`, `hsl()`/`hsla()` and `oklch()` value gets a small swatch before it; clicking it opens
the native color picker, and the picked color replaces the value in the same notation (hex length and case, comma or
space syntax, alpha kept) as one undo step. Finders in `editor/decor/linkFinder.ts` and `colorFinder.ts`, the
extensions in `links.ts` and `colors.ts`. Both are off for large files.

## Large files

A file over 2 MB or 50,000 lines (`editor/largeFile.ts`, as VS Code's `largeFileOptimizations`) opens with bracket
pair colors, the minimap, sticky scroll, word based suggestions and the TypeScript features (symbol highlights, inlay hints, hover, completions, tsserver
and Biome diagnostics) off; folding and syntax highlighting stay. The file bar says "Large file: some features are
off". Bracket colors resume from a depth checkpoint every 256 brackets of the current syntax tree, so a scroll does
not rescan from the file start. Measured in WebKit on a 4.5 MB, 100k-line TS file: open about 0.5 s, scrolling to the
end in 20 steps 1.0 s before and 0.8 s after (the e2e keeps it under 3 s).

Typing latency: `editor-perf.e2e.ts` types 200 characters and 50 Enters into `web/src/design/docs.ts` (1,250 lines)
with the default features, the minimap and a live tsserver, timing each keydown to the frame after it. A plain textarea
measures 16 ms (one frame). The editor measured a 19 ms median, 26 ms p95 (23 and 32 ms with the minimap, which redrew
on every key); `.cd-editor` now has `contain: size layout`, so the selection update's forced layout stays inside the
editor, and the medians are 10 to 13 ms, p95 19 to 21 ms. The e2e fails above a 16 ms median. Editor tooltips stay
inside the editor box (`tooltipSpace`), since the containment clips them.

## File operations

Tree rows carry coloured icons in the style of the VS Code theme "File & Folder Icons" (file-icons): brand glyphs
from file-icons (ISC) and MFixx (MIT) in `files/fileGlyphs.ts` (notices in `fileGlyphs.LICENSE.md`), coloured codicons
for the rest, and a filled folder tinted by its name (`folderColor`). Only folders expand; a file never has a twistie,
and a test file is its own row beside its source file (`treeRows` in `files/useFileTree.ts`).

The Files header has New File and New Folder buttons, and a tree row's context menu adds New File, New Folder, Rename
(F2) and Delete (Cmd+Backspace or Delete) above the copy path items. New and Rename type the name in an inline field
in the tree (`files/EntryInput.tsx`): Enter or leaving it commits, Esc cancels. Delete asks first, warns about unsaved
text under the path, and moves it to `~/.Trash` (deleted outright when there is none). The routes `POST /api/fs/create`
(`{path, dir}`), `/api/fs/rename` (`{from, to}`) and `/api/fs/delete` (`{path}`) refuse paths outside the code dir,
through links, the root and `.git` (`server/src/workspace/fileOps.ts`). Renaming a TypeScript or JavaScript file or
a folder first asks `/api/ts` op `fileRename` (tsserver `getEditsForFileRename`, new path in `name`; for a folder the
server opens one TypeScript file inside it so its project loads) and applies the import edits like Rename Symbol; open
tabs in both groups, unsaved text and the reopen stack follow the new path (`files/fileOps.ts`). A delete closes the
path's tabs in both editor groups and drops their unsaved text, so hot exit forgets it too (`dropPaths` in
`editor/tabs/tabStore.ts`). Dragging a tree row onto a folder, onto a file (its folder) or below the rows (the root)
moves it the same way, with the same import updates (`files/useTreeDrag.ts`); the target folder is highlighted, Esc
cancels, and a folder never drops into itself or its own parent.

## Search across files

The search above the Explorer tree (`files/SearchForm.tsx`, `files/FileSearch.tsx`) has Match Case, Match Whole Word and
Use Regular Expression toggles, a Replace field behind the chevron and "files to include" and "files to exclude" behind
the ellipsis. Globs are comma separated: a bare name or pattern (`*.ts`, `deep`) matches at any depth, one with a slash
from the folder root, and each also matches everything under it (`globSpecs` in `server/src/workspace/search.ts`, sent
to `git grep` as pathspecs). `GET /api/search?q=&case=1&word=1&regex=1&include=&exclude=` runs `git grep` (`-F`, or
`-P` with Regex) and keeps a line only when the JS RegExp from `shared/text/searchQuery.ts` matches it, returning each
hit's match ranges; an invalid pattern comes back as `error`. The cap stays at 200 hits, `more` says it was hit.

Results are grouped by file with a match count and the matches highlighted; a group's row folds it, a line opens the
file there. Each line and file row has a hover Dismiss that drops it from the list. With Replace shown, a line row's
Replace (⇧⌘1 on the focused row) replaces the matches on that line, a file row's Replace All in File its matches, and a
click on a line opens a read-only compare of the file before and after the replace (`ComparePane.tsx`, right side
`<path> (Replace Preview)`). Replace All (⌥⌘Enter in the form or the results) asks first (a Confirm listing each file
and its count), then replaces in every file still listed. Replacing uses the same RegExp (`$1` and `$&` only with Regex
on, expanded by `replaceLines` in `shared/text/searchQuery.ts`); a file with a dismissed or replaced line only gets its
listed lines. A file with unsaved editor text gets the replace in its buffer (one undo step in a shown editor) and
stays dirty; other files are read and written once (`files/searchReplace.ts`). Replaced and dismissed rows leave the
list without a new search. Each replace (line, file or Replace All) shows a toast with Undo, and ⌘Z in the results, on the form's
buttons or with nothing focused undoes the last one (up to 20 are kept): buffers still holding the replaced text are
set back, files are written back with the replace's mtime so one changed since answers 409 and is named as skipped in
the toast, and the search runs again.

## TypeScript

`POST /api/ts {path, text, op, pos, others}` answers TypeScript questions about a `.ts`, `.tsx`, `.js` or `.jsx` file
(`server/src/workspace/language/tsserver.ts`). The server runs one `tsserver` per project folder, the folder's own
`node_modules/typescript/lib/tsserver.js` or else AgentView's, with `--max-old-space-size=3072` (VS Code's
`typescript.tsserver.maxTsServerMemory` default) under the `node` on PATH, else under Bun (Bun ignores the flag: a
script grew to 4 GB under a 256 MB cap; tsserver on this repo with four files open was 1.1 GB RSS on Node, 1.5 GB on Bun), started on first use and stopped after 10 idle minutes. At most 3
run at once (`ServerPool`, also used for pyright): starting a fourth stops the least recently used, whose next request
starts it again. While a request waits on
a server that has not answered yet (200 ms) or on any request for over 1.5 s, the status bar's language item shows a
spinner with "Initializing JS/TS language features" (or Python) in its tooltip. Each request first sends the editor's text (opened once, then replaced when it changed) and the unsaved
text of every other TS file read through the same chat (`others`, from `buffers.ts`), and closes tsserver's copy of
files no longer sent so it reads them from disk again; so definition, references, rename and diagnostics match unsaved
edits in any open file. Requests run one at a time per tsserver. `op` is `quickinfo` (`{info: {kind, text, docs}}`, or `null`), `definition` or `references`
(`{spans}` with project-relative paths, 1-based line and column, references with their line text; spans outside the
project are dropped), `diagnostics` (syntactic plus semantic, `{diagnostics}` with `severity` error, warning or
info), `completions` (`{completions}`: name, kind, sort text, and for an auto-import its `module` and `action`, `snippet` when the insert text is a snippet body) or
`completionDetails` (with the chosen `entry`: `{details: {text, docs, edits}}`, the import edits as 0-based offsets in
`text`) or `rename` (with the new `name`: `{rename: [{path, edits}]}`, each edit a 1-based span and its `insert`, files
outside the project dropped; a symbol tsserver cannot rename answers `{error}` with its reason), `codeFixes`
(`{fixes: [{description, files, fixId}]}`, tsserver's fixes for each diagnostic or suggestion covering `pos`, files in
the same shape as a rename, each fix with a `fixId` followed by its `getCombinedCodeFix` as "<fix> (fix all in file)"
when that changes more), `fixAll` (`{edits}`: one edit of the file after the combined fix of each fixId in `name`,
comma-separated, or of every fixId the file's diagnostics offer when `name` is empty), `organizeImports` (`{edits: [{path, edits}]}` for the whole file), `navtree` (`{symbols}`,
every symbol of the file with its kind, 1-based line and column and nesting `depth`) or `navto` (with the query as
`name`: `{symbols}` across the project, each with its `path` and `container`); `pos` is the 0-based
offset in `text`. A failed request answers `{error}`.

In the file view (`web/src/workspace/editor/ts/tsClient.ts`, only for those extensions):
- Hovering a symbol shows a card with its highlighted type and its docs.
- Completions open after a `.` or while typing an identifier, and on ⌃Space (palette: Editor: Trigger Suggest): one
  row per entry with its kind icon and, for an auto-import, the module; the selected entry's signature and docs show
  beside the list. Picking an auto-import also adds its import, unless the text changed while it was asked for.
- F12 or ⌘-click goes to the definition: the caret moves within the file, or the other file opens at its line.
- ⇧⌥F12 Find All References opens the References panel under the editor (`editor/ts/References.tsx`), one row per
  reference with its line; a click goes there, Esc or the close button closes it. ⌘F12 Go to Implementations fills the same panel, or jumps when
  there is one; Editor: Go to Type Definition jumps like F12.
- Palette: TypeScript: Go to Source Definition (tsserver `findSourceDefinition`, op `sourceDefinition`) opens the `.ts`
  or `.js` source when F12 would land in a `.d.ts`. TypeScript: Find File References (also on a TS/JS file in the
  Explorer context menu, which opens the file first) lists the imports of the file in the References panel (tsserver
  `fileReferences`, op `fileReferences`).
- Palette: TypeScript: Restart TS Server and Python: Restart Language Server stop the root's tsserver or the project's
  pyright (op `restart`); the next request starts a fresh one with the open buffers, and every open view lints again.
- ⇧⌥H (palette: Editor: Show Call Hierarchy) opens the Call Hierarchy panel beside References
  (`editor/ts/CallHierarchy.tsx`): the function at the caret (tsserver `prepareCallHierarchy`, `/api/ts` op
  `callHierarchy`) with its callers as a tree, or the calls it makes after the Callers/Calls toggle (ops `callsIncoming`
  and `callsOutgoing`, asked at the entry's file, line and column). A node's children load when its chevron or → opens
  it; each row shows the name, file and call count, and a click opens the first call site like a References row,
  recorded in Go Back history. Functions outside the project (node_modules, lib files) are left out.
- ⌥F12 Peek Definition and ⇧F12 Peek References open a peek block under the
  caret's line (`editor/ts/peek.tsx`): the target file in an editable view with the span's lines tinted, and for
  references (or several definitions) the locations listed on the right. A click on a location shows it, Enter or a
  double-click opens it in the editor, Esc or Close closes the peek. Edits in the peek go to that file's buffer and
  its open views (`sharedDoc`), and a file without a tab gets one with the dirty dot.
- 250 ms after the caret stops on a symbol, tsserver's document highlights mark each read (`cd-symbol-read`) and
  write (`cd-symbol-write`, outlined) of it in the file (`editor/ts/symbolHighlights.ts`); the plain selection match
  is hidden in TypeScript files.
- F2 (palette: Editor: Rename Symbol) opens a small input under the symbol with its name selected
  (`editor/ts/Rename.tsx`); Enter renames, Esc or leaving it cancels. A mounted file view of an affected file (either group) takes its edits as
  one undo step and turns dirty; another open tab gets them as unsaved text. When some files are not open, a Confirm
  lists every file with its edit count first, then those files are read and written through `PUT /api/file` (with
  the read mtime). A toast counts the occurrences and files.
- ⌘. (palette: Editor: Quick Fix...) opens a Quick Fix picker at the caret (`editor/ts/QuickFix.tsx`) with tsserver's
  fixes there, such as adding a missing import; each diagnostic's hover and the problems list also carry a Quick
  Fix... action for its start. Picking one applies its edits through the rename path (`editor/ts/tsEdits.ts`): one undo
  step per mounted view, unsaved text for other open tabs, and files that are not open written at once. With no fix
  there a toast says so. The refactors for the selection follow the fixes (detail Refactor).
- Palette: TypeScript: Add All Missing Imports (`fixMissingImport`), Remove Unused Declarations
  (`unusedIdentifier_delete`) and Fix All (every fixable diagnostic) run `fixAll` and apply the result as one undo step.
- ⌃⇧R (palette: Editor: Refactor...) lists tsserver's `getApplicableRefactors` for the selection or caret alone (Extract
  to function or constant in module or inner scope, Move to a new file, Convert import/export forms, Convert to
  template string, Infer function return type; interactive ones left out). Picking one asks `getEditsForRefactor`
  (`editor/ts/refactor.ts`) and applies its edits like a quick fix; each new file is created empty and opened with its
  text unsaved, and when tsserver returns a rename location (an extracted name) the F2 input opens there.
- When the file's project has a Biome config (found like the formatter), `POST /api/lint` (`workspace/language/lint.ts`) lints
  a temp copy of the buffer with that config (10 s limit; Biome reports nothing for stdin) and returns its
  diagnostics plus the text with Biome's safe fixes. They join the TypeScript squiggles (source `biome <rule>` in the
  tooltip) and the status bar problems count, and the Quick Fix list ends with Fix all Biome safe fixes.
- Without a Biome config, a JS or TS file under an ESLint config (`eslint.config.*`, `.eslintrc*`, `"eslintConfig"` in
  `package.json`) runs the project's `node_modules/.bin/eslint --stdin --format=json-with-metadata` from the config's
  folder (10 s limit); parse errors show as `eslint parse-error`, rules as `eslint <rule>`, and fixes come from
  `--fix-dry-run` (Quick Fix: Fix all ESLint safe fixes).
- Per lint diagnostic at the caret (Biome, ESLint, ruff), Quick Fix adds, like the ESLint extension: Fix this <rule>
  problem (fixable ones only: `biome lint --write --only=<group/rule>` or `ruff check --select <code> --fix` on stdin,
  ESLint's `--fix-dry-run`, each kept only where its changes touch the diagnostic's lines), Disable <rule> for this
  line (`// biome-ignore lint/<group>/<rule>: ` with the caret at the reason, `// eslint-disable-next-line <rule>`, or
  a trailing `# noqa: <code>`, merged into such a comment already there) and Show documentation for <rule> (Biome's
  rule page, ESLint's `rulesMeta` docs url, ruff's `url`). `POST /api/lint-rule` (`workspace/language/lintRule.ts`) returns the
  new text; the editor applies the changed span as one undo step.
- Outside TypeScript (`editor/problems/fileLinter.ts`): JSON files get the parse error of `jsonParseLinter` (source
  `json`, placed at the parser's first error node when WebKit names no position) plus Biome's lint. `tsconfig*.json`,
  `biome.json`, `.vscode/*.json` and `*.jsonc` allow comments and trailing commas (`jsonLint.ts` blanks them first).
  Python files get `ruff check --output-format=json` on stdin from `/api/lint` (ruff found like the formatter's, source
  `ruff <code>`, syntax errors as errors and rules as warnings; no ruff, no diagnostics), and its safe fixes from
  `ruff check --fix` on stdin for Fix all on save. Both feed the Problems panel
  and the status bar counts.
- ⇧⌥O (palette: Editor: Organize Imports) sorts the file's imports and drops unused ones, one undo step; nothing
  happens if the text changed while it was asked.
- Update imports on paste (`editor/ts/pasteImports.ts`, Settings > Editor, on): copying or cutting one selection in a
  TS/JS buffer keeps its file and span and asks tsserver `preparePasteEdits` (`/api/ts` op of that name, `end` the
  selection end); pasting that same text into a TS/JS buffer asks `getPasteEdits` (op `pasteEdits` with `paste:
  {text, from}`, the dirty buffers synced) and applies the paste and the imports its names need as one undo step.
  Text copied outside the editor, several selections, a `false` from prepare (it says no for a bare identifier), an
  error, an older tsserver without the commands, an edit while asking or no reply within 3 s: a plain paste.
- Signature help (`editor/ts/signatureHelp.ts`, tsserver `signatureHelp`): typing `(` or `,` in a call, or ⇧⌘Space
  (palette: Editor: Trigger Parameter Hints), shows the signature above the caret with the active parameter in bold,
  its docs and the function's docs. It is asked again on every edit or caret move and closes when the caret leaves
  the call; Esc closes it (after an open suggest list).
- Inlay hints (`editor/ts/inlayHints.ts`, tsserver `provideInlayHints` as `/api/ts` op `inlayHints` with the range `pos`
  to `end`): parameter names before literal arguments and the inferred types of variables, properties and return
  values, drawn as muted inline labels (`cd-inlay`) for the visible lines, asked 300 ms after an edit or a scroll.
  tsserver takes its preferences from the project's `.vscode/settings.json` `typescript.inlayHints.*` keys when set.
  Settings > Editor > Inlay hints: On, Off, or While holding ⌃⌥ (shown only while Control and Option are down).
- CodeLens (`editor/ts/codeLens.ts`, like VS Code's `typescript.referencesCodeLens.enabled` and
  `implementationsCodeLens.enabled`, both off): Settings > Editor > References CodeLens shows "N references" above
  top-level functions, classes, interfaces, methods and exported constants, Implementations CodeLens "N
  implementations" above interfaces and abstract classes and members. The symbols come from the `navtree` op (with
  tsserver's `modifiers`), the counts from `references` / `implementation` for symbols in the visible lines only, asked
  500 ms after an edit or scroll and kept per text version; the declaration itself is not counted. Drawn as muted
  block lines in the code font (`cd-lens`); a click opens the References panel, "0 references" is not clickable.
- Semantic highlighting (`editor/ts/semanticTokens.ts`, `/api/ts` op `semanticTokens` with the range `pos` to `end`):
  tsserver's `encodedSemanticClassifications-full` (format 2020), or pyright's `textDocument/semanticTokens/range`
  when the server offers it (basedpyright), sent as offset, length, type and modifier quadruples with the legend. The
  client marks the visible lines `cm-sem-<type>` plus `cm-sem-readonly`, `cm-sem-declaration` and
  `cm-sem-defaultLibrary`, 300 ms after an edit or a scroll, over the grammar colours: types `--syn-type`, functions
  and methods `--syn-function`, variables `--syn-variable`, parameters the same in italics, properties
  `--syn-property`, enum members and readonly names `--syn-constant`.
- Diagnostics come through `@codemirror/lint` 750ms after typing stops: a wavy underline (error, warning, info
  colours), a dot in the gutter, the message on hover. The status bar shows the error and warning count before
  Ln/Col; a click or ⇧⌘M (focus in the editor) opens the Problems panel under the editor: the TypeScript and Biome
  diagnostics of every open tab grouped by file with counts (tabs not mounted are fetched once through `/api/ts` and
  `/api/lint`), a text filter and Errors / Warnings / Infos chips; a click opens the file at the problem. F8 / ⇧F8
  go to the next / previous problem, on into the next open file when this one has none left.
- The Problems panel's Whole project chip adds the TypeScript errors of every file in the active file's tsserver
  project, opened or not (`/api/ts` op `projectDiagnostics`: tsserver `projectInfo`, then each file's syntactic and
  semantic diagnostics, stopped after 60 s with the count of unchecked files). Open files keep their own live
  diagnostics; a spinner shows while it runs, it runs again after each save, and the status bar count shows the
  project's totals while the chip is on.
- For a Python active file the chip runs the project folder's `pyright --outputjson` (or `basedpyright`, next to the
  language server found below) and lists its errors and warnings per file; after 60 s it stops with the count of the
  folder's Python files as unchecked. It reads the saved files, so it runs again after each save.

## Python

- `.py` and `.pyi` files get hover, F12 and ⌘click Go to Definition, Go to Type Definition, ⇧F12 Peek References,
  ⇧⌥F12 Find All References, ⌥F12 Peek Definition, symbol highlights, F2 rename and diagnostics from the project's
  `pyright-langserver` or `basedpyright-langserver`, using the TypeScript UI above (`server/src/workspace/language/pyright.ts`,
  through `POST /api/ts`). Refactors stay TypeScript only.
- ⇧⌥H Call Hierarchy uses `textDocument/prepareCallHierarchy` and `callHierarchy/incomingCalls`/`outgoingCalls`,
  in tsserver's reply shape (functions in the venv or outside the project left out).
- ⇧⌥O Organize Imports (and Organize Imports on save) runs `ruff check --select I --fix` on stdin when ruff is found
  (as for the formatter); else the server's `*.organizeimports` command when `initialize` lists one, its
  `workspace/applyEdit` taken as the edit; else the key shows "needs ruff" and a save goes on without it. Neither
  pyright 1.1 nor basedpyright lists that command (checked 12 Dec 2026; their `source.organizeImports` code action
  answers nothing).
- Inlay hints (`textDocument/inlayHint`) show only when the server's `initialize` reply has `inlayHintProvider`:
  basedpyright has it (variable types, call argument names), pyright 1.1 does not.
- Completions come from `textDocument/completion` as you type, after `.` and on ⌃Space, with kind icons and the
  auto-import module as detail (from installed packages and from unopened project files: the server is told
  `python.analysis.diagnosticMode: workspace`, since pyright 1.1 offers auto-imports only from files it has analysed;
  basedpyright offers them either way, checked 12 Dec 2026). Project folders with over 500 Python files stay
  `openFilesOnly` (no auto-imports from unopened files there): workspace mode holds about 1 MB per file, measured on
  Django. Diagnostics the server publishes for unopened files are dropped; the info card resolves the item (`completionItem/resolve`) for its signature and
  docs, and its `additionalTextEdits` add the import after the insert. With no server found, the buffer's words show
  instead (when Word Based Suggestions is on). `textDocument/signatureHelp` gives the parameter hint on `(` and `,`
  (⇧⌘Space). `textDocument/documentSymbol` feeds the Outline and ⇧⌘O, `workspace/symbol` feeds ⌘T (the venv and
  installed packages left out); breadcrumbs and sticky scroll use the syntax tree, as for other languages.
- The server is looked up in `.venv/bin`, then `node_modules/.bin` (the project folder, then the repo root), then
  PATH. With none found the features return nothing and show no error. The project folder is the nearest folder
  holding `pyrightconfig.json`, `pyproject.toml`, `setup.py` or `setup.cfg`, else the repo root; each gets one server
  over LSP stdio, started on first use and stopped after 10 idle minutes, at most 3 live (least recently used stops).
- Unsaved Python buffers are sent as `didOpen` / `didChange` with their whole text. Diagnostics are the ones the
  server publishes for the current version (waited for up to 15 s); hints are left out, and the Problems source is
  `pyright <rule>`. ruff's diagnostics from `/api/lint` show alongside.
- Quick Fix (⌘.) sends `textDocument/codeAction` (`only: ['quickfix']`) with the diagnostics at the caret and lists
  each action's edit (or the `workspace/applyEdit` its command sends back), then ruff's fix all. pyright 1.1.414 offers no
  quick fixes; basedpyright offers auto-imports for an undefined name and `# pyright: ignore[<rule>]` per diagnostic.
- The e2e "live pyright" test runs these against a real server: set `E2E_PYRIGHT` to a `pyright-langserver` binary
  (`bun add -d pyright` in a scratch folder) and the stub answers `/api/ts` for the cookie `av-py=1` through it; it
  skips without one.

## Go to Symbol

The ⌘P switcher (`web/src/workspace/files/FileSwitcher.tsx`, modes in `files/symbolPick.ts`) reads its first
character while a file is shown:
- `@`, or ⇧⌘O (palette: Go to Symbol in Editor...), lists every symbol of the file in order, nested ones indented,
  each with its kind icon and line. TS/JS files ask tsserver's `navtree`, Python files pyright; other languages use
  the syntax tree scopes of `editor/nav/scopes.ts` (`allScopes`). Typing filters by name; Enter or a click moves the
  caret there.
- `:12` or `:12:5` goes to that line and column.
- `#`, or ⌘T (palette: Go to Symbol in Workspace...), asks tsserver's `navto` as you type and lists matches with their
  container and file; a pick in another file opens it at the line. It needs a TS/JS or Python file open.

## Go Back and Go Forward

`editor/nav/navHistory.ts` keeps up to 50 caret locations across files. Opening another file (F12, ⌘-click, references,
Go to Symbol, quick open, a tab) records where the caret was, as does F12 within a file and any caret jump of more
than 10 lines. ⌃- Go Back and ⌃⇧- Go Forward (palette entries too, and the mouse back and forward buttons over the
editor) step through them; a new location after going back drops the forward list. Entries follow file renames.

## Settings

Settings > Editor (`web/src/app/shell/settings/EditorSettings.tsx`, values in `web/src/workspace/editor/settings.ts`,
each kept per browser as `agentview.<name>`) holds Code font size (moved from Appearance), Tab size (2, 4 or 8, default
2) and Insert spaces (on), the indent of a file with no indented line; Word wrap (off), the wrap toggle's state when a
file opens; Enable preview (on), see Tabs; Auto Save (Off, After delay or On focus change), Trim trailing
whitespace, Insert final newline, Trim final newlines, Add missing imports on save (`source.addMissingImports`, before Organize imports), Organize imports on save, Fix all on save, Format on save, Format on paste and Format on type (all off); Update imports on paste (on, see TypeScript); Rulers (empty: comma-separated columns, each drawn as a thin vertical line at that
column in the code font, `editor/decor/rulers.ts`); Bracket pair colorization (on: (), [] and {} coloured by nesting depth
with `--bracket-1..3`, brackets in strings and comments skipped via the syntax tree, `editor/decor/bracketColors.ts`); Highlight Unicode (on: as VS Code's `editor.unicodeHighlight`, invisible characters (U+200B to U+200F, U+2028/9, U+FEFF after the first position, non-breaking space) and characters that look like ASCII (Cyrillic and Greek look-alikes, fullwidth forms, minus sign, and curly quotes outside strings) get a boxed outline; look-alikes in comments, in words with other non-Latin letters, and in Markdown and plain text files are skipped; the hover names the character and code point and offers Replace with or Remove, `editor/decor/unicode.ts`); Linked editing (on, see Tags in JSX, TSX and HTML); Emmet (on, see Emmet); Word based suggestions (on, see Keys and editing aids); Inlay hints (On, Off or While holding ⌃⌥, see TypeScript); References and Implementations CodeLens (off, see TypeScript); Minimap (off) and Sticky scroll (on), read by those features; and Render whitespace
(None or Boundary: every tab and space except a single space between words, drawn as faint dots and arrows). The open
editor follows a change at once. Settings search finds each row by its label or hint.

### Project editor settings

A repo's own settings override the browser's for each file, in VS Code's order: `.editorconfig` over
`.vscode/settings.json` (its `[python]`-style language blocks over its top level) over Settings > Editor.
`GET /api/editor-config?path=` (`server/src/workspace/editorConfig.ts`) returns the file's `.editorconfig` chain
(nearest first, up to the project folder, ending at `root = true`) and the JSONC settings; `web/src/workspace/editor/config/`
matches the section globs (`*`, `**`, `?`, `[seq]`, `[!seq]`, `{a,b}`, `{1..3}`; a glob without `/` matches the file
name in any folder) and merges them when the editor opens a file (read again after 10 s). Read: `indent_style`,
`indent_size`, `tab_width`, `end_of_line`, `insert_final_newline`, `trim_trailing_whitespace` and `editor.tabSize`,
`editor.insertSpaces`, `editor.detectIndentation`, `editor.rulers`, `editor.formatOnSave`, `editor.defaultFormatter`
(Biome, Prettier, Ruff, Go and rust-analyzer extension ids), `files.eol`, `files.insertFinalNewline`,
`files.trimTrailingWhitespace`, `charset` (`utf-8`, `utf-8-bom`, `latin1` as Windows 1252, `utf-16le`, `utf-16be`) and `files.encoding`. An `.editorconfig` indent is used as is; otherwise the indent is detected from the
content unless `editor.detectIndentation` is false, with the project's value as the fallback. A file without line
breaks (a new one) takes the project's line endings. The status bar indent tooltip says where the indent came from
(`.editorconfig`, `.vscode/settings.json`, Settings, detected from content or picked for this file). The project's
encoding is used for a new file and one whose bytes read the same in it (no BOM and ASCII only; for UTF-16 only an
empty file), so saving writes it; a file with a BOM or non-ASCII text keeps the detected encoding. The encoding
item's tooltip says where it came from, like the indent item's.

## Keyboard Shortcuts

⌘K ⌘S (in a file or anywhere outside a terminal) or the palette's Preferences: Open Keyboard Shortcuts opens Settings >
Keyboard Shortcuts (`web/src/workspace/editor/keys/`): every editor command of `VSCODE_KEYS` and the TypeScript keys of `TS_KEYS` in `tsClient.ts`, then the workbench keys of
`WORKBENCH_KEYS` in `workbenchKeys.ts` (Go to File, Show All Commands, the panel toggles, file tab and editor group keys),
each with its key, When (Editor or Workbench) and Source (Default or User). The filter matches the label or the shown key; the Record keys button beside it turns the field into
a key recorder that lists the commands bound to the pressed key or chord. A row's click or pencil opens Change
Keybinding: press one stroke or a two-stroke chord (a third stroke starts over), Enter saves, Esc cancels, and any
editor or workbench binding it clashes with (same key, or one is the other's first stroke) is named under the field. The reset
button returns a row to its default. Changes are kept per browser as `agentview.keybindings` (id to CodeMirror key)
and rebind open editors at once (a compartment in `keymap.ts`); the old key then does nothing, so CodeMirror's own
default for it does not run. `useWorkbenchKeys`, the palette's ⇧⌘P and the file tab keys match the pressed strokes
against the changed workbench keys (a workbench chord's first stroke is kept outside an editor or terminal for 2 s). The
palette's rows show the changed keys; keyboard.md lists the defaults.
