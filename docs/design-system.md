# Design language

Mekk has two clients with one voice and two looks. The desktop app is modelled on VS Code's workbench, with calmer
cards on Mordin's pages. The phone app keeps its own Material look. They share the guidelines in `docs/design/`, the
themes, the chart rules and the wording.

## Tilework

Every colour, size, text style, icon and general part of both apps comes from [Tilework](https://github.com/anshuman13/tilework),
our public design system. It has two libraries with the same themes and icons. Each part has a page with pictures, when to
use it and its options:

| | Desktop | Phone |
| --- | --- | --- |
| Library | `tilework-gpui`, its `main` branch in `desktop/app/Cargo.toml` | `tilework-compose` in `android/app/build.gradle.kts` |
| Parts | [gpui/docs/components](https://github.com/anshuman13/tilework/tree/main/gpui/docs/components) | [compose/docs/components](https://github.com/anshuman13/tilework/tree/main/compose/docs/components) |
| Mekk's own | `desktop/app/src/theme/` | `nativeapp/ui/` |

- **Mekk has no colour, size, icon or general part of its own.** What is missing is added to Tilework.
  Mekk keeps only what knows about chats, tasks and agents, built from Tilework's parts.
- **Themes** are Violet, Rose, Blue, Teal, Orange, Graphite and Ink, each complete in light and dark. Settings picks one and
  light, dark or the system. Ink, black and white, is the first one. An id that no theme has gives Ink.
- **Mekk follows Tilework's `main`.** Work goes on Tilework's `dev` branch and is merged to `main` when its checks pass.
  Tilework makes a release only for a large set of fixes or features, and Mekk does not wait for one.
- **Take the newest `main`, desktop**: run `cargo update -p tilework-gpui` in `desktop/`. `Cargo.lock` keeps the commit.
- **Take the newest `main`, phone**: the library is not on Maven Central, so its files are in `android/libs/maven`. In a
  checkout of the same commit run `./gradlew :tilework:publish` in `compose/`, put the `.aar`, `.module` and `.pom` of
  that version in place of the old ones and, if the version changed, change it in `android/app/build.gradle.kts`.
- Read the changelogs first. A line that starts with "Breaking:" needs a change here.

## Guidelines

The guidance lives once, in `docs/design/`. The desktop app compiles the ten files in and shows them on its Design system
page:

- [Principles](design/principles.md): calm, content first, one accent, function first, say less
- [Voice and tone](design/voice.md): labels, value as meta, status words, errors, buttons and confirms
- [Layout and grid](design/layout.md): the window, page widths, spacing, folding, row density
- [Hierarchy and typography](design/hierarchy.md): which size where, weight and space over more sizes
- [Colour usage](design/colour-usage.md): surfaces, list colours, accent, status, profiles and agents
- [Iconography](design/iconography.md): sizes and the action-to-icon table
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

## Desktop

`Theme::of(cx)` has the colours and `theme::tokens` the sizes. The theme follows macOS or the choice in Settings.

### Type

| Token | Use |
| --- | --- |
| `TEXT_META` | section labels, badges, captions |
| `TEXT_SMALL` | buttons, descriptions, meta lines |
| `TEXT_BODY` | row labels, fields, menus, running text |
| `TEXT_TITLE` | a workbench page or chat title |
| `TEXT_READING`, `TEXT_HEADLINE` | replies and documents; headlines on Mordin pages |
| `TEXT_SIDE_TITLE` | the title of what a chat changed or a review found, beside the chat |
| `TEXT_LARGE_TITLE` | the title of a Mordin page |

Code uses `FONT_CODE` at `code_size()`, the size set in Settings > Editor.

### Colour roles

Where Mekk uses which colour. The Colour page of the Design system shows the values of the theme that is on.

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
tab line, the current diff block, drop lines, links and switches that are on. `accent_soft` is the wash behind a chosen pill
or chip. While the keys are in use, a line in `focus` marks the row they are at, drawn only through `kit::stop`, `at` and
`picked`. The open page in the activity bar is an outlined tile, lower in a low window, with a marker at the window edge.

No repeating animation runs anywhere, so an idle window draws nothing.

### Mekk's own pieces

`theme/press.rs` ties a Tilework button to the page that draws it. Every pane of the sidebar (Mordin, Explorer, Source
Control, Pull requests, Sessions) is built from `sidebar/parts.rs`: `title`, `search`, `section`, `heading`, `link`, `sign` for
what a chat does, and `chat_row`.

Finance, Travel, Usage, Deploy, MCP servers and Settings start with `kit::title_bar`. Times and dates are written by
`time.rs`: 24 hours, the day before the month, the year only when it is not this one. What an action did goes in `kit::note`, a
failed load in `kit::failed`, and a field that also changed on another device gets `kit::changed` through `held::Field`.

The Design system page (`desktop/app/src/design/`) shows the guidelines, the tokens and the parts with live demos. A click on a
token or part copies its name.

### Worked example: Source Control

The page is the reference for the workbench look: a 35px header with the branch and actions, the commit box, then Staged
Changes and Changes as section labels over 22px rows. A row shows the name, the folder dimmed after it and its status letter;
Stage, Unstage and Undo show on hover in the same place, so nothing moves.

## Charts

Tilework draws every chart. These are Mekk's rules for what goes in one:

- Change over time is a line, a comparison of amounts is a horizontal bar, shares of a whole are share bars. A single number is a stat.
- One y-axis. Two measures of different scale are two charts, or rebased to a common base (portfolio vs SPY and QQQ is indexed to 100 at the range start).
- Series take `chart1..6` in token order, by entity, never by rank: portfolio `chart1`, SPY `chart2`, QQQ `chart3`; holdings, currencies and sectors in share bars take the same order. A filter that drops a series does not repaint the rest. A 7th row is grey, so long lists should fold into "Other".
- Gain and loss are `gain` and `loss`, not the status `ok` and `err`, and always carry a sign or a word as well (`+1 240 kr`, `-3.2%`, "Loss"). A stock's or index's line takes them by its period's change. The portfolio's stays `chart1`, and the change above it takes the colour.
- Stale account data and the VIX stress note use `warn`, always as text.
- Log scale is offered on price charts only, never on gain bars, rebased lines or anything that crosses zero. The desktop offers it on 5Y and 10Y.
- Under the mouse the page adds a trade to the date ("Bought 10 at 128,40"), and the number above the chart turns into that day's value.
- Ranges (1M / 6M / 1Y / 2Y, or 1M / 1Y / All) are a segmented control above the chart. An empty range shows one line in place of the plot, and the range buttons stay.
- The heatmap is Tilework's, with seven steps cut at ±0.25, ±1 and ±2%. Tiles are sized by market cap in USD. A tile without a size is left out and counted in a "N not sized" line under it. A Heatmap / Table toggle sits above, remembered per device. The desktop shows tiles of one size in market-cap order.

## Phone (native Android)

Rules for the native app in `android/`. It keeps its own Material look and does not follow the desktop's sizes. Screens follow the
same [Content patterns](design/patterns.md) as the desktop.

### Foundations
- **Chat header** (`ChatHeader`) is 52dp without a hairline: Back, a one-line headline title over one line with the state in its colour and the project in `fgMuted`, and the chat menu, which starts with New chat. The prompt being read replaces the muted line, and while you scroll down or type the header is that one line, 34dp. Everything above the messages is at most 104dp. The tab bar (`TabBar` in `Shell.kt`, below 600dp) is flat on `bg` with a hairline above it, 64dp, icon above label: the active tab is `fg` with a medium label, the others `fgMuted`. A chat has none. The rail from 600dp keeps a neutral `selected` pill. A selected ListRow is `selected` too, with `fgMutedSelected` meta. The composer (`ComposerBox`) is a one-row pill of Add, field and mic while empty, and a `radiusLg` box with the text over its controls while you type, dictate or have a draft. Dictating, the controls are Cancel, `LevelLine`, Stop and Send.
- **Running line** (`RunningLine`) sits above the composer without a hairline, 48dp, in footnote text: "All work" on the left and the other chats on the right, both in `fgMuted` with a chevron and each its own tap target. Only the words that need the user are `needsYou`.
- **Chats sheet** (`ChatsSheet`) is flat: sections of rows on the sheet with `StateIcon`, and one `AskCard` under the first chat that asks something, so no card sits in another. A new card takes no taps for half a second, because it appears where the last answer was given.
- **Header** is at least 64dp with a 20sp semibold title that wraps and at most two icons at the right (more go in a More menu). The title's first line sits level with the icons, so a second line or a muted line grows the header downwards. There is no icon beside the title. A muted line under it is only for a page whose data has a date that matters. The scope chip shows only on tab roots, never on a page with a back button. Mordin roots have no chip: a Lists button (`menu`, opening the drawer) replaces Back, and the profile label is muted text after the title (`PageHeader` `trailing`).
- **Sheet** opens with a title row (56dp, 20sp, an optional count and one trailing icon action), and its rows sit in Groups.
- **Show all and Copy**: a folded list ends in `ShowAll` or `MoreRow` (a muted line after the rows, never a row inside the Group). Copying goes through `rememberCopyText()`, which shows "<what> copied"; no other code calls `setText` (`UiRulesTest`).
- **Loading and EmptyState**: a loading page shows `Loading` (spinner and one line), and a chat, Meetings and the pages of today `LoadingText` (the line alone). A page-level EmptyState has `small = false`, one line and one button, and starts a third down the window on every page. `ErrorState` is the same for an error: what failed, one way on, and the raw text behind "Show details". A section's EmptyState is small and sits under its SectionHeader, never inside a Group.
- **Separation** is by tone: `bg` page, `surface` for bars and cards, `raised` for menus and dialogs. Hairlines only sit between rows of a group.
- **Reading width**: the Mordin tab and the list pages of More (Settings, MCP, Pull Requests, Deploy, Travel; `cappedRoute` in `app/Tabs.kt`) sit in a centred column of at most `pageMax` (760dp) on wider windows. Mordin caps its content inside `CodexScreen`, so the snackbar keeps the full width. Chat, Sessions, agent and work screens and the tools (Files, Source Control, Terminal, Sketches) use the full width.

### Colour
- Text is `fg` or `fgMuted`, never `fgFaint`; `UiRulesTest` fails on a `Text(` line coloured `fgFaint`.
- A search match is `accentSoft` under the line's text colour, and the current match `primaryContainer` with `onPrimaryContainer` text. Text backgrounds are tokens, never `.copy(alpha)` (`UiRulesTest` checks it).
- Accent is only for the primary action, links and the cursor, never for status.
- A status colour always appears with an icon or a word: `needsYou` needs you, `ok` done, `warn` waiting, `err` failed or late, `agent` running, `info` new or upcoming.
- Profile hues (`work`, `personal`) are only 8dp dots beside the profile word.
- Page and area icons are `fgMuted`, on a `sunken` tile where they have one. No page has a colour of its own.
- The terminal draws `ansi0` to `ansi15` on `containerLow`, with normal and bright apart, and default text in `fg`.

### Interaction
- Every clickable has the default Material ripple (`indication = null` only on a scrim); IconBtn's is circular.
- An `ItemRow` has no kebab: a long press opens its menu (for a chat a sheet, `onHold`) with a long-press haptic, and the item's own page has the same actions. A ListRow with a More menu shows the kebab, and long press opens the same menu.
- A swipe action (`SwipeRow`: start-to-end done or pin, end-to-start snooze or archive) also sits in the menu and shows a 5 s Undo snack.
- Menus have at most six entries; forms and pickers open in `Sheet`.
- Back follows the one history of the app (`History.kt`), and pages change at once. A page has a `BackHandler` only for what is open on it; there is no in-app edge swipe and no swipe between tabs. A sideways swipe on the chat title (`titleSwipe`, 48dp) goes to the next or previous open chat; the Chats sheet and TalkBack actions do the same.
- Hide on scroll and the FAB follow the navigation spec.

### Mekk's own parts

Every public composable in `nativeapp/ui/`; `EnforceTest` fails when one is missing here. The rest is Tilework's.

- `AgentViewTheme`: Tilework's theme with the choice in Settings and the words Mekk uses; wraps every screen
- `PageBody`: the full-size page background under a page's content
- `WhileStarted`: runs a block while the app is in the foreground and again after each return to it
- `Markdown`, `CodeBlock`: Tilework's, with links to files, diagrams and, for shell, Run in the terminal
- `ItemRow`: the row of tasks, asks, chats, routines and meetings: a `RowLead` (ring, sign, the square tick of a picked row, time, icon, blank to stay in line
  with ringed rows, or none to start at the edge), a title in medium weight on at most
  two lines, one muted line and one short time, or a chevron or text button in its place. In lists of chats all of it stands in the middle of the row (`middle`). A tap opens it, a tap on the ring completes it, the swipes
  (`doneSwipe`, `laterSwipe`) are also TalkBack actions, and a long press opens its menu. `lined` is the lower row of a
  page that is a list of tasks: regular weight, its parts on one middle, a line under it
- `TickRow`: a step to tick, a ring and its whole text, grey once done
- `StateRing`: the ring at the start of a row: needs you `needsYou`, working `agent`, ready `ok`, a plain task `fgMuted`.
  `stateLine` puts the state's word in its colour on the muted line
- `itemGroup`: a bold heading without a count, the first three rows, then "Show N more". A group without rows is not shown
- `SignIcon`: what a chat does by its shape: a question mark needs you, an open ring works, a cross stopped, a dot has a new
  reply, a ring with a tick is ready. A quiet chat has none. The Mac draws the same shapes (`sign` in `sidebar/parts.rs`)
- `StageMark`: the status of a Board task: a dotted ring, a ring, a half disc or a green tick
- `ProjectMark`: how far a project is: a hexagon that fills in quarters, grey, then yellow, then green with a tick
- `LoadState`: one page request as `Loading`, `ErrorState` or a retry line over data already there
- `AskCard`: the card a chat asks with: a permission, a plan, a question, a block or a review of changes

Elsewhere: `MordinSays` and `RowCardView` (`codex/thread/`) are Mordin's sentence with a `Panel` under it, and `HeldLine` is what
you answered, in the place of its card, with Undo for 5 seconds. A cut text is listed with its route in `OneLineAllow.kt`, and
`OneLineTest.kt` fails on one that is not.

### Worked example: Wiki page
The Wiki page has its title in the header, then its meta line and summary, 8dp apart. Claim rows clamp to 3 lines and a tap expands the row in place. The index shows one ListRow "N claims to review" with a Chevron that opens Review claims. Older becomes a collapsible SectionHeader "Not used in chats" (chevron, 48dp, no Show/Hide button and no hint sentence).

## Enforcement

- **Both**: `scripts/rawColours.test.ts` runs in `bun run check` and fails on a colour written by its value in either app. Only the
  terminal's 256 colours may.
- **Desktop**: the tests in `desktop/app/src/design/tests.rs` check that every guide parses into its Do and Don't pairs and
  that page slugs are unique
- **Phone**: `nativeapp/ui/EnforceTest.kt` (baseline `android/app/src/test/resources/enforce-baseline.json`, which only
  shrinks) fails on `material3-import`, `material3-qualified`, `raw-colour`, `raw-dp` and `raw-sp` (use Tilework), and outside
  `ui/` on `raw-canvas` and `local-part` (a `fun` named like a shared part). `undocumented`: every public PascalCase `fun` in
  `ui/` is named in this doc. `UiRulesTest` and `OneLineTest` check text colours and cut text
