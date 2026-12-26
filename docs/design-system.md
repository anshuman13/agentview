# Design language

Mekk has two clients with one voice and two looks. The desktop app is modelled on VS Code's workbench, with calmer
cards on Mordin's pages. The phone app keeps its own Material look. They share the guidelines in `docs/design/`, the colour
meanings, the chart rules and the wording.

| | Desktop | Phone |
| --- | --- | --- |
| Colours | `shared/design/colours.json`, generated into `theme/colours.rs` | the same file, generated into `ui/colors/Colors.kt` |
| Sizes and type | `desktop/app/src/theme/tokens.rs` | `android/tokens.css`, generated into `Tokens.kt` |
| Shared parts | `theme/kit.rs`, gpui-component, a few page helpers | `nativeapp/ui/` |
| Icons | `theme/icons.rs`, `theme/file_icon.rs` | `Codicons.kt`, from `@vscode/codicons` |

Sizes and type are edited apart, because the two apps have different densities. Colours have one source.

### One colour source

`shared/design/colours.json` holds every colour token of both apps. `bun scripts/tokens.ts` writes them to
`desktop/app/src/theme/colours.rs` and the phone's `ui/colors/Colors.kt`; commit all three. To
change or add a colour, edit the JSON and run the command.

- `roles`: per role its name in each app and its dark and light value, `#rrggbb` or `#rrggbbaa`. A value is
  `{ "desktop": ..., "phone": ... }` where the apps still differ.
- `werk`: the n8n Werk colour the role copies, dark / light where they differ. Never adjust such a value; take it again
  from Werk. The dark surfaces have no `werk`: they are the Claude app's. See-through colours are stored as they look on Werk's surface.
- `contrast`: text and mark roles, the surfaces they sit on and the lowest ratio, 4.5 for text and 3 for marks. A surface is a
  role (`page`), a see-through role on another (`selected over page`) or a wash (`own 10% over card`, where `own` is the text's
  own colour). A pair is checked in each app that has both roles. A role with `werk` is not checked.

`scripts/tokens.test.ts` runs in `bun run check`. It fails when a generated file is out of date, when a pair misses its
minimum, and on a raw colour in a view of either app.

The palette is an exact copy of n8n Werk's (Apache 2.0). Only the roles without `werk`, such as charts, the heat map and
a few folder colours, are ours, because Werk has none.

## Guidelines

The guidance lives once, in `docs/design/`. The desktop app compiles the ten files in and shows them on its Design system
page:

- [Principles](design/principles.md): calm, content first, one accent, function first, say less
- [Voice and tone](design/voice.md): labels, value as meta, status words, errors, buttons and confirms
- [Layout and grid](design/layout.md): the window, page widths, spacing, folding, row density
- [Hierarchy and typography](design/hierarchy.md): which size where, weight and space over more sizes
- [Colour usage](design/colour-usage.md): surfaces, list colours, accent, status, profiles and agents
- [Iconography](design/iconography.md): codicons and line icons, sizes, the action-to-icon table
- [Motion](design/motion-usage.md): what moves, reduced motion
- [Accessibility](design/accessibility.md): contrast, focus, keyboard and labels
- [Content patterns](design/patterns.md): empty states, errors, loading, confirmations and undo
- [Page templates](design/templates.md): list, detail, settings and dialog pages

## When a design comes first

