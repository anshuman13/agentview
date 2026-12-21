# Design language

AgentView is a desktop tool, and the web app is built on one design language modelled on VS Code's workbench: the
system font, four type sizes, 22px tree rows and 28px nav rows, square full-width rows on three solid list colours,
one Button, IconButton, ListRow, SectionHeader and Tooltip set, and one motion curve. Source control is the reference
screen; every other screen follows it.

Tokens live in `web/src/styles/tokens.css` (scales first, then the colour roles per theme); component styles live in
`web/src/styles/components/*.css` (the language parts in `language.css`); React components live in `web/src/ui` and
are imported only through its index (`ui/index.ts`). Features compose them and keep only layout in
`styles/features/*.css`; the enforcement tests (see Enforcement) keep it that way. The native Android app has its own
components in `nativeapp/ui/` and reads a frozen copy of the old tokens (see Phone (native Android)).

## Guidelines

The guidance lives once, in `docs/design/`, and renders on `/design/<slug>`:
- [Principles](design/principles.md): calm, content first, one accent, function first, say less, space not boxes
- [Voice and tone](design/voice.md): labels, value as meta, status words, errors, buttons and confirms
- [Layout and grid](design/layout.md): the workbench, page widths, spacing, folding, row density
- [Hierarchy and typography](design/hierarchy.md): which size where, weight and space over more sizes
- [Colour usage](design/colour-usage.md): surfaces, list colours, accent, status, profile, agent and area hues
- [Iconography](design/iconography.md): codicons and line icons, sizes, the action-to-icon table
- [Motion](design/motion-usage.md): the curve, the two durations, what moves, reduced motion
- [Accessibility](design/accessibility.md): contrast, focus, keyboard, labels and ARIA
- [Content patterns](design/patterns.md): empty states, errors, loading, confirmations and undo
- [Page templates](design/templates.md): list, detail, settings and dialog pages

## Principles

- **Quiet chrome, solid colours.** Surfaces and list colours are solid hex, never alpha layers, so a row looks the
  same on any pane. Hover is instant; nothing glows, lifts or bounces.
- **Square and full width.** Rows run edge to edge of their list with no radius, inset or card around them. Groups are
  separated by a SectionHeader, never by a box or a divider.
- **Dense and even.** Rows are 22px (trees) or 28px (navigation); controls are 26px (22px small). One trailing slot per
  row holds the state at rest and the actions on hover, in the same place, so nothing reflows.
- **Few sizes.** Four type sizes plus the reading size, two weights (400 and 600). Hierarchy comes from weight, case
  and space.
- **One accent.** Blue is for focus, the focused selection, links and the one primary action. Everything else is grey.
- **Keyboard first.** Every list is a roving tree with one tab stop, arrows, Home, End and type-ahead; every overlay
  closes on Esc and returns focus to its trigger.

## Foundations

### Type

| Token | Value | Use |
| --- | --- | --- |
| `--font-ui` | `'AV Straight Quotes', -apple-system, BlinkMacSystemFont, sans-serif` | all UI text and replies |
| `--font-code` | `ui-monospace, 'SF Mono', monospace` | code, diffs, terminal |
| `--text-meta` | 11px | SectionHeader labels (uppercase, 600), badges, captions, field hints |
| `--text-small` | 12px | buttons, descriptions, header lines, shortcuts, tooltips |
| `--text-body` | 13px | row labels, fields, menus, running UI text |
| `--text-title` | 16px | the one page or chat title (600) |
| `--text-reading` | 15px on `--text-reading-line` 21px | replies, messages and Markdown documents |

Weights are 400 and 600 only, written literally. `--code-fs` (13px) is the code size the user sets in Settings >
Appearance. Line heights are `--lh-*` ratios and `--line-*` pixel lines. `styles/typeLadder.test.ts` pins the four
sizes and the reading size and fails on any other font size in feature CSS. Text keeps the system font smoothing
(no `-webkit-font-smoothing: antialiased`, like VS Code's default), so light text on dark keeps its stroke weight.

Markdown (`.md`: replies, wiki and meeting pages) spaces paragraphs, lists, code and tables `--md-gap` (12px), list
items `--md-item-gap` (4px) and puts `--md-head-gap` (16px) above a heading. Tables draw row dividers only (`--border`
under each row), a 600 header with no fill, and scroll sideways when wide. Prose links are always underlined.

### Space and size

Space is `--space-2|4|6|8|12|16|24` (px). Feature CSS writes px only as `1px`; other values are a step or a `calc()`
of steps. `Stack` and `Inline` take a step as their `gap`.

| Token | Value | Use |
| --- | --- | --- |
| `--h-tree` | 22px | tree rows (Source control, explorer, transcript boxes), SectionHeaders, the status bar |
| `--h-nav` | 28px | navigation rows (chats, builds, Codex, wiki, settings lists) |
| `--h-control` | 26px | Buttons, fields, SegmentedControl |
| `--h-control-sm` | 22px | small Buttons, chips |
| `--h-header` | 35px | pane headers, the title bar, editor tab bar |
| `--w-trail` | 44px | a ListRow's trailing slot |
| `--icon` | 16px | codicons in rows and buttons (`--icon-sm` 14 to `--icon-hero` 40 for the rest) |

Layout widths: `--activitybar-w` 48px, `--sidebar-w` 300px, `--page-w` 760px (reading and settings pages),
`--column-w` 420px (dialogs, side columns), `--field-w` 360px (a lone field, small dialogs), `--list-pad` 16px page
margin.

**One pane inset.** `--pane-inset` (12px) is the left and right edge of everything in a pane. SectionHeader, ListRow
and a `block` SegmentedControl apply it themselves, so every header, field and first-level label in a pane starts on
that x and trailing counts and actions end on the same inset from the right. Tree levels indent `--indent` (8px)
from it; a row is the `--twistie` (16px) column, the 16px icon and `--icon-gap` (6px) before the label. Rows are square; SegmentedControl and TokenField keep 8px inner padding, so text never touches a border.
Feature CSS never sets horizontal padding on these parts: a context that needs another edge (a page column whose
headers sit flush with its text) sets `--pane-inset` on them instead, and a list that bleeds its row colour past the
text edge uses a `calc(-1 * var(--pane-inset))` margin. `ui/enforce.test.ts` (`css-part-padding`) fails a feature file
that pads them.

### Radius

| Token | Value | Use |
| --- | --- | --- |
| `--r-control` | 4px | buttons, fields, chips, tooltips, code blocks |
| `--r-menu` | 6px | menus and popovers |
| `--r-dialog` | 8px | dialogs, the composer, tiles |
| `--r-pill` | 999px | badges, toggles |
| `--r-round` | 50% | dots, avatars |

Rows have no radius.

### Surfaces and list colours

| Token | Dark | Light | Use |
| --- | --- | --- | --- |
| `--surf-bg` | #191919 | #ffffff | editor, main pane, pages, chat |
| `--surf-sidebar` | #222222 | #f3f3f3 | sidebar, editor tab strip, agents rail, chat rail, hub drawer |
| `--surf-chrome` | #141414 | #e8e8e8 | title bar, activity bar, status bar (the darkest of the three) |
| `--surf-panel` | #202020 | #f8f8f8 | terminal, tool output, code blocks |
| `--surf-overlay` | #262626 | #ffffff | menus, popovers, dialogs, tooltips, toasts |
| `--list-hover` | #2a2a2a | #ebebeb | hovered row, SegmentedControl track |
| `--list-selected` | #343434 | #e0e0e0 | selected row while its list is not focused, secondary Button, status bar item hover |
| `--list-focus-selected` | #112d50 | #dde8f9 | selected row in the focused list, a chip that is on |
| `--overlay-hover` | #333333 | #f0f0f0 | hovered or keyboard-focused menu item |

Borders (Orca O11): in the window only the activity bar and sidebar edges, the edge between the content and the chat
column and the status bar top carry a hairline; the editor tab strip and the terminal stand apart by their fill, the
chat header and build bar by space. Inside a list only the open chat's card has a border; controls (text fields, the
composer) keep theirs. Hover is a fill, never an outline.

