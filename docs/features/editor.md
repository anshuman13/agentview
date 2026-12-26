# Editor

The desktop app edits files (`desktop/app/src/workspace/`). The phone app shows them and edits Markdown blocks and the
repo's instruction file; see [On the phone](#on-the-phone).

## Files and tabs

A file opens from the Explorer, the ⌘P switcher or a ⇧⌘F search result, at the result's line. ⌘P puts a name that is the
typed text up to its ending first ("store" finds `store.ts` before `stores.csv`), then shorter names.

- Tabs sit in one or two groups. ⌘\ splits, both groups edit one buffer, and ⌘W closes. Closing a file with unsaved text
  asks Save (Enter), Don't Save (⌘D) or Cancel (Escape), and the question has the keys. A new tab scrolls into view, and
  tabs with the same file name show the folders that differ
- ⌘P says when the files are still loading, and why they could not be listed, with Retry; Enter tries again too. The list
  from before stays while it is read again
- A single click in the Explorer opens a preview tab, and a double click keeps it. A preview click leaves the keys in
  the Explorer, so F2 and Delete act on the row
- The chat's agent opens a file with its `open_file` tool: it shows here at its line, or on the Sketches page for a sketch,
  and the keys stay in the composer. Only the open chat's files do, and only while the window is on the chat, its files or
  Sketches
- With no file, terminal or history open, the chat takes the editor's place
- Unsaved text and each chat's open tabs are kept in `gpui-editor.json` in the app data folder (last 20 chats), so a
  restart brings them back (`editor/drafts.rs`)
- Open files, change bars and git marks are read again after a save, a git action, when the keys leave the terminal and
  when the window comes back; unsaved text is never replaced, and the caret and the scroll
  stay at their text
- A failed save keeps the text and the unsaved mark and shows one line with Retry; a file that could not be read keeps its
  unsaved text for the next good read

## Go Back and Go Forward

⌃- and ⌃⇧- step through the last 50 places the caret left: another file shown, or a jump of more than 10 lines that was
not an edit. A new place drops the forward list, places follow a moved file or folder, and another chat starts empty
(`nav.rs`). The same places are steps of the window's [Back and Forward](layout.md#back-and-forward), which go on to the
page before the editor.

## Saving

⌘S writes through `PUT /api/file` with the `mtime` the text was read at. When the file changed on disk since, the server
answers 409 and writes nothing. Saving works for project files and for Markdown files in any work folder, never inside
credential folders. A save keeps the file's encoding (UTF-8 with or without BOM, UTF-16, Windows 1252) and line endings.

### When the chat wrote in the same file

A file without unsaved text takes a new text on disk by itself. With unsaved text both stay (`meanwhile.rs`):

- A line over the file names the chat that wrote it, with **See what differs**. ⌘S opens the same page. The name comes from
  `GET /api/file/writer`, which looks for a file tool of an open chat at the time of the write. A write by a command or
  another program has no name
- The page shows only the places that differ: yours in red, the new text in green. **Keep mine** (⌥⌘S) writes your text,
  **Take the new one** (⌥⌘R) shows the one on disk, and Escape goes back to your text with nothing picked
- When the file changed once more after what the page shows, Keep mine writes nothing and shows the newest text
- **Undo** in the line after a pick brings both texts back. It stays until the next save, or until the file closes
- Unsaved text that hot exit kept is compared with the disk when the file opens again

## Views

- **Text**: tree-sitter highlighting, ⌘F find and ⌥⌘F replace, ⌃G Go to Line, and completions and hover for TypeScript
  and Python
- **Diff**: the Diff button at the end of a group's tab strip, or ⌥⌘D, steps the file through the editor, an inline diff
  and a split diff against HEAD (read-only, `desktop/app/src/diff/`). It is coloured as code, starts at the first change, and folds unchanged lines behind a line that opens them. F7 and ⇧F7 jump between changes, also right after a click in Source Control, and Stage, Unstage
  and Undo act on the block F7 last moved to, the first before that; an accent bar at its left edge marks it. Undo edits the text as one undo step
  (`editor/blocks.rs`). An image or binary file has no diff