A new page, dialog or panel, or a layout with parts moved, added or removed, is drawn and approved before it is coded.
A small change that keeps the layout needs no design. The rule is in `AGENTS.md`, the steps of a build in
[The plan](features/runs.md#the-plan).

A build keeps its designs in `.mekk/designs/<slug>/`, which git ignores: each version is `<screen>.v<N>.html`, and
`state.json` says which one is approved. The spec names the folder on its "Design:" line and the version on each
"Screens:" line. Build from that version, in all its states and both themes.

## Principles

- **Quiet chrome, solid colours.** Surfaces and list colours are solid, so a row looks the same on any pane. Hover is
  instant; nothing glows, lifts or bounces
- **Two densities on the desktop.** The workbench (sidebar, explorer, Source Control, transcript) has square 22px and 28px
  rows that run edge to edge. Only the sidebar's chat and Mordin page rows, and the projects in Sessions, have an inset, rounded fill.
  Mordin pages have 40px rows in one rounded card per group
- **Few sizes.** Hierarchy comes from weight and space first
- **One accent.** Ink is for focus, position, switches that are on and the one primary action; links are underlined. Everything else is grey, and colour means a state
- **Honest hover.** Only what can be clicked has a hover fill or a pointer
- **Keyboard.** Lists move with arrows, and Escape closes a field or sheet, then goes back

## Desktop foundations

The scales are in `tokens.rs`, which passes on the generated colours; views read them with `Theme::colors(cx)` and never write a hex. The theme follows macOS or
the Settings choice.

### Type

| Token | Value | Use |
| --- | --- | --- |
| `TEXT_META` | 12px | section labels, badges, captions |
| `TEXT_SMALL` | 13px | buttons, descriptions, meta lines |
| `TEXT_BODY` | 14px | row labels, fields, menus, running text |
| `TEXT_TITLE` | 16px | a workbench page or chat title |
| `TEXT_READING`, `TEXT_HEADLINE` | 14, 16px | replies and documents; headlines on Mordin pages |
| `TEXT_SIDE_TITLE` | 24px | the title of what a chat changed or a review found, beside the chat (`kit::side_title`) |
| `TEXT_LARGE_TITLE` | 28px | the title of a Mordin page |

Text is Inter in both apps, weight 400, and 500 for titles and strong text; nothing is bolder. Reply text is pure white in dark. Code uses `FONT_CODE` at `code_size()`, the size set in Settings > Editor, not a constant.

### Space, size and radius

Space is `SPACE_2`, 4, 6, 8, 12, 16 and 24.

| Token | Value | Use |
| --- | --- | --- |
| `H_TREE` | 24px | tree rows, the status bar |
| `H_NAV` | 28px | sidebar rows |
| `H_CONTROL` | 28px | buttons and fields |
| `H_HEADER` | 35px | pane headers, tab strips |
| `ROW_H` | 40px | rows on Mordin pages |
| `R_ROW` | 4px | list rows and the small icon buttons in them |
| `R_CONTROL`, `R_MENU`, `R_DIALOG` | 8, 8, 12px | buttons and fields, menus, dialogs |
| `CHAT_W` | 804px | the centred chat column: 772px of text and its padding |
| `R_CARD`, `R_COMPOSER` | 12, 16px | Mordin cards, the composer |
| `SIDEBAR_W` | 300px | the sidebar, at most 30% of the window |

### Colour roles

The values are in `shared/design/colours.json`, and the Colour page of the Design system shows them in both themes.

| Role | Token |
| --- | --- |
| Editor, pages, chat | `surf_bg` |
| Sidebar, tab strips | `surf_sidebar` |
| Title, activity and status bar | `surf_chrome` |
| Terminal, tool output, code | `surf_panel` |
| Menus, popovers, dialogs | `surf_overlay` |
| Field fill | `field` |
| Hovered row | `list_hover` |
| Selected row | `list_selected` |
| Selected row in the focused list, and on a card, where `list_selected` hardly shows in dark | `list_focus_selected` |
| Mordin card and its hover | `card`, `card_hover` |
| Card a chat asks with, the command on it | `lane_card`, `field` |
| Text | `fg`, `fg_strong` |
| Secondary text | `fg_muted` |
| Hairlines, card borders and outlines | `border`, `border_strong` |
| Check ring, switch that is off | `control` |
| Links and accent text | `accent` |
| Primary fill, text on it | `primary`, `on_primary` |
| Focus | `focus` |
| Agents, and work that runs | `agent` |
| Needs you | `needs` |
| Done, waiting, failed | `ok`, `warn`, `err` |

`primary` fills the main button, a done check and a meter. `accent` marks where you are or what you can act on: the open
tab line, the current diff block, drop lines, links and switches that are on. `accent_soft` is the wash behind a chosen pill or chip.

In dark every surface is `#191919` and only one tone lies over it, `#252424`: bubbles, menus and the selected row. The row the
keys are at is `#3b3a3a`, so that it also shows in a menu. In light it has the grey of an open row, so in both themes a 2px
line in `focus` marks it while the keys are in use, drawn only through `kit::stop`, `at` and `picked`. Cards, fields and panes
are set apart by an outline, never by another grey; a field's is `border_strong`, and `border_card` for the search over All memories, All meetings and All decisions. The open page in the activity bar is a 36px outlined tile, lower in a low window, with a 3 by 20px marker at the
window edge. Other colours have a role of their own:

| Tokens | Use |
| --- | --- |
| `hue_blue` to `hue_orange` | the eight folder colours, by name |
| `syn_*` | code in the editor and in chat code blocks; brackets take keyword, definition and type by depth |
| `ansi0` to `ansi15` | the terminal's 16 colours |
| `gain`, `loss`, `chart_grid`, `chart1` to `chart6`, `heat_*` | Finance and charts |

A view never writes a colour by its value: `scripts/tokens.test.ts` fails on one outside `colours.rs`, the file icons'
brand colours in `file_icon.rs` and the terminal's 256 colours. No repeating animation runs anywhere, so an idle window draws nothing.

## Desktop components

### Mordin pieces

`theme/kit.rs` holds the pieces Mordin's pages are built from. Use them for a new page before writing one.
`theme/press.rs` has the button that answers a question: filled, outlined or plain, and grey while it rests.

| Piece | Use |
| --- | --- |
| `page`, `column` | the scrolling page and its centred column |
| `crumb` | a step of the way back in a page's header, muted, before a chevron and the name of the page |
| `title_bar` | a large title of at most two lines, in full in a tooltip when cut, over an optional muted line that says something new, such as a date; actions on the right, below when narrow |
| `section`, `group` | a label row without a count over its body, 8px apart |
| `card`, `list` | the rounded card, and a card of rows with hairline separators; `list` rounds its first and last row to the card |
| `row`, `still_row` | a clickable row, and one without pointer or hover |
| `held`, `body` | a page whose header stays put while the body scrolls, and that body's column; every page with rows uses it |
| `lines`, `cut` | a title over a muted line; a cut title shows in full in a tooltip, as does any text in `cut` |
| `meta`, `end` | trailing muted text, at most 40% of the row, and a time or number in a column of one width |
| `stop` | makes a row take the focus: ↑ ↓ move to it, Enter opens it. The page's root goes through `keys::over` (`theme/keys.rs`) |
| `at`, `picked` | the row a list's own cursor is on: the grey with a 2px line in `focus` at its left edge. `picked` is for a list whose open row is its cursor, and is plain `list_selected` while the keys are elsewhere |
| `pill`, `chip` | a tinted capsule for status and counts, and a filter chip |
| `check`, `done_check`, `toggle` | the round check of a row you pick, the ring of a task or a step (green with a tick once done), and the on/off switch |
| `pick_mark` | the circle, or the box, in front of an answer to pick one or several of |
| `tile`, `empty`, `empty_state` | a small icon tile leading a row, the one-line empty state, and that of a whole page |
| `loading` | nothing for 300 ms, then the page's rows as muted bars; `loading_text` has loose bars for a page of text, such as Home, and `loading_bars` sets them apart for a list without cards |
| `failed` | the one line for what could not be loaded, with Retry; the server's own reason after "Could not ...:" stands behind Details, and rows already shown stay below it |
| `notice` | the grey box of a line over the rows it is about, such as what could not be saved, with its button at the end |
| `note`, `noted` | what an action did ("Copied", "Not saved: ..."), with a close button; `noted` puts it on a strip at the foot of the page, so it hides no row and the rows above do not move |
| `toast`, `toast_action` | that a chat was archived, with only Undo: a dark note at the bottom right of the window, above the message box |
| `note_line`, `error_line` | a muted line under a header or in a card ("As of 14:02"), and the same in the error colour for what is wrong |
| `dialog` (`theme/dialog.rs`) | asks before an act: the question, one sentence, Cancel and one filled button named for the act. Enter answers unless it `deletes()`; with `safe()` Cancel is the filled button and Enter presses it (`safe` in Android's `ConfirmDialog`), Escape cancels, the focus returns. With a `field` it asks for a text, such as a new name |
| `menu_item` | a menu entry with its key at the right; `theme/menu.rs` draws a line before a `danger` entry, and its `more` is the … button of a page's header |
| `primary`, `primary_off` | the page's one filled action, and the same while it cannot be used |
| `action`, `button`, `show_all`, `more_row`, `more_link` | a quiet header action, a bordered capsule in a row, "Show all N" after the first `FOLD` rows of a group, any other line that shows more, and the "N more in Tasks" line under a card |
| `search`, `list_search`, `faint_search`, `field` | the page's search field, outlined while it has the keys, its smaller form over a list of chats, one that stays faint over a long list, with `theme/menu.rs` `filter` at its right, and the rounded field around any input |
| `icon_button`, `icon_button_off`, `hover_button` | a round icon button, the unusable one, and one shown only on row hover |
| `segmented`, `seg_item` | a segmented control and its items, which Tab reaches |

### Sidebar panes

Every pane (Mordin, Explorer, Source Control, Pull requests, Sessions) is built from `sidebar/parts.rs`: `title`, the
35px title row; `search`, the search field on its own row under it; `section`, the uppercase header with its twistie; `count_pill`; `act` and `act_off`, the 22px muted icon
button with a tooltip; `heading`, the quiet name over a group of chats, and `link`, the line under it that opens all of it;
`sign`, the shape for what a chat does; and `chat_row`, the inset, rounded chat row.

### Other pages

Finance, Travel, Usage, Deploy, MCP servers and Settings start with `kit::title_bar`. Times and dates are written by `time.rs`: 24 hours, the day before the month, the year only when it is not this one. They also use `finance::view::section`, `ops::row`,
`finance::view::{value_row, stat, stats}` and `Finance::seg`, and `finance::table` for a table whose headings sort. What an action did goes in `kit::note`, a failed load in
`kit::failed`, and a field that also changed on another device gets `kit::changed` through `held::Field`. gpui-component gives Button, Checkbox,
Switch, Input, menus and TextView for Markdown. `Theme::sync_components` gives them our surfaces, text, hairlines, selection and status colours, `primary` for main
buttons and checked boxes, `accent` for links, and `surf_overlay` with `list_focus_selected` rows for menus. A Mordin page's main action is `kit::primary`, and `kit::quiet_button` is one without a border beside it. `kit::title` is the large first line of a page of Home, `kit::bar` the row over a page with its way back, `kit::crumbs` the pages over it by name, and `menu::choices` a button that opens a menu with a note at the end of each row.

The Design system page (`desktop/app/src/design/`) shows the guidelines, the tokens and the shared pieces with live demos,
and is built from the kit itself. Its search filters the pages by name, and a click on a token or piece copies its name. In a
window with less than 900px beside the sidebar the list of pages folds: the overview is the list, and a page has All pages above its title. A
new kit piece goes on a page in `components.rs` with a demo in `demos.rs`; a test fails until it does.

### Worked example: Source Control

The page is the reference for the workbench look: a 35px header with the branch and actions, the commit box, then Staged
Changes and Changes as section labels over 22px rows. A row shows the name, the folder dimmed after it and its status letter;
Stage, Unstage and Undo show on hover in the same place, so nothing moves.

## Charts

Rules for every chart in both clients (Finance value, stock price, gain bars, allocation, VIX term, sparklines). The desktop draws every line with `theme/chart.rs` and the bars and heat map in `finance/`; the phone uses `nativeapp/ui/Charts.kt`. The token names below are the phone's.

Form:
- Change over time is a line, a comparison of amounts is a horizontal bar, shares of a whole are share bars. A single number is a stat, not a chart.
- One y-axis. Two measures of different scale are two charts or rebased to a common base (portfolio vs SPY and QQQ is indexed to 100 at the range start).

Colour:
- Series take `chart1..6` in token order, by entity, never by rank: portfolio `chart1` (blue), SPY `chart2` (orange), QQQ `chart3` (aqua), then yellow, magenta, violet; holdings, currencies and sectors in share bars take the same order. A filter that drops a series does not repaint the rest. The palette never cycles: a 7th row gets `fgMuted` (`chartColor`), so long lists should fold into "Other". `scripts/tokens.test.ts` checks that each reaches 3:1 on the surfaces.
- Gain and loss are `gain` and `loss`, not the status `ok` and `err`: numbers, gain bars and sparklines. Both reach 4.5:1 as text and always carry a sign or a word as well (`+1 240 kr`, `-3.2%`, "Loss"), since red and green alone fail for colour-blind readers. Gains and losses sit on either side of one zero baseline.
- Baselines and gridlines are `chartGrid`; the crosshair and the "Prev close" line are `fgMuted`. Stale account data and the VIX stress note use `warn`, always as text.
- Text is `fg` or `fgMuted`, never a series colour; a coloured line, dot or swatch beside it carries identity.
- Both themes come from tokens only; no hex in chart code. Each theme has its own hue steps.
- Neighbouring series stay at least 9.8 apart in dark and 6.9 in light (OKLab x100) with red-green colour blindness, and every series reaches 3:1 on the page and card.

Marks:
- Lines 2px, round joins; markers at least 8px with a 2px `bg` ring. Bars 4px rounded at the data end, square at the baseline, 2px gap between bars and between share segments.
- Trade markers: an up triangle for a buy, a down triangle for a sell, in `fg` with the `bg` ring.
- Sparklines are 1.5px, no axis or labels, coloured `gain` or `loss` by the period's direction (`sparkline().up`), neutral `fgMuted` when unknown.

The desktop's line chart (`theme/chart.rs`, shown on the Design page under Line chart and sparkline):
- One chart for every line: portfolio, stock, index, returns and Usage's 7 days. It takes the full width of the page column, without a card or frame. The plot is 240px high from 700px width, else 180px, with the dates under it.
- A single series has an area in its own colour, 18% at the line's top to 0% at the bottom. Two or more have none, and a legend above the plot names each with its value.
- Three value labels on the right at round steps (1, 2, 2.5 or 5 times a power of ten), each with a 1px `chartGrid` line. The range has 8% air above and below and spans at least 2% of the value, so a tiny change stays small. It does not start at 0.
- Five dates from 700px width, else three: "14 Dec" for up to 3 months, "Oct" for up to 2 years, "2024" beyond. "Dec 2025" replaces "Dec" where the same month would show twice in a row.
- x is the real date. More than 7 days without data leaves a hole, with a 2px dash of `chartGrid` across. One point is a dot, and no points say "No values for this period" in the chart's height.
- A stock's or index's line takes `gain` or `loss` by its period's change. The portfolio's stays `chart1`, and the change above it takes the colour.
- In percent mode the 0% line is drawn and always labelled, and the area lies between it and the line on both sides.
- `.within(0.0, 100.0)` fixes the lowest and highest value, for a share of a whole such as Usage's limits.
- `.log(true)` puts a price on a log scale, where equal heights are equal percentages. The value lines are then three of 1, 2 and 5 times a power of ten, or even steps where the prices span less. The page offers it on 5Y and 10Y only.
- Under the mouse, a 1px `fgMuted` line marks the nearest day with an 8px dot on each series; within 6px of a trade's triangle it marks the trade's day, and the page adds the trade to the date ("Bought 10 at 128,40"). The number above the chart (`chart::head`), its change and the period's name turn into that day's value, change since the start and date. With the chart focused, Left and Right move a day, Shift with them a week, and Escape ends it. Nothing floats over the line.
- Sparklines (`chart::spark`) are 64x24px.

Axes and labels on the phone (no chart junk):
- One quiet axis: min and max value labels in Caption `fgMuted`, start and end dates under the first and last point (end labels sit in a gutter beside the plot, not over the dates). No gridlines beyond one `chartGrid` baseline (zero for gain bars, the range start for rebased lines). No chart borders, shadows or 3D, and no fill under a line except `area` on a single series.
- At most 3 series: label each directly at its line end with its name, no legend. More than 3: a legend row of swatch and name above the plot, in series order.
- Never a number on every point; the readout carries values.
- Log axis: a Linear / Log toggle (remembered per device) on price charts only, never on gain bars, rebased lines or anything that crosses zero. On Log, equal vertical distances are equal percentage moves; the min and max labels stay actual prices, and the toggle's state is always visible so a reader knows which scale they see. Use it for long ranges (5Y, 10Y) where a linear axis flattens the early years.

Heat scale (heatmap tiles, 29 Nov 2026):
- Seven diverging steps for `heatStep(dayPct)` -3..3 (cut at ±0.25, ±1, ±2%): `heatLoss3` to `heatGain3`, with `heat0` in the middle. Tile text is `heatInk` on every step.
- Two hues and a grey midpoint: gains teal (OKLCH hue 185), losses red-orange (hue 35), neutral grey. The hues are not `gain` / `loss` green and red: those two collapse for deuteranopes at equal lightness, which is all a diverging scale has.
- Larger moves sit further from the surface: darker in light, brighter in dark. Tile text is white in dark and near-black in light.
- Steps of the same size are at least 7.9 apart with colour blindness, and tile text reaches 4.5:1 on every step. In dark the smallest steps are close to the page, so the signed percentage carries the value.
- Colour is never the only signal: a legend row (-2%, -1%, 0, +1%, +2%) sits above the heatmap, and every tile carries its signed day % as text or in its readout.

Treemap (heatmap of companies):
- Squarified layout (`treemap(tiles, w, h)`), tiles sized by market cap in USD, biggest first from the top left. A tile without a size is left out and counted in a "N not sized" line under it; the table view lists every row.
- 2px `bg` gap between tiles, no borders, radius 4px on the outer corners only.
- Labels in `heatInk`, centred: symbol and signed day % when the tile is at least 56x36px, the symbol alone down to 32x20px, nothing below (the tile still opens on hover or tap). Never truncate a symbol; drop the label instead.
- On the phone the tile's content description carries the name, last price and signed day %. A click or tap opens the detail page. The desktop shows heat tiles of one size in market-cap order.
- A Heatmap / Table toggle sits above, remembered per device; the table is the accessible view with the same numbers.

Interaction:
- On the phone a tap or drag on the plot shows a readout (date, each series' value); it clears on lift or a tap outside. The hit target is the full plot height. The desktop's is described above.
- Ranges (1M / 6M / 1Y / 2Y, or 1M / 1Y / All) are a segmented control above the chart; the default is chosen per chart in the spec.
- An empty range shows a one-line empty state in place of the plot, not an empty axis. The range buttons stay.

## Phone (native Android)

Rules for the native app in `android/`. It keeps its own Material look and does not follow the desktop's sizes. Its colours come from [the colour source](#one-colour-source) and its other tokens from `android/tokens.css`: `generateTokens` reads it, and TokenGen applies `NATIVE_OVERRIDES`, `NATIVE_SIZES` and `NATIVE_TYPE` on top and leaves out the tokens no Android code reads (`DROP`), so `Tokens.kt` stays generated. Change a native value in TokenGen. Screens follow the same [Content patterns](design/patterns.md) as the desktop.

### Foundations
- **Spacing** is on the 4dp grid: sp2 4, sp4 8, sp6 12, sp8 16, sp12 24, sp16 32. Two 2dp tokens sit off the grid: `gapXs` for tight gaps and `strokeBold` for line widths. sp1, sp3, sp5 and sp7 exist only so old call sites compile; new code does not use them. The screen margin is 16dp (`listPad`) on both sides and groups sit 24dp apart.
- **Touch targets** are 48dp with 8dp between targets. Painted controls may be smaller (Chip 32, Button sm 32) and reach 48 through `minimumInteractiveComponentSize`.
- **Icons** are 24dp as standard (IconBtn, nav, FAB, row leading, search), 20 inline in text and 18 in chips and buttons. Menu items use 24.
- **Rows** are 56dp with a title only and 72dp with meta; three-line rows grow to about 88dp. In task lists a row with meta is 56dp too (`dense`), and 76dp when its title takes two lines. Leading element and text are 16dp apart.
- **Row ends**: ListRow keeps a 16dp end margin, the same as its start. A trailing IconBtn, MoreButton or Chevron is a 48dp box that reaches 8dp into that margin, so every trailing glyph in a list sits on one line while text, badges and buttons end at the margin.
- **Type** is on a 4dp line grid. Reading text is never below 14sp; 12sp is for badges, nav labels and captions. Text uses `fg` or `fgMuted`, never `fgFaint` (3.3:1 to 3.9:1 on bg and surface, below 4.5:1), which is for icons and disabled states.

| Role | Size/line | Weight |
|---|---|---|
| largeTitle | 32/40 | 700 |
| display | 28/36 | 700 |
| title | 20/28 | 600 |
| headline, body | 16/24 | 600, 400 |
| reading | 16/24 | 400 |
| words (a new chat's text) | 18/28 | 400 |
| callout | 14/20 | 500 |
| subheadline, meta, footnote | 14/20 | 400 |
| caption | 12/16 | 400 |
| label | 12/16 | 500 |
| Mono | 14/20 | 400 |

- **Chat header** (`ChatHeader`) is 52dp without a hairline: Back, a one-line headline title over one line with the state in its colour and the project in `fgMuted`, and the chat menu, which starts with New chat. The prompt being read replaces the muted line, and while you scroll down or type the header is that one line, 34dp. Everything above the messages is at most 104dp. The tab bar (`TabBar` in `Shell.kt`, below 600dp) is flat on `bg` with a hairline above it, 64dp, icon above label: the active tab is `fg` with a medium label, the others `fgMuted`. A chat has none. The rail from 600dp keeps a neutral `selected` pill. A selected ListRow is `selected` too, with `fgMutedSelected` meta. The composer (`ComposerBox`) is a one-row pill of Add, field and mic while empty, and a `radiusLg` box with the text over its controls while you type, dictate or have a draft. Dictating, the controls are Cancel, `LevelLine`, Stop and Send.
- **Running line** (`RunningLine`) sits above the composer without a hairline, 48dp, in footnote text: "All work" on the left and the other chats on the right, both in `fgMuted` with a chevron and each its own tap target. Only the words that need the user are `needsYou`.
- **Chats sheet** (`ChatsSheet`) is flat: sections of rows on the sheet with `StateIcon`, and one `AskCard` under the first chat that asks something, so no card sits in another. A new card takes no taps for half a second, because it appears where the last answer was given.
- **Header** is at least 64dp with a 20sp semibold title that wraps and at most two icons at the right (more go in a More menu). The title's first line sits level with the icons, so a second line or a muted line grows the header downwards. There is no icon beside the title. A muted line under it is only for a page whose data has a date that matters. The scope chip shows only on tab roots, never on a page with a back button. Mordin roots have no chip: a Lists button (`menu`, opening the drawer) replaces Back, and the profile label is muted text after the title (`PageHeader` `trailing`).
- **Sheet** opens with a title row (56dp, 20sp, an optional count and one trailing icon action), and its rows sit in Groups.
- **Menu icons** are 24dp, and a menu opened from a kebab keeps 12dp from the screen edge.
- **Show all and Copy**: a folded list ends in `ShowAll` or `MoreRow` (a muted line after the rows, never a row inside the Group). Copying goes through `rememberCopyText()`, which shows "<what> copied"; only `ui/` calls `setText` (`UiRulesTest`).
- **Loading and EmptyState**: a loading page shows `Loading` (spinner and one line), and a chat, Meetings and the pages of today `LoadingText` (the line alone). A page-level EmptyState has `small = false`, one line and one button, and starts a third down the window on every page. `FailedState` is the same for an error: what failed, one way on, and the raw text behind "Show details". A section's EmptyState is small and sits under its SectionHeader, never inside a Group.

- **Separation** is by tone (see Colour below): `bg` page, `surface` for bars and cards, `raised` for menus and dialogs. Hairlines only sit between rows of a group.
- **Reading width**: the Mordin tab and the list pages of More (Settings, MCP, Pull Requests, Deploy, Travel; `cappedRoute` in `app/Tabs.kt`) sit in a centred column of at most `pageMax` (760dp) on wider windows. Mordin caps its content inside `CodexScreen`, so the snackbar keeps the full width. Chat, Sessions, agent and work screens and the tools (Files, Source Control, Terminal, Sketches) use the full width.

### Colour
Colours are Material 3 roles. `shared/design/colours.json` sets each value for both themes, and `Theme.kt` maps every `colorScheme` slot, so Switch, pickers, dialogs and sheets need no call-site colours.

| Role | Token | Use |
|---|---|---|
| background | `bg` | page |
| containerLowest | `containerLowest` | code, diff and output wells |
| containerLow | `containerLow` | sheets |
| container | `surface` | nav bar, rail, terminal |
| card | `groupCard` | grouped cards and tool result cards: one tone over the page in dark |
| containerHigh | `raised` | composer, menus, dialogs, pickers, active tab |
| containerHighest | `sunken` / `hover` | text fields, Default and Quiet badges, icon tiles |
| onSurface | `fg`, `fgStrong` | text |
| onSurfaceVariant | `fgMuted`, `metaFg` | secondary text |
| outline | `fgFaint` / `borderStrong` | icons, disabled, check rings; never text |
| outlineVariant | `border` / `borderCard` | hairlines |
| primary | `accent`, `accentText`, `link` | links in running text, the cursor |
| primary fill | `primary` | primary button, switches that are on, ticked checkbox, meters |
| onPrimary | `onPrimary` | text on the fill and on `accent` |
| primaryContainer | `primaryContainer` | the current search match, filled with ink |
| onPrimaryContainer | `onPrimaryContainer` | FAB glyph |
| secondaryContainer | `accentSoft` | selected chip, selected row |
| onSecondaryContainer | `onSecondaryContainer` | content on those |
| inverseSurface | `inverseSurface` | snackbar |
| inverseOnSurface | `inverseOnSurface` | snackbar text |
| inversePrimary | `inversePrimary` | snackbar action |

Status pairs: the colour is for text and icons on the surfaces; the container holds a badge or banner with its on-container text.

| Status | Colour | Container, text on it |
|---|---|---|
| needs you | `needsYou` | none: only the ring and the state's word |
| done | `ok` | `okContainer`, `onOkContainer` |
| waiting, at risk | `warn` | `warnContainer`, `onWarnContainer` |
| failed, late | `err` | `errContainer`, `onErrContainer` |
| running, agents | `agent` | `agentContainer`, `onAgentContainer` |
| new, unread, upcoming | `info` | `infoContainer`, `onInfoContainer` |

Profile dots: `work` is blue, `personal` violet. Sheets and the Material scrim use `scrim` (60% black dark, 50% light, Claude's dialog scrim, 26 Nov 2026). The desktop's `scrim`, behind a question, is 50% dark and 20% light.

Contrast ratios (worst case is text on `sunken`; `scripts/tokens.test.ts` checks them).

| Theme | Text on surfaces | Icons only | Fill pairs |
|---|---|---|---|
| Both | fg, fgMuted, accent and status at least 4.5 on every surface | fgFaint, borderStrong and profile dots at least 3 on bg and surface | every on-colour pair at least 4.5 |

Rules:
- Text is `fg` or `fgMuted`, never `fgFaint`; `UiRulesTest` fails on a `Text(` line coloured `fgFaint`.
- A search match is `accentSoft` under the line's text colour, and the current match `primaryContainer` with `onPrimaryContainer` text. Text backgrounds are tokens, never `.copy(alpha)` (`UiRulesTest` checks it).
- Accent is only for the primary action, links and the cursor, never for status.
- A status colour always appears with an icon or a word. There is no decorative colour.
- Profile hues are only 8dp dots beside the profile word.
- A switch that is on is filled with ink (`primary`), like the main button. Running is `agent`: dots, `WorkArc`, the Running badge and the timeline.
- Page and area icons are `fgMuted`, on a `sunken` tile where they have one. No page has a colour of its own.
- Row fills (`hover`, `selected`) are solid.
- The terminal draws `ansi0` to `ansi15` on `containerLow`, with normal and bright apart, and default text in `fg`.

### Interaction
- Every clickable has the default Material ripple (`indication = null` only on a scrim); IconBtn's is circular.
- An `ItemRow` has no kebab: a long press opens its menu (for a chat a sheet, `onHold`) with a long-press haptic, and the item's own page has the same actions. A ListRow with a More menu shows the kebab, and long press opens the same menu.
- A swipe action (`SwipeRow`: start-to-end done or pin, end-to-start snooze or archive) also sits in the menu and shows a 5 s Undo snack.
- Menus have at most six entries; forms and pickers open in `Sheet`.
- Back follows the one history of the app (`History.kt`), and pages change at once. A page has a `BackHandler` only for what is open on it; there is no in-app edge swipe and no swipe between tabs. A sideways swipe on the chat title (`titleSwipe`, 48dp) goes to the next or previous open chat; the Chats sheet and TalkBack actions do the same.
- Hide on scroll and the FAB follow the navigation spec.

### Structure
Screen frames and gestures in `ui/Structure.kt`, so features never import material3 for them:
- `AppScaffold(toast, bottomBar)` is the app frame with the Toast host; `NavRail(RailItem)` is the rail from 600dp; `BadgedIcon` puts a dot on a nav icon.
- `SwipeRow(onStart, onEnd, background(SwipeSide))` is the swipe action above; `DragSwipeRow(onRelease(dx), background(side, dx))` is the free drag under it, which decides on release.
- `SideDrawer`, `rememberSideDrawer` and `openWithMotion` are the menu: a sheet at most `Tokens.sidebarW` wide, opened under `DrawerMotion`. `LocalMenuDot` puts a dot on every `PageHeader`'s menu button and says what waits.
- `PullToRefresh`, `Divider` (hairline `border`, only between rows of a group), `ContentColor` and `currentContentColor` complete it. Text styles go through `ui.Text` overrides and `SlotText`, never material3 `Text`. A full-screen dialog calls `DialogBars`, so the clock and icons above it can be read.

### Parts

Every public composable in `nativeapp/ui/`; `EnforceTest` fails when one is missing here. Features build from these and
never import material3.

**Frame and layout**
- `AgentViewTheme`: the Material theme and `av` colours for light, dark or the system setting; wraps every screen
- `PageHeader`: title, optional subtitle and at most two icons
- `PageBody`: the full-size page background under a page's content
- `CloseHeader`: the header of a page over the whole screen: a cross, a short muted text in the middle and one action;
  with `title` the text names the page and starts beside the cross
- `SectionHeader`: a group's label and count in the callout style, wraps; `caps = true` gives the uppercase label
- `Group`, `Card`, `Panel`: grouped rows on a tone, a plain card, and a grey card with a hairline ring
- `CardGrid`: cards in as many columns as fit
- `Hairline`: the divider between rows of a Group; `lead` starts it after the leading icon
- `WhileStarted`: runs a block while the app is in the foreground and again after each return to it

**Text and icons**
- `Text`, `Heading`, `Link`: text in the type roles; all wrap
- `OneLine`: the one way to keep text on one line, or on two for a page title (`lines`). A tap opens a cut text and a second tap folds it; inside a clickable
  row (`inRow`) a long press shows it in a popup. Every cut is listed with its route in `OneLineAllow.kt`, and
  `OneLineTest.kt` fails on one that is not
- `Markdown`, `CodeBlock`: rendered Markdown, and a code block with Copy and, for shell, Run in the terminal
- `FoundText`: a text whose line with a searched word stands out and comes into view
- `AvIcon`: a codicon or line icon at a fixed size that ignores the font scale

**Thread** (`codex/thread/`)
- `MordinSays`: Mordin's sentence, then one `Panel` with a title, a muted line, the text and up to three buttons. The last button
  is filled, the one before it outlined and a third only text (`variantOf`). A line under it that leads on is muted with a chevron
- `RowCardView`: the same `Panel` for a job or a routine, with its steps as rings. Choices Mordin wrote that are too long to
  stand side by side get a line each

**Rows**
- `ItemRow`: the row of tasks, asks, chats, routines and meetings: a `RowLead` (ring, sign, the square tick of a picked row, time, icon, blank to stay in line
  with ringed rows, or none to start at the edge), a title in medium weight on at most
  two lines, one muted line and one short time, or a chevron or text button in its place. In lists of chats all of it stands in the middle of the row (`middle`). A tap opens it, a tap on the ring completes it, the swipes
  (`doneSwipe`, `laterSwipe`) are also TalkBack actions, and a long press opens its menu. `lined` is the lower row of a
  page that is a list of tasks: regular weight, its parts on one middle, a line under it
- `PageHeading`: the title of a page under its bar in 24/32, which scrolls away with the rest, as on All of today
- `QuietHeading`, `LeadLine`: the small grey heading over lined rows, and the grey line with an arrow before it that
  leads to another page, such as All of today
- `RingTap`: a ring with its touch target, at the start of a row or of an item's page
- `TickRow`: a step to tick, a ring and its whole text, grey once done
- `FactRow`: one fact of an item's page, its name and its value at the right; a tap opens its choices
- `StateRing`: the ring at the start of a row: needs you `needsYou`, working `agent`, ready `ok`, a plain task `fgMuted`.
  `stateLine` puts the state's word in its colour on the muted line
- `itemGroup`, `GroupHeading`, `MoreRow`: a bold heading without a count, the first three rows, then "Show N more". A
  group without rows is not shown, and with `limit = 0` a closed one is only its line of more. `start` is where the text
  of "Show N more" begins. Sessions has muted headings (`muted`). A long press on the heading offers what `hold` does to the whole group, also as TalkBack actions
- `SignIcon`: what a chat does by its shape: a question mark needs you, an open ring works, a cross stopped, a dot has a new
  reply, a ring with a tick is ready. A quiet chat has none. The Mac draws the same shapes (`sign` in `sidebar/parts.rs`)
- `ListRow`: title and meta that wrap, a leading icon and one trailing slot; with `toggle` the row is a switch, and with
  `onClick` too the row opens and only the switch at its end toggles
- `SettingsRow`: a label, an optional hint and one trailing control, value or `Chevron`
- `ChoiceRow`: a row of a pick-one list, a check on the current choice, and a mark or dot in front when the choice has one
- `KeyValueList`: facts about one thing, one row each
- `TimelineRow`: one step of an itinerary or log on a rail, with its time
- `RailRow`: one line of the chat's step timeline, a status dot on a hairline rail ([Step timeline](design/patterns.md#step-timeline))
- `RowLabel`: a short status word at the end of a row, in a status colour
- `ShowAll`: the muted "Show all N" line under a folded group

**Controls**
- `Button`, `IconBtn`, `MoreButton`, `Fab`: the buttons; `Fab` is the floating add button, and `MoreButton` with the add
  icon is a header's + with more than one thing to add. One `Filled` button per screen,
  the action the user most likely wants; every other is `Outlined` in the text colour, and `Danger` has a red label.
  `Raised` is an outlined one with a card's ground and faint edge, for a button on a grey box, card or sheet, on the pages
  of today, on Memory and where meetings and decisions are searched. With `opens` it says what is chosen, with an arrow
  down. `Plain` is only its muted text, for the lesser of two buttons in a row. No button is coloured. Text is regular
  weight, and a button that is off is plain grey
- `ButtonRow`: buttons side by side between the page's edges, never stacked
- `ButtonsAcross`: buttons side by side as wide as each other, or one under the other where large text needs it
- `Rests`: around a card that comes up where another was answered. Its buttons are grey and take no press for half a second,
  also when what it asks changes. The desktop has `theme/rest.rs`
- `HeldLine`: what you answered, in the place of its card, with Undo for 5 seconds. The desktop has `composer/held.rs`
- `Chip`, `ChipRow`: a filter chip, and chips that scroll sideways at the screen margin
- `ReadChip`: a round chip for what was read from typed words
- `Switch`, `Checkbox`, `TextField`, `SearchField`: on/off, a tick, a field with its label and error, a search pill. A `FieldLook` makes a field a grey box, a grey
  pill, or outlined on the ground of a card, as in All chats. `RaisedSearch` is the pill of All memories, All meetings and
  All decisions: a white fill in light with the faint edge of a `Raised` button, also while you type
- `RadioMark`, `TickMark`: the circle and the box in front of an answer to pick one or several of; the row takes the tap
- `FilterSearch`: a `SearchField` with one filter icon beside it, in the text colour while a filter is on
- `InlineField`: text edited where it stands on a page, with no box around it
- `FieldLabel`: a muted label over a group of controls in a sheet
- `Tabs`: two to five views of one place; `plain` marks the open one with weight and colour only, without lines
- `PillTabs`: the same as pills, all in sight; with large text they wrap (the statuses of the Board)
- `Segmented`: one of a few over the whole width (Ask me and Allow changes beside Start of a plan)

**Overlays**
- `Menu`, `MenuItem`, `MenuSeparator`, `MenuLabel`: a menu, its items, and a muted heading or fact line in it
- `MenuEntries(entries, dismiss)`: a menu from a list of `MenuEntry`, the most used first. Six show at most, the rest is
  behind More, and what deletes is last after a line
- `Sheet`: a bottom sheet for forms, pickers and menus over 5 items
- `TallSheet`: the same over nearly the whole screen, with a button that stays at the bottom
- `FormSheet`: a full-height form with Close, one button fixed above the keyboard that is outlined until the form is
  ready, and "Discard changes?"
- `PageSheet`, `PageFrame`: an item's page over its list: Close or Back, a menu, content that scrolls, and the buttons
  fixed at the bottom. The item's own title is the heading. `color` is its tone, `bg` for the conversation over a
  build's page
- `Dialog`, `ConfirmDialog`, `TextDialog`: a dialog, Cancel and one verb, and one focused field with a save verb
- `DateDialog`, `TimeDialog`: a day picker and a 24-hour time picker on `raised`
- `Toast`, `SnackHost`, `ToastCard`: the message with Undo, its host, and its card.
  `aboveSnacks` marks an input box, or a line with a button over it; with its `SnackFloor` the host shows a message
  above that, also over the keyboard
- `DialogBarIcons`: in a dialog that fills the screen, status icons that can be read on its page.

**Status**
- `Badge`: a pill with the status word: waiting, sent, done, failed, late, skipped, new or running. One per row
- `StateIcon`: the state of a chat or build as one icon (an arc in the agent colour, yellow question mark, green or red dot)
- `PercentRing`: a 32dp ring filled to a percent with the number inside, for one share in a row (the context used, in Chat settings)
- `StageMark`: the status of a Board task: a dotted ring, a ring, a half disc or a green tick
- `ProjectMark`: how far a project is: a hexagon that fills in quarters, grey, then yellow, then green with a tick
- `StatusDot`: a dot that dims every other second while running
- `WorkArc`: an open ring that turns smoothly, for a step or chat that works for as long as it takes
- `Tag`: a static status word on its status container (pull request review state)
- `SwipeLabel`: the colour, icon and label behind a swiped row
- `FailedState`: what failed, one button and "Show details"
- `EmptyState`, `Loading`, `Spinner`, `Progress`: nothing here, loading, a short load, and work with a known end
- `LoadState`: one page request as `Loading`, `FailedState` or a retry line over data already there
- `Hint`, `ErrorHint`: a muted line on a page, and the same line in the error colour when there is an error

**Cards**
- `RetryBox`: the grey box over the rows it is about, with what could not be saved and Retry
- `AskCard`: the card a chat asks with: a permission, a plan, a question, a block or a review of changes

**Numbers and charts** (rules in [Charts](#charts))
- `StatTile`: one number and the change that explains it, beside one chart (`shared/fixtures/stat-change.json`)
- `Meter`: how much of a limit is used; warn from 90%, error at the limit (`shared/fixtures/meter-state.json`)
- `Table`: numbers compared across rows
- `LineChart`, `CurveChart`: change over time, and evenly spaced categories
- `BarChart`, `PairBars`: signed bars from one zero line, and one thin bar per series
- `ShareBar`, `Sparkline`, `Treemap`, `HeatLegend`: shares of a whole, a trend in a row, tiles by size, and its legend
- `PartBar`: the thin bar of `ShareBar` alone, over rows that name its parts
- `Axis`, `Legend`, `ChartTooltip`, `ChartEmpty`, `ChartLoading`, `Swatch`: the parts every chart uses

### Worked example: Wiki page
The Wiki page has its title in the header, then its meta line and summary, 8dp apart. Claim rows clamp to 3 lines and a tap expands the row in place. The index shows one ListRow "N claims to review" with a Chevron that opens Review claims. Older becomes a collapsible SectionHeader "Not used in chats" (chevron, 48dp, no Show/Hide button and no hint sentence).

## Enforcement

- **Desktop**: the tests in `desktop/app/src/design/tests.rs` check that every guide parses into its Do and Don't pairs and
  that page slugs are unique
- **Phone**: `nativeapp/ui/EnforceTest.kt` (baseline `android/app/src/test/resources/enforce-baseline.json`, which only
  shrinks) fails outside `ui/` on `material3-import`, `material3-qualified`, `raw-dp` and `raw-sp` (use `Tokens`),
  `raw-canvas` (use `ui/Charts.kt`) and `local-part` (a `fun` named like a shared part). `undocumented`: every public
  PascalCase `fun` in `ui/` is named in this doc. `UiRulesTest` and `OneLineTest` check text colours,
  contrast and cut text