`--selection` and `--selection-inactive` (VS Code's) colour selected text; the inactive one applies while the window is
blurred. `styles/tokens.test.ts` keeps surfaces and list colours solid 6-digit hex and checks `--fg` and `--fg-muted`
reach 4.5:1 on each. Three levels (6 Dec 2026): the sidebar is at least 1.10:1 from the page, chrome at least 1.08:1
from the sidebar and darkest in both themes, and each row and control state (hover, selected, focused selected, a
field, a secondary Button, a count badge) at least 1.06:1 from its surface and from the state before it; the same test
checks these ratios.

### Elevation

Only overlays cast a shadow: menus and popovers `--shadow-md`, dialogs `--shadow-lg`, tooltips `--shadow-sm`, each
with a 1px `--border`. Panes are told apart by surface colour, never by shadow. Stacking reads `--z-base` 1,
`--z-raised` 2, `--z-float` 5, `--z-overlay` 10, `--z-popover` 20 and `--z-sheet` 50; feature CSS has no numeric
z-index.

### Focus

`--focus-ring` is `1px solid --focus` (#257de0 dark, #005fb8 light, VS Code Light Modern), shown on `:focus-visible` only. Rows, tabs and fields draw it at
-1px (`--focus-offset-inset` -2px for edge-to-edge items); Buttons and IconButtons outset it (`--focus-offset`).

### Motion

One curve, `--curve` `cubic-bezier(0.2, 0, 0, 1)`, and two durations: `--t-quick` 100ms (Button and IconButton hover
fades, closing an overlay, tooltips) and `--t-open` 150ms (opening a menu, popover, dialog or toast).
`--t-hover-delay` 300ms delays the sash highlight. Row hover and selection are instant. Under
`prefers-reduced-motion: reduce` both durations are 0ms and base.css turns every transition and animation off.
`--motion-duration` 250ms with `--motion-ease-out` stays for the streamed-text fade and the sketch zoom; `--pulse*`
time the status dots, skeletons and the indeterminate Progress. How motion is used is in
[Motion](design/motion-usage.md).

## Colour roles

| Role | Token | Meaning |
| --- | --- | --- |
| on-surface | `--fg` | primary text and icons |
| muted | `--fg-muted` | descriptions, idle icons, placeholders (`--fg-faint` is an alias) |
| accent | `--accent`, `--accent-text`, `--accent-fill`, `--link` | interaction only |
| danger | `--err` | failed, late, destructive |
| warn | `--warn` | waiting, needs review |
| ok | `--ok` | done |
| agent | `--agent` | subagents, jobs |
| work, personal | `--work`, `--personal` | profile marks |
| graph lanes | `--graph-lane-1` to `--graph-lane-8` | commit lanes and their ref labels in File history, from the hue tokens |

| Token | Dark | Light | Use |
| --- | --- | --- | --- |
| `--fg` / `--fg-strong` | #efefef / #f7f7f7 | #191919 / #0f0f0f | text |
| `--fg-muted` | #aaaaaa | #616161 | secondary text, 6.5:1 or more on every dark surface (VS Code Dark Modern) |
| `--border` | #393a3a | #e5e5e5 | hairlines, overlay and field borders |
| `--border-strong` | #4a4a4a | #cfcfcf | focused raw inputs, chip outlines |
| `--field` | #2a2a2a | #ebebeb | field fill |
| `--scrim` | rgba(0,0,0,.6) | rgba(0,0,0,.5) | behind dialogs |
| `--ok` / `--warn` / `--err` | #3fb950 / #e49c06 / #f87f7f | #0a7218 / #855703 / #a42629 | status |
| `--accent-soft` / `--warn-soft` / `--err-soft` | 14% of the role | 14% of the role | Banner and Badge washes |
| `--accent-text` / `--accent-fill` | #7aa7f0 / #2f6bd8 | #2b59a8 / #2f6bd8 | links and text / primary fill |
| `--diff-add-bg` / `--diff-del-bg` | #9ccc2c33 / #ff000033 | #9ccc2c40 / #ff000033 | diff line backgrounds (VS Code) |

Blue is the single accent. Violet is the meeting area hue (`--c-meeting`) and the syntax keyword hue; no state or
interaction role is violet. Codex areas have a hue (tasks `--c-task`, meetings `--c-meeting`, wiki `--c-knowledge`,
jobs `--c-job`, travel `--c-travel`, finance `--c-finance`), each with a `-soft` wash at `--tint` (14%); they mark area
icons only, never text. `styles/contrast.test.ts` checks text colours on every `--surf-*` and `--fg`/`--fg-muted` on
the list colours in both themes.

### Code colours (4 Dec 2026)

All code (chat code blocks, tool input and output, edit and review diffs, Read output, the web editor and its diff
views, the phone's file view) is coloured in nine kinds, one `--syn-*` token each: keyword, string, operator, number
(also booleans), comment (italic), type, property, definition (the name a `function`, `fun`, `def`, `fn` or `func`
defines; YAML and INI keys), invalid. Web maps CodeMirror's `.tok-*` classes to the tokens in `base.css` (`kindOf` in
`ui/code/codeHighlight.tsx`); the editor uses the same classes, with no CodeMirror theme. Android maps its `Syn` kinds in
`synStyles` (`workspace/PagesUi.kt`). Fence tags and file names resolve to about 30 language ids through
`shared/text/codeLangs.ts` (Android `codeLang`), checked by `shared/fixtures/code-langs.json`; `shared/fixtures/code-colors.json`
holds one sample per language with the kinds both sides must give. Tool output that is a unified diff
(`shared/text/diffLines.ts`) shows added lines as string, removed as property and headers as comment. Text over 100 000
characters stays plain outside the editor.


## Worked example: Source control

Source control (`workspace/changes/Changes.tsx`, `Committed.tsx`, the commit box in `workspace/commit/CommitBox.tsx`) is the reference screen. Its own 35px "SOURCE CONTROL"
header carries the branch and refresh as IconButtons; under it the message TextField and a Commit SplitButton (Write
message and Review changes in its menu). Staged changes, Changes, Commits (with a "since main" picker as `meta`) and
Files are SectionHeaders over 22px ListRows in one RowList: file rows show the name, the folder dimmed as the
description and +/- counts (`tabular-nums`) in the trailing slot; commit rows the subject, then hash and age dimmed.
Stage or Unstage and More are the row actions, replacing the counts on hover. Hover and selection look the same in
all four sections.

## Components

`/design` is the design system site (`web/src/design/Site.tsx`): a side nav with an Overview, one page per guide in
`docs/design/` (rendered from the Markdown by `design/guides/GuidePage.tsx`, live Do / Don't examples from
`design/guides/examples.tsx`), one page per token group (colour, type,
spacing and size, radius, elevation, motion) and one page per component. It opens from Settings, About, in dev mode or
when the hub reports debug. A component page shows its live demo (`design/pages/<slug>.tsx`), a props table and a
Do / Don't pair from its record in `design/docs.ts`, whose `keys` list is type-checked against the component's own
props. Token pages list every token of their group from `tokens.css` (grouped in `design/tokens.ts`) with its live
value. The URL carries the state: `/design/<slug>?theme=light|dark`, both optional; unknown slugs show the Overview and
a query theme is not saved as the app theme. Features import every component from `ui/index.ts`, never from a file
inside `ui/` (Biome `noRestrictedImports`), and each component has a `<Name>Props` type there. A new component gets an export,
a doc record, a demo page and a section here.

### ListRow
`<ListRow size oneLine indent expanded icon label description trailing actions menu selected tip href disabled onClick>`
(`ui/ListRow.tsx`, `.lr`): square and full width, at least 22px (`tree`) or 28px (`nav`). Indent in 8px steps, a
twistie when `expanded` is set, a bare 16px icon 8px before the label, the label, then the description dimmed right
after it in the same flow. A long label and description wrap and the row grows; the twistie, icon and trailing slot
stay on the first line, and nothing reflows on hover. `oneLine` keeps a row to one cut line, only in windowed lists of
fixed-height rows (the file tree, commit rows): there a cut label shows its full text (or `tip`) as a Tooltip.
The trailing slot is at least `--w-trail`: `trailing` (badge, status letter, +/- counts) at rest and
`actions` (IconButtons) on hover or keyboard focus in the same place over the row colour, so nothing reflows; an
action slot holding an open menu stays shown. `menu` adds a More button and the same menu on right-click at the
pointer. The whole row is one hover and click target; Enter and Space click it. Hover is instant (`--list-hover`);
selected is `--list-selected`, and `--list-focus-selected` while the list has focus; the focus ring is 1px at -1px.
`<RowList label>` holds the rows as a `role="tree"` with one tab stop (the selected row, else the first), arrows,
Home, End and type-ahead (`ui/a11y`). Never stop keydown propagation inside a row: menus close on the document's Esc
handler.

### SectionHeader
`<SectionHeader label count meta actions open onToggle>` (`.sh`): at least 22px, uppercase `--text-meta` 600, a
twistie when it folds (instantly); a long label wraps and the header grows, the rest staying on the first line, `meta` always on the right (a branch, a base picker, a total), a count badge (`sectionCount`),
and `actions` on hover or focus. It is the only group separator: no boxes, no dividers. Android `SectionHeader` uses
the callout style and wraps its label too; `caps = true` gives the uppercase `Type.label` the Sessions tab uses.

### Pane
`<Pane header bodyRef>` (`ui/Pane.tsx`, `.pane`): every sidebar pane and page. The header (a PageHeader) sits outside
the one scroll area (`.pane-body`); parts inside apply `--pane-inset` themselves, so the pane has no padding of its
own. It sets `container-type: inline-size`, so container queries answer to the pane width, never the window. Between
groups, a SectionHeader after other content gets `--section-gap` (12px) above it.

### PageHeader
`<PageHeader title lead search actions>` (`.ph`): title (16px 600), search and actions on a 35px (`--h-header`) first
line on the pane inset. The search shrinks first, then a long title wraps and the header grows; search and actions
stay on the first line. `lead` holds a control before the title (the Lists menu on the phone width). Android
`PageHeader` is at least 64dp and wraps its title the same way.

### Toolbar
`<Toolbar actions label>` (`.tb`): header actions from a list of `{ icon, label, onClick, disabled }`; the first 3
show as 22px IconButtons, the rest go in a More menu in list order.

### FormRow
`<FormRow label hint value>` (`.fr`): one settings or form line on the pane inset, at least 34px: label and a
one-line dimmed hint on the left, a value and the control (children) at the end.

### SettingsRow
`<SettingsRow label hint value onClick>` (`ui/Pane.tsx`, `.sr`; Android `SettingsRow` in `ui/Structure.kt`): one
setting on an `--h-nav` row (Android 56dp, 72dp with a hint). Use it for every line of Settings; FormRow stays for
forms. Anatomy: label, a one-line muted hint that cuts when narrow, then one trailing control (children: a Switch or a
Select) or a muted value. With `onClick` the whole row is one button ending in the value and a chevron: a group in
the Settings list, or a choice on its own page. Do: group rows with chevrons, beside the picked group on a wide page.
Don't: two controls on one row, or a control repeated on another page (link to its row).

### Button
`<Button variant small icon loading href target>` (`ui/Button.tsx`, `.bt`): `primary` (`--accent-fill`), `secondary`
(`--list-selected`, the default), `ghost` or `danger`; 26px with 12px text and 4px 8px padding, 22px `small`. Hover
fades in over `--t-quick` on `--curve`, pressed is one step darker, disabled `--disabled` (0.4), `loading` spins the icon and disables
it, `href` renders a link with the button look. One primary per view.
`<SplitButton label icon onClick menu>` is a primary Button with a chevron that opens a Menu of related actions,
anchored to the whole split (Source control's Commit). `ShowAll` and `ShowToggle` are the small ghost "Show all N"
and fold buttons; `ShowMore` is the "Show N more of M" button after the first `ROW_CAP` (500) rows of a long list; `Pressable` is an unstyled button for custom tiles (`.tile`).

### IconButton
`<IconButton icon label toolbar on spin href>` (`.ib`): a 16px codicon in a 20px box (rows) or 22px (`toolbar`),
transparent until hover, which fades in an `--fg` layer at 10% over `--t-quick` (16% pressed); `on` marks a toggled
toolbar button; disabled `--disabled`. The label is the accessible name and always the Tooltip, so feature code needs no
`title=`. `<CopyButton text>` turns into a check and "Copied" for `COPIED_MS` (1200ms) and toasts only on failure.
`<PathIcon viewBox paths color>` (`ui/Icon.tsx`): a filled 16px icon from path data in its own colour, a `dim` path at
60%. Only for coloured glyphs such as the file and folder icons (`workspace/files/FileIcon.tsx`); every other icon is
an `Icon`.

### SegmentedControl
`<SegmentedControl label options value onChange>` (`.seg`): one pick from 2 to 6 short options on a 26px
`--list-hover` track; the picked option sits on the thumb (`--fg` 12% over the track in dark, `--surf-overlay` in
light). Options take an optional dimmed count. A radiogroup with one tab stop; Left, Right, Home and End move and pick.
Settings choices, Codex's Show switch, the search scope and the palette types use it.

### FilterBar
`<FilterBar type filters on onToggle>` (`.fb`, `ui/FilterBar.tsx`) is the one filter row wherever filters appear: the
type as a SegmentedControl, then toggle chips (22px, 1px border) that fill with `--list-focus-selected` and show a
check when on; the chips scroll sideways behind a fade. `<FilterChip on>` is one such chip standing alone.
`<TokenField tokens onRemove>` (`.tf`) is the 26px search field beside it: active filters show as removable Tokens
before the typed text, never as `due:today is:open`; Backspace at the start removes the last one. `splitFilters` and
`joinFilters` turn a query into tokens and text and back. Home, Search and Tasks use it.

### Token
`<Token label icon title onRemove>` (`.tok`, `ui/Token.tsx`): a 22px removable item with `--r-control`, a 16px
leading icon, 4px gaps, a label cut at the end with the full text in a Tooltip, and a 16px close icon in a 20px
IconButton; 4px left and 2px right padding. Composer attachments and TokenField filters use it; `keepFocus` keeps the
close button out of the tab order inside a field.

### Banner
`<Banner look icon action onClose>` (`.bn`, `ui/Banner.tsx`): one 28px line at the top of a pane body, on
`--accent-soft` (info), `--warn-soft` (warn) or `--err-soft` (err), from the pane inset. A 16px icon in the role
colour, `--fg` text cut at the end with a Tooltip, at most one action (a small Button or SplitButton) and an optional
close. Info and warn are `role="status"`, err is `role="alert"`. Hub sync, calendar sync, wiki pending claims, the
restart wait and the Mac switch use it; a feature never builds its own banner box.

### Kbd
`<Kbd>` (`.kbd`, `ui/Kbd.tsx`): a key in text, a button or a list; 11px `--fg-muted` text in a 1px `--border` with
`--r-control` and `0 4px` padding. Pass shortcuts through `keyText`. A raw `<kbd>` outside `ui/` fails Biome's
`noRestrictedElements`; Menu items show their shortcut with the `shortcut` prop.

### Field
The look of native inputs, textareas and selects outside the components: `--field` fill, no border at rest,
`--border-strong` while focused, the focus ring on keyboard focus, placeholder `--fg-muted`.

### TextField
`<TextField label hint error invalid size multiline rows bare>` (`ui/Forms.tsx`): a labelled input, or a textarea with
`multiline`, in the language field look (`.ui-text`): 26px, `--r-control`, 1px `--border`, `--field` fill, 13px
`--font-ui`, a 1px accent ring on focus. `FieldFrame` is the shared anatomy: label (12px 600, `--fg-muted`) above, one
hint line under it, and an `error` in `--err` that replaces the hint, sets `aria-invalid` and is read through
`aria-describedby` (`useFieldIds`). `bare` renders the control alone for composers and inline editors (add
`className="ui-text"` to keep the frame). The placeholder is the hint for short fields; an error always says what to
do.

### Select
`<Select label hint error size options bare>` (`ui/Forms.tsx`): a native `<select>` with the field fill,
`appearance: none` and a `chevron-down` codicon in `--fg-muted`, 26px (`md`). For one pick from 6 or more values; 2
to 6 short ones are a SegmentedControl. `bare` renders the native select alone, styled by className.

### Checkbox
`<Checkbox label hint error size>` (`ui/Forms.tsx`): a native 16px checkbox in `--accent-fill` (`accent-color`), the
label after it. For a yes/no saved with a form or several picks from a list; a setting that applies at once is a
Switch.

### Switch
`<Switch label hint size checked>` (`ui/Forms.tsx`): a checkbox with `role="switch"`, label first and a pill track at
the end (`--accent-fill` when on), moving over `--t-quick`. Only for on/off that applies at once, never for a choice
between two values (that is a SegmentedControl).

### RadioGroup
`<RadioGroup label name value options onChange size inline>` and `<Radio>` (`ui/Forms.tsx`): native radios sharing a
`name` inside a labelled `role="radiogroup"`, so arrow keys move and pick. Each option can carry a hint line. For 2 to
7 options that each need a hint; short options are a SegmentedControl.

### Menu
`<Menu trigger anchor onClose>` with `<MenuItem icon danger href shortcut>` and `<MenuSeparator>` (`ui/overlays/Menu.tsx`,
`components/menus.css`): `popover="manual"` in the top layer, placed in script (`placeMenu`: below with left edges
aligned, above only when it does not fit, right-aligned when it does not fit to the right, kept 2px inside the
viewport), on `--surf-overlay` with a 1px border, `--shadow-md` and `--r-menu`. Items are 26px (`--h-control`) with 4px side margins
and `--r-control`, `--overlay-hover` on hover and keyboard focus, the shortcut in 12px at 0.7, disabled `--disabled`; a danger
item is last, in `--err`. It fades and scales from 0.97 at the trigger corner over `--t-open`, not when opened by
keyboard, and focuses its first item only when opened by keyboard (`lastInputWasKeyboard`). Arrows, Home, End and
type-ahead move; Esc closes and refocuses the trigger; a press outside closes. `MoreMenu` is the kebab IconButton with
a Menu (`kebab-horizontal` everywhere). When any item has an icon, items without one keep the 16px icon column so
labels start at one x. Icons in menus follow [Iconography](design/iconography.md#menus).

### Popover
`<Popover trigger label placement width>` (`ui/overlays/Popover.tsx`): a non-modal box beside its trigger on the `popover`
attribute (top layer, light dismiss with Esc and a press outside); focus goes back to the trigger on close. On
`--surf-overlay` with a 1px border and `--r-menu`; it fades and moves 4px from the anchor over `--t-open`. For a few
settings that apply at once; commands go in a Menu, forms with Save in a Dialog.

### Dialog
`<Dialog title detail icon tone size alert modal bare heading actions onClose>` (`ui/overlays/Dialog.tsx`): a modal on native
`<dialog>.showModal()`, so the top layer makes the page inert and traps focus. `--surf-overlay`, 1px border,
`--r-dialog`, `--shadow-lg`, the scrim behind; sizes sm, md and lg take `--field-w`, `--column-w` and `--page-w`. It
fades and scales from 0.98 over `--t-open` and leaves over `--t-quick`. Title, one detail line, optional content, then
actions at the end with the primary last. Esc and a press on the scrim close it, then focus returns to the opener
(`useReturnFocus`). `alert` sets `role="alertdialog"`; `modal={false}` shows it in the page for docs; `bare` drops
the title, detail and actions so the children fill one scrolling box that takes `className`; `heading` on a bare
dialog puts the title back above the children, inset like the sheet's rows.

### Confirm
`<Confirm title detail action run onClose input? second? neutral? extra?>` (`ui/overlays/Confirm.tsx`), raised through `confirm()` in
`hub/view`: a Dialog with `alert`, icon, title, one detail line, an optional input (and a `second` one below it), Cancel and one action named by
its verb. Destructive by default (Button danger), `neutral` for a primary action. Focus on the action (or the input).

### QuickPick
`<QuickPick title items current anchor onPick onClose extra?>` (`ui/overlays/QuickPick.tsx`): a filtered list under an anchor
for long lists (models, repos), on the overlay surface with a 26px field and 24px rows. Type to filter, arrows move
without wrapping, Enter picks, Esc closes and refocuses the trigger. `<Overlay>` is its panel (the command palette and
the shortcuts list use it); `<Listbox>` is the `role="listbox"` list of a combobox whose field keeps focus (composer
`@`/`/` popup, wiki recipes, palette results).

### Tooltip
`<Tooltip text placement describe whenTruncated>` (`ui/overlays/Tooltip.tsx`): one 12px line on `--surf-overlay` with a 1px
border and `--shadow-sm` after `TOOLTIP_DELAY` (500ms) of hover, at once on keyboard focus; once one has hidden,
another within `TOOLTIP_SKIP` (300ms) shows at once. It sits in the top layer and is placed in script from the
trigger's box (`placeTip`: centred on the preferred side, flipped when that side has no room, kept 2px inside the
viewport). `whenTruncated` shows it only while the child's text is cut off; `OneLine` uses it for its full text. Esc hides it. The text is wired to the
child through `aria-describedby` (`describe={false}` when the label already says it). Only for icon-only buttons and
truncated text, never the only copy of needed information. The 500ms delay is not checked against VS Code.

### Toast
`toast(text, { undo, action, tone, ms })` and `<Toaster>` (`ui/overlays/Toast.tsx`): one short message at the bottom right, 16px
above the status bar (`--toast-offset`, as VS Code notifications) after a change, with Undo when it can be taken back; a new one replaces the last and restarts the
5s timer, which pauses while the toast is hovered or focused or the window is blurred. On `--surf-overlay`, rising
over `--t-open`. The one `<Toaster>` keeps a polite `role="status"` region mounted.

### Tabs
`<Tabs items value onChange label variant size id trailing>` and `<TabPanel tabs id>` (`ui/Data.tsx`): underline
tabs, `role="tablist"` with arrows, Home and End (`useRovingFocus`) and one tab stop. The picked tab is `--fg` with a
2px `--accent-fill` underline, the rest `--fg-muted`. `line` sits over a hairline; `bar` is the 35px editor strip on
`--surf-sidebar` with the picked tab on `--surf-bg` and close buttons shown on hover or when picked. Two to five short
nouns for views of one place, never navigation between pages.

### Table
`<Table columns rows rowKey label size onRow empty>` (`ui/Data.tsx`): dividers only (`--border` under each row, none
after the last), the header 600 with no fill and sticky, tabular figures, numbers `align: 'end'`. For numbers
compared across rows; a list of things with one title each is ListRows.

### Badge
`<Badge status label? reason? count?>` (`ui/Badge.tsx`, `.badge`): a 16px pill, 11px 600. The visible text is the
status word in sentence case, or "N word" with `count` ("2 failed").
- Seven words: waiting `--warn`; sent and done `--ok`; failed and late `--err`; skipped `--list-hover` with
  `--fg-muted`; new `--accent-fill`. Running shows "Running" or "Live" in `--accent-fill` with a dot.
- `label` replaces the word only for "Needs you", "To review", "Needs review" and "Held" on waiting, "Live" on
  running, "Near cap" on waiting, "Overdue" on late, and on a Memory file row "Conflicts", "In wiki" or "Stale".
- `reason` becomes the accessible name, never visible text.
- Count badges (activity bar, nav, SectionHeader count) are a raw `.badge` and hold only digits.
- One Badge per row, in the trailing slot. Static tags are `span.chip` (11px on `--list-hover`, `--r-control`).

### StateIcon
`<StateIcon state>` (`ui/Badge.tsx`, Android `StateIcon` in `ui/Badges.kt`): the one state icon set for Sessions chats and
builds, one glyph each: an amber (`--warn`) arc spinner for working, an amber question mark for needs a yes, a green
(`--ok`) dot for done and unread, a red (`--err`) dot for failed, with the word as tooltip and accessible name; `null`
(idle) keeps the box empty (12px on web, 16dp on Android). States come from `shared/chat/sessionRow.ts` (`RowState`).
`<StateCount n label>` (Android `StateCount`) is the count pill of chats working or waiting (the arc and a mono
number on `--warn-soft`, Android `warnContainer`), on a collapsed project header.
- State shows by the icon, never by a word in the row.

### EmptyState
`<EmptyState icon title hint action size look>` (`ui/EmptyState.tsx`): `look="line"` is the language form, one 13px
`--fg-muted` line with an optional icon and at most one action (a small Button), used inside panes and lists. The
centred form (a bare `--icon-xl` icon, title, one hint line) is for a whole empty view. Copy: a sentence-case noun
phrase with no trailing period ("No past meetings yet"). `SearchBox` is the small filter field of a list.

### Skeleton
`<LoadingBar>` (`ui/Skeleton.tsx`) is the loading state: a 2px bar along the top of a `position: relative` panel,
shown only after 150ms. `<Loading text>` puts it in a `.ui-loading` box with one line. `Skeleton` rows (28px,
`--list-hover`, shimmer over `--pulse`) stand in for a list's rows where their shape matters. There are no centred
spinners.

### Spinner
`<Spinner size label>`: the neutral `loading` codicon in `--fg-muted`, decorative unless `label` makes it a
`role="status"`. Only inline (a Button's `loading`, a row's state), never centred on a pane. Still under reduced
motion.

### Progress
`<Progress value max label size tone>` (`ui/Data.tsx`): a pill bar 2px (sm) or 4px (md) on `--list-hover`, filled
`--accent-fill` (or `--ok`, `--fg-muted`); `role="progressbar"` with `aria-valuenow` when `value` is given, else an
indeterminate segment sliding over `--pulse`. Show the count beside it ("3 of 4").

### Avatar
`<Avatar name src size>` (`ui/Data.tsx`): round, `--avatar-sm/md/lg` (20, 28, 40); the picture, else up to two
initials on a tint of the name hue (`shared/text/nameHue`). `role="img"` named by `name`.

### Stack
`<Stack gap align as>` (`ui/Layout.tsx`): a column with a gap from the `--space-*` steps (`gap="12"` is 12px, default
12); children stretch. Features use it instead of `display: flex; flex-direction: column` rules. Runtime values (a
drag position, a fill percentage) reach CSS only through `style={cssVars({ '--x': value })}`.

### Inline
`<Inline gap wrap justify align>` (`ui/Layout.tsx`): a centred row with a `--space-*` gap (default 8), `wrap` for
chip runs, `justify="between"` for a title and its one action.

### Text
`<Text role tone as>` (`ui/Text.tsx`, `components/type.css`): body 13px, meta 12px muted, caption 11px
muted, label 12px 600, reading 15/21px; tones default, muted, danger, ok. Danger and ok always pair with a word. Text
wraps; it has no truncate prop. Text that must stay on one line is a `OneLine`.

### Heading
`<Heading level role>` (`ui/Text.tsx`): `level` sets h1 to h4, `role` the look: `title` (and `large-title`)
16px 600, `headline` 13px 600, `section` 12px muted. One title per page; SectionHeaders carry the groups. A heading
wraps; Android `Heading` and `Text` lost their `truncate` parameter too.

### OneLine
`<OneLine full inRow>` (`ui/OneLine.tsx`, `.ui-oneline` in `components/type.css`): text wraps by default, and
`OneLine` is the one way to keep text on one line. Allowed kinds: editor and terminal tabs, status bar items, quick
input rows, chart axis and legend labels, heatmap tiles, buttons, badges, chips, and file paths in tree rows. When the
text is cut it shows in full in a Tooltip on hover or keyboard focus, and a click or Enter on the text opens it in
place to wrap (`.ui-oneline-open`); a second one folds it. With `inRow`, in a row that already opens a page, the row
is the route and only the Tooltip applies. Text that fits is plain text: no Tooltip, no toggle. `full` gives the
Tooltip text when the children are not a string. `OneLineView` is its markup for a known state, so a test
renders it without a browser. Android `OneLine(text, style, color, inRow, popup)`
(`ui/Components.kt`) does the same by touch: a tap opens a cut text to wrap and a second tap folds it; inside a
clickable row (`inRow`) the row keeps its tap and a long-press shows the full text in a popup (`popup = false` where
the row's long-press is its menu). Android `ListRow` wraps its title and meta; `oneLine = true` puts both through
`OneLine`, and `clamp` cuts the title only where a tap on the row shows it all (wiki claim rows, More rows). Every cut
is listed with its route in `web/src/styles/oneLine.ts` and Android `OneLineAllow.kt`, and `oneLine.test.ts` and
`OneLineTest.kt` fail on a cut that is not.

### Link
`<Link href external quiet>` (`ui/Text.tsx`): an inline `<a>` in `--link`, underline on hover, the focus ring.
`external` opens a new tab with `rel="noopener noreferrer"`; `quiet` inherits the text colour with a `--border-strong`
underline. A Link goes somewhere; an action is a Button.

### LineChart
`<LineChart series format label markers baseline log area>` (`ui/charts/LineChart.tsx`, Android `ui/Charts.kt`):
change over time, with `CurveChart` for evenly spaced categories. `area` fills under a single series (the AreaChart).
Up to 3 named series get end labels in a gutter right of the plot, centred on each last value, so no label covers a line.
Rules in [Charts](#charts).

### BarChart
`<BarChart rows format label onSelect plain>` (`ui/charts/BarChart.tsx`): signed horizontal bars from one zero line; with
`onSelect` each row is a button (48dp on Android) that opens its key, as the Finance sector bars do. `plain` drops the
sign and gain or loss colour for amounts such as tokens per day (one accent-fill bar). `PairBars` puts
one thin bar per series in each row. A row label stays one line: on web the row Tooltip shows it with its value, on
Android it is a `OneLine`. Rules in [Charts](#charts).

### ShareBar
`<ShareBar label rows format min>` (`ui/charts/ShareBar.tsx`): shares of a whole as one split bar and a row per share;
used in place of a donut. Each share's name is a `OneLine`.

### Sparkline
`<Sparkline closes up>` (`ui/charts/Sparkline.tsx`): a small trend line in a row, gain or loss by direction.

### Treemap
`<Treemap tiles label onOpen>` with `<HeatLegend>` above (`ui/charts/Treemap.tsx`): tiles sized by value on the heat
steps. Rules under Heat scale and Treemap in [Charts](#charts).

### Axis (chart parts)
`<Axis dir ends>`, `<Legend items>`, `<ChartTooltip x title rows>`, `<ChartEmpty text>`, `<ChartLoading text>` and
`<Swatch color>` (`ui/charts/parts.tsx`): the parts every chart uses. A feature builds a chart from these and the chart
components, never from its own `<svg>` or Canvas.

### StatTile
`<StatTile label value change note tone>` (`ui/stats/Stat.tsx`, Android `StatTile` in `ui/Data.kt`): one number and the
change that explains it, beside the one chart it belongs to. Anatomy: a muted label, the value at `--text-title` 600
with tabular figures, then one muted line of the change and a note (the range). `change` comes from
`statChange(value, base)`: a signed percent with one decimal in `--gain` or `--loss`, `0.0%` muted when it rounds to
zero, nothing without a base (`shared/fixtures/stat-change.json`, run by `ui/stats/rules.test.ts` and Android
`StatsTest`). `tone` colours the value itself for a number that is a gain or loss on its own (realised gains). Do: one tile beside one chart. Don't: a row of tiles, or a change shown by colour alone.

### Meter
`<Meter label value limit amount meta mark near>` (`ui/stats/Stat.tsx`, Android `Meter` in `ui/Data.kt`): how much of a
limit is used (usage limits, a budget); progress through a task is Progress. Anatomy: label and amount (the percent by
default) on one line, a 4px pill track, one muted meta line such as the reset time; `mark` draws a thin `--fg-muted`
line at a value. `meterState(value, limit)` gives the filled fraction and the state: `--accent-fill` below 90% of the
limit (or `near`, the usage strip and Android usage line use 0.95), `--warn` from there, `--err` at or past it
(`shared/fixtures/meter-state.json`, run on both sides). The strip hides the label line (`.mt-strip`). The track
has `role="meter"` with its value and limit. Do: one Meter per limit with its reset time. Don't: a gauge or ring drawn
by the feature, or the warn colour spread to the label.

### KeyValueList
`<KeyValueList items label>` (`ui/stats/KeyValue.tsx`, `.kv`, Android `KeyValueList` in `ui/Data.kt`): facts about one
thing (a stock, an account, a trip). Anatomy: one `--h-nav` row per fact on the pane inset, the label muted on the
left, the value right-aligned with tabular figures; a value may take the `gain`, `loss` or `muted` tone, with a sign or
word in its text. Do: the facts under a stock's one chart. Don't: a grid of fact cards, or two values on one row.

### TimelineRow
`<TimelineRow time title meta icon last selected onClick>` (`ui/stats/TimelineRow.tsx`, `.tl`, Android `TimelineRow`
in `ui/Data.kt`): one step of an itinerary or an activity log. Anatomy: the time in a fixed muted column, a dot (or a
codicon) on a hairline rail that joins consecutive rows, then the title and one muted meta line. `last` ends the rail;
with `onClick` the whole row is the target. Group the rows under a SectionHeader per day. Do: an itinerary as rows by
day. Don't: a card per step, or a second meta line.

### ApprovalCard
`<ApprovalCard title facts text act onAct onNotNow onEdit busy error quiet extra>` (`ui/ApprovalCard.tsx`,
`.approval`, Android `ApprovalCard` in `ui/Cards.kt`): every yes or no Codex asks. Anatomy: one `--surf-panel` panel, a
muted header line with the pencil (Edit) at its end, the facts (To, Subject, Attachment) as muted label and value
lines, the exact text that will go out, then Not now (ghost) and one primary button named for the act ("Send",
"Create", "Post"); an error is one line above the buttons and the act becomes Retry. `quiet` makes the act secondary
(a holding note). Used by a task's suggested replies (a SegmentedControl in `extra` picks among up to 3), meeting
actions and Autopilot dry runs. Do: the exact text and one named act. Don't: Yes/No, Approve, or a second layout for
one kind of approval.

### AskCard
`<AskCard icon title meta muted>` and `<AskHead icon title meta muted>` (`ui/ApprovalCard.tsx`, `.ask-card`, Android
`AskCard` in `ui/Cards.kt`): the card a chat asks with, the one shape for a pending permission, a plan, a question, an
Auto mode block and a review of changes. Anatomy: ApprovalCard's `--surf-panel` panel, one header line (a small muted
codicon, the title in body semibold, or a muted label with `muted`, and `meta` at its end over a hairline), then the
body and its buttons. AskHead is the same header line for a part inside the card (a file in a review). Do: every chat
ask in this card. Don't: a local card head, or an ApprovalCard for a tool permission (it has no single text to send).

### Tile
`<Tile more ref>` (`ui/Tile.tsx`, `.ui-tile` and `.ui-tile-more`, Android `Tile` in `ui/Cards.kt`): a Board card. The
`--surf-sidebar` fill, `--r-dialog` radius, `--space-12` padding, the whole tile a button with `--list-hover` on hover
and `--list-focus-selected` on keyboard focus. `more` sits over the top right corner on the tile's own fill and shows on
hover, focus or while its menu is open. Android `IconTile` is the wiki's tinted page and note glyph. Do: one tile per
Board card. Don't: a tile for a list item; lists are ListRows.

## Helpers

Small parts in `ui/` that are not in the index and have no page; features import them from their file.
- `Hl` (`ui/util.tsx`): text with the fuzzy-match characters bold, for palette, switcher and search results.
- `Spans` and `Output` (`ui/code/codeHighlight.tsx`): one highlighted line's spans; tool output coloured as JSON or a
  diff when it looks like one, plain when very long.
- `SearchedOutput` (`ui/code/SearchedOutput.tsx`): long output with a find field, match count and next and previous.
- `Patch` and `Counts` (`ui/code/DiffFiles.tsx`): one file's patch as coloured lines; `+a -d` counts for a row's trailing slot.
- `RowGap` (`ui/hooks/useRowSlice.tsx`): the space of the rows a windowed list leaves out above or below its slice.
- `WindowMore` (`ui/hooks/useWindow.tsx`): a ShowToggle for the rows past the shown count, nothing when all show.

## Patterns

Rules for how content is laid out, on top of the components. A spec that touches Home, a report or a list says which
pattern it follows. Anything the hub generates for the UI follows these too.

### Lists
A list is SectionHeaders over ListRows in one RowList, square and full width: no card, no inset, no divider. On a
page (Codex, wiki, settings) rows bleed 8px past the page column so their text lines up with the header text. A row
carries at most two visible actions (the primary and More); the rest are in the More menu, which right-click also
opens. See [Layout and grid](design/layout.md#row-density).

### Report card (digest, brief, summary)
What the hub produced about a period: the day digest, the morning brief, the away digest, a meeting summary.
- The hub writes structured rows (a JSON `rows` field, or one object per line), never a pre-wrapped text block with
  URLs in it. The UI never renders `pre-wrap` text from the hub.
- The header is a SectionHeader: a short title ("Today in Slack"), quiet count Badges per outcome ("1 sent",
  "9 skipped") and the time as `meta`.
- One ListRow per thing: the label is the person or subject, the description the chat and one short reason, the
  trailing slot a status Badge. The whole row opens the thing in the app; an external link is one IconButton with the
  `link-external` icon, at most one per row.
- Groups that need no action (skipped, done, dry run) fold behind their count; groups that do (failed, waiting) are
  open. Folded shows the first 3 rows and "Show all N". Open state is remembered per card id.
- A dismiss is an IconButton "close" in the header, scoped to that one card.

### Home
The day at a glance: the greeting, the status line and Today, nothing else. The title is
16px 600 with no area tile; one FilterBar row and a TokenField search sit under it. A block with nothing in it is not
rendered. There is no Needs you group; what waits on me is a task. Today lists the Morning brief until opened, then
today's meetings and the open tasks due today or overdue, seven rows, then "Show all N".

### Board
The planning board (`web/src/hub/board/`, [Board](features/hub.md)) is columns of tiles on `--surf-bg`, each column
a SectionHeader with its state icon, count and limit over a list with one tab stop.
- **Tile**: the `ui` [Tile](#tile): `--surf-sidebar` fill, `--r-dialog` radius, `--space-12` padding, `--list-hover` on hover and
  `--list-focus-selected` on keyboard focus. A muted context row (repo, spec), then the 16px state icon and
  the `--text-body` title; both wrap in full and the tile grows. The More button shows on hover or
  focus at the top right over the tile colour, so nothing reflows. Every tile in a column has the same width.
- **Meta row**: `--space-8` under the title, plain `--fg-muted` text, never filled chips (a filled chip vanishes on a
  hovered tile). Each item is a 14px icon, `--space-4`, `--text-small` text, `--space-12` apart on one baseline with
  tabular figures; spec progress is the small Progress bar with its count, and tokens over the estimate are `--warn`.
- **Drag**: a pointer drag in the board folder, no library. The dragged tile is an overlay (`--surf-overlay`,
  `--hairline`, `--shadow-md`), its slot keeps its height in `--list-hover`, and the drop place is a 2px `--focus`
  line; the target column gets no fill. Alt with an arrow and the menu's Move to do the same from the keyboard.
- **List**: a SectionHeader per column and one nav ListRow per card (state icon, title, repo as description, tokens
  trailing at rest and the actions on hover).
- **Phone**: the same tile in Material: `surface` on `bg`, 16dp padding, 8dp apart, at least 56dp high, columns the
  screen width minus the margin and a 32dp peek, snapping per column. Long press picks a tile up to drag (see
  [Interaction](#interaction)).

### Page shell
Codex pages and the Deploy, MCP and GitHub lists are `.wk` > `.wk-scroll` > `.mt-page` on `--surf-bg` and add no
wrapper, padding or background of their own. The workbench is the 48px activity bar, the sidebar on `--surf-sidebar`
with 4px sashes, the editor on `--surf-bg` and the 22px status bar; in Tauri a 35px title bar holds the traffic
lights. Min sizes and narrow widths are in [Layout](design/layout.md#min-sizes-and-overflow).

### Status language and writing
See [Voice and tone](design/voice.md).

## Charts

Rules for every chart on web and Android (Finance value, stock price, gain bars, allocation, VIX term, sparklines), from the dataviz skill and the chart tokens (29 Nov 2026). Web code is in `web/src/ui/charts/` (exported from `web/src/ui`): `LineChart` (with `area` for an AreaChart, and `CurveChart`), `BarChart` and `PairBars`, `ShareBar`, `Sparkline`, `Treemap` and `HeatLegend`, the parts `Axis`, `Legend`, `ChartTooltip`, `ChartEmpty`, `ChartLoading` and `Swatch`, and the maths in `plot.ts`; styles in `styles/components/charts.css`. Android has the same set in `nativeapp/ui/Charts.kt`. Gallery pages: `/design/linechart`, `barchart`, `sharebar`, `sparkline`, `treemap`, `chartparts`.

Form:
- Change over time is a line, a comparison of amounts is a horizontal bar, shares of a whole are share bars. A single number is a stat, not a chart.
- One y-axis. Two measures of different scale are two charts or rebased to a common base (portfolio vs SPY and QQQ is indexed to 100 at the range start).

Colour:
- Series take `--chart-1..6` (Android `chart1..6`) in token order, by entity, never by rank: portfolio `--chart-1` (blue), SPY `--chart-2` (orange), QQQ `--chart-3` (aqua), then yellow, magenta, violet; holdings, currencies and sectors in share bars take the same order. A filter that drops a series does not repaint the rest. The palette never cycles: a 7th row gets `--fg-muted` (`chartColor`), so long lists should fold into "Other". `shared/fixtures/chart-colours.json` holds the order and each theme's hex; `styles/contrast.test.ts` and Android `ContrastTest` check the tokens against it and that series marked as line marks reach 3:1 on the surface.
- Gain and loss are `--gain` and `--loss` (Android `gain`, `loss`), not the status `--ok`/`--err`: numbers, gain bars and sparklines. Both reach 4.5:1 as text (light `#1a7f37`/`#cf222e`, dark `#3fb950`/`#f47067`) and always carry a sign or a word as well (`+1 240 kr`, `-3.2%`, "Loss"), since red and green alone fail for colour-blind readers. Gains and losses sit on either side of one zero baseline.
- Baselines and gridlines are `--chart-grid`; the crosshair and the "Prev close" line are `--fg-muted`. Stale account data and the VIX stress note use `--warn`, always as text.
- Text is `--fg` or `--fg-muted`, never a series colour; a coloured line, dot or swatch beside it carries identity.
- Both themes come from tokens only; no hex in chart code. Each theme has its own hue steps.
- `validate_palette.js` (29 Nov 2026) passes every check for the six series in both themes: dark on `#202020` worst adjacent CVD 8.4 (yellow/aqua), normal vision 19.3, all at least 3:1; light on `#f7f7f7` CVD 9.1, normal vision 19.6. Light orange, aqua, yellow and magenta sit under 3:1 on the light surface, so every series is direct-labelled or listed with its value (the relief rule). The first three (portfolio, SPY, QQQ) also pass all-pairs, as one line chart shows them together.

Marks:
- Lines 2px, round joins; markers at least 8px with a 2px `--surf-bg` ring. Bars 4px rounded at the data end, square at the baseline, 2px gap between bars and between share segments.
- Trade markers: an up triangle for a buy, a down triangle for a sell, in `--fg` with the `--surf-bg` ring.
- Sparklines are 1.5px, no axis or labels, coloured `--gain` or `--loss` by the period's direction (`sparkline().up`), neutral `--fg-muted` when unknown.

Axes and labels (no chart junk):
- One quiet axis: min and max value labels in Caption `--fg-muted`, start and end dates under the first and last point (end labels sit in a gutter beside the plot, not over the dates). No gridlines beyond one `--chart-grid` baseline (zero for gain bars, the range start for rebased lines). No chart borders, shadows or 3D, and no fill under a line except `area` on a single series.
- At most 3 series: label each directly at its line end with its name, no legend. More than 3: a legend row of swatch and name above the plot, in series order.
- Never a number on every point; the hover or tap readout carries values.
- Log axis: a Linear / Log toggle (remembered per device) on price charts only, never on gain bars, rebased lines or anything that crosses zero. On Log, equal vertical distances are equal percentage moves; the min and max labels stay actual prices, and the toggle's state is always visible so a reader knows which scale they see. Use it for long ranges (5Y, 10Y) where a linear axis flattens the early years.

Heat scale (heatmap tiles, 29 Nov 2026):
- Seven diverging steps for `heatStep(dayPct)` -3..3 (cut at ±0.25, ±1, ±2%): `--heat-loss-3`, `--heat-loss-2`, `--heat-loss-1`, `--heat-0`, `--heat-gain-1`, `--heat-gain-2`, `--heat-gain-3` (Android `heatLoss3` ... `heatGain3`). Tile text is `--heat-ink` (`heatInk`) on every step.
- Two hues and a grey midpoint: gains teal (OKLCH hue 185), losses red-orange (hue 35), neutral grey. The hues are not `--gain` / `--loss` green and red: those two collapse for deuteranopes at equal lightness, which is all a diverging scale has.
- Light: `#f5967e` `#e77b60` `#da6042` (loss 1..3), `#dedede`, `#47c3b5` `#00aea0` `#00998b` (gain 1..3), ink `#191919`. Dark: `#883724` `#a14731` `#ba573e`, `#333333`, `#005d54` `#007067` `#04857a`, ink `#ffffff`. Larger moves sit further from the surface: darker in light, brighter in dark.
- `validate_palette.js --ordinal` passes for each arm in both themes (light on `#f7f7f7`, dark on `#202020`): one hue, monotone lightness, adjacent gaps at least 0.06, step 1 at least 2:1 against the surface. Same-size gain/loss pairs pass the categorical CVD check (worst 8.2 dark, 8.6 light) and normal vision (worst 18.6). Ink meets 4.5:1 on every step (worst 4.5 dark gain 3, 4.8 light loss 3).
- Colour is never the only signal: a legend row (-2%, -1%, 0, +1%, +2%) sits above the heatmap, and every tile carries its signed day % as text or in its readout.

Treemap (heatmap of companies):
- Squarified layout (`treemap(tiles, w, h)`), tiles sized by market cap in USD, biggest first from the top left. A tile without a size is left out and counted in a "N not sized" line under it; the table view lists every row.
- 2px `--surf-bg` gap between tiles, no borders, radius 4px on the outer corners only.
- Labels in `--heat-ink`, centred: symbol and signed day % when the tile is at least 56x36px, the symbol alone down to 32x20px, nothing below (the tile still opens on hover or tap). Never truncate a symbol; drop the label instead.
- On web, hover shows a readout (name, last price, signed day %); on Android the tile's content description carries the same. A click or tap opens the detail page.
- A Heatmap / Table toggle sits above, remembered per device; the table is the accessible view with the same numbers.

Interaction:
- Web: a crosshair with a readout (date, each series' value) on hover over a line; a per-bar readout on hover over a bar. The hit target is the full plot height, not the 2px line.
- Android: tap or drag on the plot shows the same readout; it clears on lift or a tap outside.
- Ranges (1M / 6M / 1Y / 2Y, or 1M / 1Y / All) are a SegmentedControl above the chart; the default is chosen per chart in the spec.
- An empty range shows a one-line empty state in place of the plot, not an empty axis.

## Desktop app (GPUI)

The GPUI desktop app (`desktop/app`) follows this design language. Its tokens are a frozen copy of the web tokens in
`desktop/app/src/theme/tokens.rs` (colours for dark and light, type sizes, the 2 to 24px spacing steps, row and control
heights, radii), picked from the macOS appearance or the Settings theme; web token changes do not reach it by
themselves. Pages are built from gpui-component widgets (Button, Checkbox, Switch, Input, TextView for Markdown) and a
few shared pieces: `ops::header` (page header), `finance::view::section` (section header), `ops::row` (row),
`hub::wiki::index::nav` (clickable row), `finance::view::value_row`, `finance::view::{stat, stats}` (stat tiles),
`Finance::seg` and `settings::view::seg` (segmented choice), `finance::view::{note, error_line}` and
`finance::view::{line_chart, spark}`. Reuse these before writing a new one; a new shared piece goes on the Design
system page's Components list (`desktop/app/src/design/components.rs`), which shows each with a live demo and its path.
The code font size comes from `code_size()` (Settings > Editor), not a constant.

## Phone (native Android)

Rules for the native app in `android/`. It keeps its own Material look and does not follow the desktop design language. Its tokens come from `android/tokens.css`, a frozen copy of the web tokens from before the design language (5 Dec 2026): `generateTokens` reads it, and TokenGen applies `NATIVE_OVERRIDES`, `NATIVE_COLORS`, `NATIVE_SIZES` and `NATIVE_TYPE` on top and leaves out the tokens no Android code reads (`DROP`), so `Tokens.kt` stays generated and web token changes never reach Android. Never edit `android/tokens.css` to follow the web; change Android values in TokenGen. Screens follow the same [Content patterns](design/patterns.md) as the web.

### Foundations
- **Spacing** is on the 4dp grid: sp2 4, sp4 8, sp6 12, sp8 16, sp12 24, sp16 32. Two 2dp tokens sit off the grid: `gapXs` for tight gaps and `strokeBold` for line widths. sp1, sp3, sp5 and sp7 exist only so old call sites compile; new code does not use them. The screen margin is 16dp (`listPad`) on both sides and groups sit 24dp apart.
- **Touch targets** are 48dp with 8dp between targets. Painted controls may be smaller (Chip 32, Button sm 32) and reach 48 through `minimumInteractiveComponentSize`.
- **Icons** are 24dp as standard (IconBtn, nav, FAB, row leading, search), 20 inline in text and 18 in chips and buttons. Menu items use 24.
- **Rows** are 56dp with a title only and 72dp with meta; three-line rows grow to about 88dp. Leading element and text are 16dp apart.
- **Row ends**: ListRow keeps a 16dp end margin, the same as its start. A trailing IconBtn, MoreButton or Chevron is a 48dp box that reaches 8dp into that margin, so every trailing glyph in a list sits on one line while text, badges and buttons end at the margin.
- **Type** is on a 4dp line grid. Reading text is never below 14sp; 12sp is for badges, nav labels and captions. Text uses `fg` or `fgMuted`, never `fgFaint` (3.3:1 to 3.9:1 on bg and surface, below 4.5:1), which is for icons and disabled states.

| Role | Size/line | Weight |
|---|---|---|
| largeTitle | 32/40 | 700 |
| display | 28/36 | 700 |
| title | 22/28 | 700 |
| headline, body | 16/24 | 600, 400 |
| reading | 16/24 | 400 |
| callout | 14/20 | 500 |
| subheadline, meta, footnote | 14/20 | 400 |
| caption | 12/16 | 400 |
| label | 12/16 | 500 |
| Mono | 14/20 | 400 |

- **Chat header** (`ChatHeader`) is 64dp: a hamburger that opens the Sessions tab, a centred one-line headline title over the muted repo, New chat (the Sessions New chat sheet for this chat's repo) and the chat menu. The Sessions tab bar (`PillTabBar` below 840dp) is a floating `surface` pill with a 1px `border`, icon above label and a neutral `selected` pill on the active tab (#E0E0E0 light, #444545 dark measured); the rail from 840dp takes the same indicator. A selected ListRow is `selected` too, with `fgMutedSelected` meta. The composer is a pill: round Add, field, mic, SendAt when typed, and the round Send, Stop or Talk button (hold or tap; `HOLD_MS`).
- **Header** is at least 64dp with a 22sp title that wraps and an optional muted subheadline subtitle, and at most one action on a page (more go in a More menu). The scope chip shows only on tab roots, never on a page with a back button. Codex roots have no chip: a Lists button (`menu`, opening the drawer) replaces Back, and the profile label is muted text after the title (`PageHeader` `trailing`).
- **Sheet** opens with a title row (56dp, 22sp, an optional count and one trailing icon action), and its rows sit in Groups.
- **Menu icons** are 24dp, and a menu opened from a kebab keeps 12dp from the screen edge.
- **Show all and Copy**: a folded list ends in `ShowAll` (plain small "Show all N" button after the Group, never a row inside it). Copying goes through `rememberCopyText()`, which shows "<what> copied"; only `ui/` calls `setText` (`UiRulesTest`).
- **Loading and EmptyState**: a loading page shows `Loading` (spinner and one line). A page-level EmptyState has an icon and `small = false`. It fills the height it is given and sits in its middle; in a LazyColumn wrap it in `Box(Modifier.fillParentMaxSize())`. A section's EmptyState is small and sits under its SectionHeader, never inside a Group.

- **Separation** is by tone (see Colour below): `bg` page, `surface` for bars and cards, `raised` for menus and dialogs. Hairlines only sit between rows of a group.
- **Reading width**: the Codex tab and the list pages of More (Settings, MCP, Pull Requests, Deploy, Travel; `cappedRoute` in `app/Tabs.kt`) sit in a centred column of at most `pageMax` (760dp, as web's `.assistant`) on wider windows. Codex caps its content inside `CodexScreen`, so the Add task button and the snackbar keep the full width. Chat, Sessions, agent and work screens and the tools (Files, Source Control, Terminal, Sketches) use the full width.

### Colour
Colours are Material 3 roles. `NATIVE_COLORS` in TokenGen sets each value for both themes (Claude desktop neutrals as of 26 Nov 2026, until Claude Android is sampled), and `Theme.kt` maps every `colorScheme` slot, so Switch, pickers, dialogs and sheets need no call-site colours.

| Role | Token | Dark | Light | Use |
|---|---|---|---|---|
| background | `bg` | #191919 | #FFFFFF | page |
| containerLowest | `containerLowest` | #151515 | #FFFFFF | code, diff and output wells |
| containerLow | `containerLow` | #1E1E1E | #F9F9F9 | sheets |
| container | `surface` / `groupCard` | #232424 / #202020 | #FCFCFC / #F7F7F7 | grouped cards, nav bar, rail, tool result cards, terminal |
| containerHigh | `raised` | #303030 | #FFFFFF | composer, menus, dialogs, pickers, active tab |
| containerHighest | `sunken` / `hover` | #363636 / #343434 | #F3F3F3 / #EFEFF0 | text fields, Gray button, Default and Quiet badges, empty-state icon disc |
| onSurface | `fg`, `fgStrong` | #EFEFEF / #F7F7F7 | #191919 / #0F0F0F | text |
| onSurfaceVariant | `fgMuted`, `metaFg` | #A0A0A0 | #666666 | secondary text |
| outline | `fgFaint` / `borderStrong` | #9A9A9A / #858585 | #6B6B6B / #767676 | icons, disabled, check rings; never text |
| outlineVariant | `border` / `borderCard` | #393A3A / #2B2B2B | #E2E2E3 / #EBEBEB | hairlines |
| primary | `accent`, `accentText`, `link` | #7AA7F0 | #2B59A8 | links, selection, focus |
| primary fill | `accentFill` | #7AA7F0 | #2F6BD8 | primary button |
| onPrimary | `onAccent` | #0B2350 | #FFFFFF | text on the fill |
| primaryContainer | `primaryContainer` | #1D3B6E | #D8E4FF | FAB |
| onPrimaryContainer | `onPrimaryContainer` | #D8E4FF | #0B2350 | FAB glyph |
| secondaryContainer | `accentSoft` | #2F3340 | #E3E9F5 | selected chip, Tinted button, selected row |
| onSecondaryContainer | `onSecondaryContainer` | #E3E3E3 | #1F2433 | content on those |
| inverseSurface | `inverseSurface` | #E3E3E3 | #303030 | snackbar |
| inverseOnSurface | `inverseOnSurface` | #303030 | #F3F3F3 | snackbar text |
| inversePrimary | `inversePrimary` | #2B59A8 | #A9C4F5 | snackbar action |

Status pairs: the colour is for text and icons on the surfaces; the container holds a badge or banner with its on-container text.

| Status | Colour | Container | On-container |
|---|---|---|---|
| ok | #3FB950 / #0A7218 | #00522A / #C4F2D3 | #9CF6B8 / #00210E |
| warn | #E49C06 / #855703 | #5A4300 / #FFE08B | #FFE08B / #241A00 |
| err | #F87F7F / #A42629 | #8C1D2E / #FFDADC | #FFD9DC / #40000C (`onErr` #5C0016 / #FFFFFF) |
| agent (running, agents) | #43C9BD / #006A7B | #00504A / #9FF2E7 | #9FF2E7 / #00201F (`onAgent` #003733 / #FFFFFF) |
| info (new, unread, upcoming) | #76A0E6 / #285092 | #1E3A66 / #D6E3FF | #D6E3FF / #001A41 |

Profile dots: work #7BA3E6 / #285092, personal #E8A3FF / #8E3FAA. Sheets and the Material scrim use `scrim` (60% black dark, 50% light, Claude's dialog scrim, 26 Nov 2026).

Contrast ratios (worst case is text on `sunken`; `ContrastTest` checks them).

| Theme | Text on surfaces | Icons only | Fill pairs |
|---|---|---|---|
| Both | fg, fgMuted, accent and status at least 4.5 on every surface (light ok, at 5.1, is lowest) | fgFaint, borderStrong and profile dots at least 3 on bg and surface | every on-colour pair at least 4.5 |

Rules:
- Text is `fg` or `fgMuted`, never `fgFaint`; `UiRulesTest` fails on a `Text(` line coloured `fgFaint`.
- A search match is `accentSoft` under the line's text colour, and the current match `primaryContainer` with `onPrimaryContainer` text. Text backgrounds are tokens, never `.copy(alpha)` (`UiRulesTest` checks it).
- Accent is only for the primary action, links and selection, never for status.
- A status colour always appears with an icon or a word. There is no decorative colour.
- Profile hues are only 8dp dots beside the profile word.
- Toggle on is primary blue, not green.
- Terminal ANSI 0 and 8 follow `fgFaint`, and terminal default text follows `fg`, so both shift with the theme.

### Interaction
- Every clickable has the default Material ripple (`indication = null` only on a scrim); IconBtn's is circular.
- A row with a More menu shows the kebab, and long press opens the same menu with a long-press haptic. Long press is never the only route.
- Exception: a Board card's long press picks it up to drag, with the long-press haptic, instead of opening its menu. The kebab opens the menu, and Move to in it does what the drag does, so the drag is never the only route. Cards have no swipe actions, because a swipe scrolls the columns.
- A swipe action (`SwipeRow`: start-to-end done or pin, end-to-start snooze or archive) also sits in the menu and shows a 5 s Undo snack.
- Menus over 5 items, forms and pickers open in `Sheet`.
- Back is system predictive back (`enableOnBackInvokedCallback` is on). `BackHandler` is only for in-screen state; there is no in-app edge swipe and no swipe between tabs.
- Hide on scroll and the FAB follow the navigation spec.

### Structure
Screen frames and gestures in `ui/Structure.kt`, so features never import material3 for them:
- `AppScaffold(toast, bottomBar)` is the app frame with the Toast host; `NavRail(RailItem)` is the rail from 840dp; `BadgedIcon` puts a count on a nav icon.
- `SwipeRow(onStart, onEnd, background(SwipeSide))` is the swipe action above (wiki, needs); `DragSwipeRow(onRelease(dx), background(side, dx))` is the free drag the Codex task row uses, which decides on release.
- `SideDrawer`, `rememberSideDrawer` and `openWithMotion` are the Codex Lists drawer: a sheet at most `Tokens.sidebarW` wide, opened under `DrawerMotion`.
- `PullToRefresh`, `Divider` (hairline `border`, only between rows of a group), `ContentColor` and `currentContentColor` complete it. Text styles go through `ui.Text` overrides and `SlotText`, never material3 `Text`.

### Parts
Android composables with no web twin of the same name:
- `AgentViewTheme`: the Material theme and `av` colours for light, dark or the system setting; wraps every screen.
- `AvIcon`: web Icon, a codicon glyph at a fixed size that ignores the font scale.
- `WhileStarted`: runs a block while the app is in the foreground and again after each return to it.
- `ChipRow`: chips in a row that scrolls sideways at the screen margin and fades the side it can still scroll to.
- `ChoiceRow`: a row of a pick-one list, a check on the current choice.
- `CodeBlock`: a Markdown code block with Copy and, for shell, Run in the terminal.
- `ConfirmDialog`: web Confirm, Cancel and one verb, the destructive one in `err`.
- `TextDialog`: a dialog with one focused text field and a save verb (rename, new list).
- `DateDialog` and `TimeDialog`: a day picker (LocalDate in and out) and a 24-hour time picker on `raised`.
- `Fab`: the floating add button, a `primaryContainer` circle.
- `FieldLabel`: a muted label over a group of controls in a sheet.
- `Hairline`: the divider between rows of a Group; `lead` starts it after the leading icon.
- `MenuLabel`: a muted heading over a group of menu items, or a fact line in a long-press menu.
- `Panel`: web Panel, a grey card with a hairline ring (Pending approvals).
- `RailRow`: one line of the chat's step timeline, a status dot on a hairline rail (`design/patterns.md`, Step timeline).
- `RowLabel`: a short status word at the end of a row, in a status colour.
- `SearchField`: a pill with a search glyph and a clear button.
- `SnackHost` and `ToastCard`: the snackbar host `Toast` wraps, and its card without a host for screenshots.
- `StatusDot`: web `.dot`, running and busy pulse.
- `SwipeLabel`: the colour, icon and label behind a swiped row.
- `Tag`: a static status word on its status container (pull request review state).

### Worked example: Wiki page
The Wiki page keeps 16dp side margins and 16dp above the title. In the hero, title, meta line and summary are 8dp apart. Claim rows clamp to 3 lines and a tap expands the row in place. The index shows one ListRow "N claims to review" with a Chevron that opens Review claims. Older becomes a collapsible SectionHeader "Not used by Claude" (chevron, 48dp, no Show/Hide button and no hint sentence).


## Enforcement

Three web tests and one Android test hold the line. A baseline only shrinks, so any new violation fails.
- Biome `noRestrictedElements` (`biome.json`), in `web/src` `.tsx` outside `ui/` and tests: `<button>`, `<input>`,
  `<select>`, `<textarea>` and `<kbd>`; use the ui components.
- `web/src/ui/enforce.test.ts` (baseline `ui/enforce.baseline.json`), outside `web/src/ui`: `ad-hoc-header` (a class ending in
  `-head`, `-header` or `-title`; use PageHeader or SectionHeader; the baseline holds the count after the Pane move), `inline-style` (a `style={{…}}` literal; runtime
  values go through `cssVars`), `title-attr` (`title=` on an intrinsic element; use Tooltip), `aria-role` (a literal
  `dialog`, `tab`, `listbox` or `menu` role), `old-class` (a deleted component class such as `.btn`, `.icon-btn`,
  `.chip-btn`, `ui-row` or `ui-card`). In `styles/features/*.css`: `css-px` (px other than `1px`), `css-radius`,
  `css-shadow`, `css-colour`, `css-duration`, `css-z`, `css-part-padding`, `css-opacity`, `css-old-class` and `css-old-token` (a deleted token such as
  `--sp-*`, `--fs-*`, `--radius*`, `--bg` or `--dur*`). `ENFORCE_SHRINK=1` lowers a baseline after a fix.
  In `.tsx` outside `ui/`: `raw-svg` (an intrinsic `<svg>`; icons go through `Icon`, plots through `ui/charts`) and
  `local-part` (a component whose name ends in Chart, Plot, Bars, Sparkline, Legend, Axis, Tile, Card, Meter, Gauge or
  Timeline; use the `ui` part). Their baseline entries are the counts of 6 Dec 2026 and go to zero page by page.
  `undocumented` (no baseline): every exported PascalCase component in a `web/src/ui` `.tsx` file is named in this doc.
- Biome `noRestrictedImports` (`biome.json`), in `web/src` outside `ui/` and tests: importing a name the index exports
  from `ui/<File>`. Its `importNamePattern` lists the names; `web/src/ui/index.test.ts` fails when it drifts from the index.
- `web/src/styles/typeLadder.test.ts`, `contrast.test.ts`, `tokens.test.ts`, `desktopOnly.test.ts` (no phone media
  rules, touch tokens or sheets) and `motion.test.ts` (the reduced-motion override).
- Android, `nativeapp/ui/EnforceTest.kt` (baseline `android/app/src/test/resources/enforce-baseline.json`),
  outside `ui/`: `material3-import`, `material3-qualified` (a call such as `androidx.compose.material3.Text(...)`),
  `raw-dp` and `raw-sp` (write sizes as `Tokens` values or multiples), `raw-canvas` (`Canvas(`, `drawPath`, `drawLine`,
  `drawRect`; use `ui/Charts.kt`) and `local-part` (a capitalised `fun` named like a part above; use the `ui` one).
  `undocumented`: every public PascalCase `fun` in `ui/` is named in this doc.

`web/e2e/screens.ts` is the list of design screens: `bun run e2e` runs the layout
and contrast checks of `layout.e2e.ts` over each one in WebKit. There are no screenshot tests.