- **Markdown** opens rendered or as source, a **CSV** file as a table or text (`editor/csv.rs`), and a spec with its
  Tasks header ([layout.md](layout.md#specs)). A new empty file, and one opened at a line, shows as text. Images show as
  pictures
- **Change bars** in the gutter mark added lines green, changed ones amber and deleted ones red (`gutter.rs`). A click on
  a bar opens a peek under the change with its lines at HEAD and Stage, Unstage, Undo, previous and next; Escape or an
  edit closes it. ⌥F5 and ⇧⌥F5 go to the next and previous change from the caret, and move an open peek along (`peek.rs`)
- **Blame**: a strip under each group shows who last changed the caret's line ("you, 3d · subject", or "Not committed
  yet")

## Explorer

The tree has the folder's files with coloured icons and git marks, Outline and Timeline. It opens on the chat's repo; one
with at most 8 files and folders at its top has those folders unfolded.

- ⇧⌘E or a click on the Explorer's icon brings the keys to the tree: ↑ and ↓ move, → and ← unfold and fold, Enter opens the
  file, `n` makes one. They come there too after a rename, and when the last file is closed
- New File, New Folder, Rename (F2; editing the path moves the file) and Delete (⌘⌫, asks first). Open tabs
  follow a moved file or folder with their unsaved text, and a deleted file's tabs close unless they hold unsaved text
- Delete moves the file to `~/.Trash`. `POST /api/fs/create`, `/api/fs/rename` and `/api/fs/delete` refuse paths outside
  the code folder, through links, the root and `.git` (`server/src/workspace/fileOps.ts`)
- The Outline lists the file's symbols. A Timeline row shows what that commit changed in the file, in the history view.
  A fold that did not load says why, with Retry
- File glyphs come from file-icons (ISC) and MFixx (MIT); codicons cover the rest (Tilework's `file_icon`)

## Search across files

⇧⌘F opens Search in the side panel, with case, whole word and regex toggles, a replace field, and files to include and exclude. Globs are comma separated:
a bare name or pattern matches at any depth, one with a slash from the folder root, and each also matches everything
under it (`globSpecs` in `server/src/workspace/search.ts`).

↓ goes from the field to the results, Enter opens one at its line, on a folded file it unfolds it, and Escape goes back to
the field. ⇧⌘F again selects the old words, so typing replaces them. ⇧⌘H opens Search with the Replace field, Tab goes
from the words to it, and ⌘Enter there asks to replace in all files.

A match far right in its line shows with the part of the line around it, after an "…" (`hit_text` in `files/rules.rs`). The
server sends at most 300 characters of a line, also around the match.

`GET /api/search?q=&case=1&word=1&regex=1&include=&exclude=` runs `git grep` and keeps a line only when the JS RegExp from
`shared/text/searchQuery.ts` matches it. An invalid pattern comes back as `error`; the cap is 200 hits, and `more` says it
was hit. Results are grouped by file.

While the Replace field is open, `GET /api/search/places` (the same query) counts every match by file, with no cap. The
button under the field says how many it changes, such as Replace all 5 214, or Remove all with an empty field.

- **One question**: Replace all names the places, the files and the new text. The icon on a file replaces all of that
  file's places and asks nothing.
- **Running**: files are written one by one, with the count and Stop. After Stop, Go on does the rest. It runs on while
  another chat is shown.
- **Left alone**: a file is named with the reason when it changed since the count, has unsaved text, or could not be
  read or written.
- **Undo** puts back each file that has not changed since and names the others. One with unsaved text, or that could not be
  reached, can be undone again. Undo stays until the chat's next replace or a quit.
- Replacement rules are those of JS (`$1` and `$&` only with regex on), and each line is matched by itself, as in the
  search. The button is off while a new search or the count runs, and after one that failed.

## Formatting

⌥⇧F formats the file through `/api/format` as one undo step; a failed format shows why.

`POST /api/format {path, text}` answers `{text}` or `{error}` (`server/src/workspace/language/format.ts`). `formatterFor`
walks from the file's folder up to the project root and takes the nearest Biome or Prettier config whose binary is in a
`node_modules/.bin` on the way up. Without one it picks by language: `gofmt` for Go, `rustfmt` for Rust, `ruff format`
for Python (the nearest venv's, else the one on PATH), and Mekk's own Biome for JS, TS, JSON and CSS. A run over 10
seconds is stopped, and a file no formatter fits answers `{error: 'none', none: true}`.

## TypeScript and Python

For TypeScript, JavaScript and Python files the editor has completions, hover, diagnostics (500 ms after an edit) and go
to definition with ⌘-click or F12, all through `POST /api/ts {path, text, op, pos, others}` (`editor/language.rs`).

- **Completions** open while a word is typed or after a dot. ↑ and ↓ pick, Enter, Tab or a click takes, Escape closes. The
  picked name's type and docs show beside the list, and a name from another file shows where it comes from. Taking that
  one adds its import, in the same undo step when its details were already read. The list is the app's own (`assist.rs`),
  since gpui-component's cannot load details for the picked row
- **Signature help** opens over the caret after `(` or `,` with the current parameter in bold, follows the caret, and closes
  outside the call or with Escape

**tsserver** (`server/src/workspace/language/tsserver.ts`): one per project folder, the folder's own TypeScript or else
Mekk's, with `--max-old-space-size=3072` under the `node` on PATH, else under Bun, which ignores the flag. It starts
on first use and stops after 10 idle minutes; at most 3 run at once, and a fourth stops the least recently used
(`ServerPool`, also used for pyright). Each request first sends the editor's text and the unsaved text in `others`, so
answers match unsaved edits. Requests run one at a time per server.

**pyright** (`server/src/workspace/language/pyright.ts`): the project's `pyright-langserver` or `basedpyright-langserver`,
looked up in `.venv/bin`, then `node_modules/.bin`, then PATH. With none found the features return nothing and show no
error. The project folder is the nearest one with `pyrightconfig.json`, `pyproject.toml`, `setup.py` or `setup.cfg`, else
the repo root. Folders with over 500 Python files get no auto-imports from unopened files, since workspace mode holds
about 1 MB per file.

`/api/ts` also answers more than the desktop app asks for: references, rename, quick fixes, organize imports, call
hierarchy, inlay hints and semantic tokens. A save overwrites the file and keeps no copy of the old text.

## Settings

Settings > Editor has the code font size, tab size, insert spaces and word wrap (at 80 characters, or sooner in a narrow pane; on unless you turn it off; open files and diffs follow it, and with it off a long line scrolls sideways), kept in `gpui-settings.json`.

## Not in the desktop app

Following the agent's edits and opening files from its cards, comparing two files or with the saved text, Add to chat from a selection, rename symbol, references, quick fixes, snippets,
sticky scroll, a minimap, local history, auto save, format on save, changing encoding, line endings
or keys. [keyboard.md](keyboard.md) lists the keys it has.

## On the phone

- **Files** lists the folder and opens a file as text. A long press on a line picks it, taps on other lines stretch the
  pick, and Add to chat quotes `path:start-end` with the lines (`shared/fixtures/lines-quote.json`)
- A file path in a chat's reply (inline code or a link, with an optional `:line`) opens the file in a sheet at that line
  (`ui/FilePath.kt`, `shared/fixtures/file-path.json`). It is read through the chat whose transcript holds it, so
  relative and hidden-folder paths resolve against that chat's folder
- A Markdown file the agent writes gets a card in the chat, and the `open_file` tool shows a file card; a tap opens
  either in a sheet. A sketch shows as [itself](tools.md#sketches) instead. A long press on a rendered block offers Ask the agent and Edit (`workspace/DocEdit.kt`)
- The editing actions are off in read-only mode
