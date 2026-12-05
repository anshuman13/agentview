# Design system v2

Tokens live in web/src/styles/tokens.css (scales first, then roles); primitive styles live in
web/src/styles/components/*.css; React primitives live in web/src/ui and are imported only through its index
(`ui/index.ts`); Android's live in `nativeapp/ui/`. Features compose these and keep only layout in their own CSS,
and the enforcement tests (see Migration) keep it that way. Components read role tokens
(`--type-*`, `--radius-*`, `--elev-*`, `--state-*`, colour roles), never raw scale values.

Sources: Elastic EUI for panels, empty prompts, density and colour roles; Material 3 for state
layers, elevation levels, the shape scale, type roles and touch targets.

## Guidelines

The guidance lives once, in `docs/design/`, and renders on `/design/<slug>`:
- [Principles](design/principles.md): calm, content first, one accent, function first, say less, space not boxes
- [Voice and tone](design/voice.md): labels, value as meta, status words, errors, buttons and confirms
- [Layout and grid](design/layout.md): page widths, spacing rhythm, density, folding, row density
- [Hierarchy and typography](design/hierarchy.md): which type role where, two sizes per screen
- [Colour usage](design/colour-usage.md): accent, status, profile, agent and area hues
- [Iconography](design/iconography.md): codicons and line icons, sizes, the action-to-icon table
- [Motion](design/motion-usage.md): durations, easing, what moves, reduced motion
- [Accessibility](design/accessibility.md): contrast, focus, targets, labels and ARIA
- [Content patterns](design/patterns.md): empty states, errors, loading, confirmations and undo
- [Page templates](design/templates.md): list, detail, settings and sheet pages


## Foundations

### Type roles (Apple iOS text styles)

Each role names an Apple text style. Desktop keeps dense sizes; coarse pointers use Apple's.

| Role | Apple style | Desktop | Touch | Weight |
| --- | --- | --- | --- | --- |
| large-title | Large Title | 34px | 34px | 700 |
| title | Title 2 | 22px | 22px | 700 |
| headline | Headline | 14px | 16px | 600 |
| body | Body | 13px | 16px | 400 |
| callout | Callout | 13px | 15px | 400 |
| subheadline (meta) | Subheadline | 12px | 14px | 400 |
| footnote | Footnote | 12px | 12px | 400 |
| caption | Caption 2 | 11px | 12px | 400 |
| label | Footnote, 500 | 12px | 12px | 500 |
| reading | Reply and message text, app font | 15/21px | 16/24px | 400 |
| display | Title 1 | 28px | 28px | 700 |
| section | Section labels | 12px | 12px | 400 |
| input | Fields | 16px | 16px | 400 |

List row titles are `--row-title` 14px on desktop (15px on the phone). Section labels (sidebar title, sessions group header, More "Tools", git section heads) are `--type-section-size` 12px, `--type-section-weight` 400 (500 for panel heads), sentence case without uppercase or tracking (26 Nov 2026).

Tokens: `--type-{role}-size`, `--type-{role}-weight`, `--type-{role}-line`; `--type-meta-*` is the
subheadline. The Apple scale is `--fs-large-title` 34, `--fs-title1` 28, `--fs-title2` 22,
`--fs-title3` 20, `--fs-headline` and `--fs-body` 17, `--fs-callout` 16, `--fs-subheadline` 15,
`--fs-footnote` 13, `--fs-caption` 12, `--fs-caption2` 11. The step ladder `--fs-2xs` to `--fs-2xl` is 10, 11, 12, 13, 14, 15, 16 on desktop and 11, 12, 12, 14, 15, 16, 16 on touch, then `--fs-3xl` 18, `--fs-4xl` 22, `--fs-5xl` 26, `--fs-6xl` 28; it never shrinks going up (`styles/typeLadder.test.ts`). Feature CSS has no literal font sizes.
`reading` sets the Markdown of an assistant reply and a user message in the app font, like Claude Code (27 Nov 2026; the serif `--font-serif` is left for wiki and meeting titles). Code stays mono.
Touch runs the text roles one step below Apple's sizes. Inputs stay at 16px so iOS does not zoom.

### Spacing (EUI density)

2px unit: `--sp-N` = N x 2px. Inside a control `--sp-2` to `--sp-6`; between controls `--sp-4`;
panel padding `--sp-8` (`--sp-2 --sp-6` for dense list panels); between sections `--sp-12`.
Markdown (`.md` on web, `MdBlocks` on Android; replies, wiki and meeting pages) spaces paragraphs, lists, code and
tables `--md-gap` (14px, 16dp on Android), list items `--md-item-gap` (4px) and puts `--md-head-gap` (20px) above a
heading and 6px (8dp) below it, close to Claude.app's 0.8 em block gap (27 Nov 2026). Blockquotes have a 3px
`--border-strong` bar and muted text inset 12px on both.
Tables on both draw row dividers only (`--border-strong` under the header, `--border` under each row), a semibold
header with no fill, top-aligned cells padded 8px top and bottom and 12px on the right, text in the UI font (in chat at
subheadline size, 15px desktop and 14 phone, beside the serif prose), and scroll sideways when wide.

### Radius

| Token | Value | Use |
| --- | --- | --- |
| `--radius-sm` | 6px | fields, chips, tags, inline code |
| `--radius` | 8px | buttons, icon buttons, rows |
| `--radius-lg` | 12px | panels, menus, cards, composer |
| `--radius-sheet` | 16px | sheets |
| `--radius-pill` | pill | badges, pills, bars |
| `--radius-round` | 50% | circles |

### Elevation (Material 3 levels, EUI borders)

| Level | Token | Surface | Use |
| --- | --- | --- | --- |
| 0 | `--elev-0` none | `--bg` | page content |
| 1 | `--elev-1` 1px `--border` ring | `--surface` | panels, cards |
| 2 | `--elev-2` = `--shadow-sm` | `--raised` | sheets, dragged rows |
| 3 | `--elev-3` = `--shadow-lg` | `--raised` | menus, dialogs, popovers |

Level 1 is a hairline drawn with box-shadow, so it never shifts layout. Only 2 and 3 cast shadows.

Stacking reads `--z-base` 1 (local lifts), `--z-raised` 2, `--z-float` 5, `--z-overlay` 10, `--z-popover` 20 and `--z-sheet` 50; feature CSS has no numeric z-index.

### State layers (Material 3)

Interactive controls lay a tint of their own content colour (`currentColor`) over their fill:
hover `--state-hover` (6% light, 8% dark), focus `--state-focus` 10% plus the focus ring (see Tokens),
pressed `--state-press` = hover (Claude has no separate pressed layer), selected `--state-selected` (11% light, 15% dark). Each control sets `--fill`; buttons.css draws
`linear-gradient(color-mix(currentColor var(--state), transparent)), var(--fill)`. One rule
covers every variant, works on any fill, and shows pressed feedback on touch. Disabled is 50%
opacity with no layer.

### Tokens

- `--focus-ring`: `1px solid --focus` (#257DE0, Claude's focus blue), used as `outline: var(--focus-ring)`.
- `--focus-offset`: 1px outset. Buttons, IconButtons, Chips, fields, and the base.css fallback for other buttons and links.
- `--focus-offset-inset`: -2px. Rows, AskRows, menu items and section heads, which sit edge to edge and would clip an outset ring.

The ring shows on `:focus-visible` only, never on mouse focus. No primitive hard-codes a ring colour or width. /design shows each ring in a "focused" Story through the `.ds-focus` wrapper.

### Motion

Durations and easing are on the Motion token page; how motion is used is in [Motion](design/motion-usage.md).

## Colour roles (EUI semantic roles)

| Role | Token | Meaning |
| --- | --- | --- |
| surface | `--bg` | page content |
| surface-raised | `--raised` | menus, sheets, dialogs |
| on-surface | `--fg` | primary text and icons |
| muted | `--fg-muted` | secondary text, idle icons |
| faint | `--fg-faint` | alias of `--fg-muted` |
| accent | `--accent`, `--accent-text`, `--accent-fill`, `--accent-soft` | interaction only |
| danger | `--err` | failed, late, destructive |
| ok | `--ok` | done |
| work | `--work` | Work profile mark |
| personal | `--personal` | Personal profile mark |

As of 26 Nov 2026 both themes use Claude desktop's neutral greys, sampled from Claude.app on the mini (`.claude/specs/claude-look-ref/colors.md`).

| Token | Dark | Light | Use |
| --- | --- | --- | --- |
| `--bg` | #191919 | #FFFFFF | page and main pane |
| `--surface` | #232424 | #FCFCFC | sidebar and chrome |
| `--group-card` | #202020 | #F7F7F7 | group and Codex cards |
| `--raised` | #303030 | #FFFFFF | menus, sheets, dialogs |
| `--sunken` | #151515 | #F3F3F3 | code, inputs |
| `--border` | #393A3A | #E2E2E3 | hairlines |
| `--border-card` | #2B2B2B | #EBEBEB | card outlines |
| `--border-strong` | #4A4A4A | #CFCFCF | field outlines |
| `--fg` / `--fg-strong` | #EFEFEF / #F7F7F7 | #191919 / #0F0F0F | text |
| `--fg-muted` (= `--fg-faint`) | #9C9C9C | #666666 | secondary text, placeholders |
| `--field` | #2A2A2A | #F3F3F3 | field fill |
| `--scrim` | rgba(0,0,0,.6) | rgba(0,0,0,.5) | behind sheets and dialogs |
| `--hover` | rgba(255,255,255,.07) | rgba(0,0,0,.06) | hovered row |
| `--selected` | rgba(255,255,255,.15) | rgba(0,0,0,.11) | selected row, active menu item, segment |
| `--fg-muted-selected` | #CCCCCC | #575757 | muted text on `--selected` (4.5:1) |
| `--ok` / `--warn` / `--err` | #3FB950 / #E49C06 / #F87F7F | #0A7218 / #855703 / #A42629 | status |
| `--diff-add` / `--diff-del` | #32D74B / `--err` | #006C10 / `--err` | diff lines |
| `--focus` | #257DE0 | #257DE0 | focus ring |

Blue stays the single accent (23 Nov 2026): `--link` and `--accent-text` #7AA7F0 / #2B59A8, `--accent-fill` #2F6BD8. Claude's green #10A122 fails 4.5:1, so `--ok` is darker in light and lighter in dark. Violet is the meeting area hue (`--c-meeting`) and the syntax keyword hue; no state or interaction role is violet.

Work and info stay blue beside the blue accent; Work is a dot next to a "Work" label in Codex lists and never in the chat. Codex areas have a hue (28 Nov 2026): tasks blue `--c-task`, meetings violet `--c-meeting`, wiki brown `--c-knowledge`, jobs teal `--c-job` (`--agent`), travel sky `--c-travel`, finance green `--c-finance`, each with a `-soft` wash at `--tint` (14%); they mark area tiles and icons only, never text.

Chrome behind content is `--surface` (a step from `--bg`). Soft tints are the role
colour at 14% (`--warn-soft`). Selected is neutral `--selected`, not blue `--accent-soft` (26 Nov 2026).

### Code colours (4 Dec 2026)

All code (chat code blocks, tool input and output, edit and review diffs, Read output, the web editor and its diff
views, the phone's file view) is coloured in nine kinds, one `--syn-*` token each: keyword, string, operator, number
(also booleans), comment (italic), type, property, definition (the name a `function`, `fun`, `def`, `fn` or `func`
defines; YAML and INI keys), invalid. Web maps CodeMirror's `.tok-*` classes to the tokens in `base.css` (`kindOf` in
`ui/codeHighlight.tsx`); the editor uses the same classes, with no CodeMirror theme. Android maps its `Syn` kinds in
`synStyles` (`workspace/PagesUi.kt`). Fence tags and file names resolve to about 30 language ids through
`shared/codeLangs.ts` (Android `codeLang`), checked by `shared/fixtures/code-langs.json`; `shared/fixtures/code-colors.json`
holds one sample per language with the kinds both sides must give. Tool output that is a unified diff
(`shared/diffLines.ts`) shows added lines as string, removed as property and headers as comment. Text over 100 000
characters stays plain outside the editor.

## Components

`/design` is the design system site (web/src/design/Site.tsx): a side nav with an Overview, one page per guide in `docs/design/` (Guidelines, rendered from the Markdown by `design/guides/GuidePage.tsx`, live Do / Don't examples from `design/guides/examples.tsx`, checked by `design/guides/guides.test.tsx`), one page per token group (colour, type, spacing and size, radius, elevation, motion) and one page per component, opened from Settings, About, in dev mode or when the hub reports debug. Features import every component from `web/src/ui` (the index, `ui/index.ts`), never from a file inside it; `ui/index.test.ts` fails on a deep import of a name the index exports, and each component has a `<Name>Props` type there. A component page shows its live demo (`web/src/design/pages/<slug>.tsx`), a props table and a Do / Don't pair from its doc record in `web/src/design/docs.ts`, whose `keys` list is type-checked against the component's own props, so the table cannot drift. Token pages list every token of their group from `tokens.css` (grouped in `design/tokens.ts`) with its live value in the current theme and a sample. The URL carries the state: `/design/<slug>?theme=light|dark&width=phone|desktop`, all optional, unknown slugs show the Overview and unknown values are ignored, for example `/design/chip?theme=light&width=phone`. A query theme is not saved as the app theme. The toolbar's link button copies the page URL. A new primitive gets an export in `ui/index.ts`, a doc record, a demo page and a section here; `web/src/design/stories.test.tsx` checks all four and that every grouped token is on its page.

### Button (iOS button styles)
`<Button variant size icon href>`; `.btn .btn-{variant} .btn-{size}`. With `href` (plus `target`, `rel`) it renders an `<a>` with the same classes, for buttons that open a link. Variants filled, tinted, gray, plain,
danger; sizes sm 28px and md 34px (`--radius` 8px, Claude desktop buttons, 26 Nov 2026), lg 50px (12px radius, 17px semibold).
Gray and plain lay a neutral `--fg` layer at `--state-hover-control` (11% light, 8% dark: Claude #E5E5E5 / #3F3F3F) on hover and press; filled, tinted and danger keep their own colour at `--state-hover`. Pressed equals hover, with no scale. Android `Button` uses `Tokens.radius` for sm and md.
On coarse pointers sm and md keep their look but get a 44px hit area (an `::after` layer).
Old names still work: primary is filled, secondary (default) is gray, quiet is plain.
`<Pressable link>` is the chromeless button for clickable text, row titles and tiles: it resets the native look (no padding, border or fill, inherited font and colour) and keeps the focus ring; `link` gives `--accent-text` and an underline on hover. The feature lays it out; it never draws its own button chrome.

| Variant | Label | `--fill` |
| --- | --- | --- |
| filled | `--on-accent` | `--accent-fill` |
| tinted | `--accent-text` | `--accent` at 15% |
| gray (default) | `--accent-text` | `--hover` (systemFill) |
| plain | `--accent-text` | none |
| danger | `--err` | `--err` at 14% |

### IconButton
`<IconButton icon label size on>`; square, `--radius` 8px, `--fg-muted`, `--fg` on hover over an `--fg` layer at `--state-hover-control` (pressed the same), `.on`
is `--accent-text`. 28 / 36px, 44px on touch (Material 48dp target, sized to iOS 44pt). 44px hit area at max-width 480px.
Glyphs and sizes follow [Iconography](design/iconography.md).

### Chip
`<Chip on late size icon href>`; `.chip.chip-btn`. Filters and quick picks (Material filter chip). With `href` (plus `target`, `rel`) it renders an `<a>` with the same classes, for chips that open a link.
Height `--size-2xl`, padding `--sp-4`, label type, `--radius` (8px). Quiet: `--fg-muted`, no fill; hover and press lay `--fg` at `--state-hover-control` like IconButton, with no press scale.
On: `--fg` over neutral `--selected` (Claude segmented tab, 26 Nov 2026; Android `av.selected`, radius 8dp). Accent chips keep `--accent-soft`. Late: `--err`. Static `.chip` is a read-only tag. 44px hit area at max-width 480px.

### Field
Fill `--field` (#F3F3F3 light, #2A2A2A dark, Claude desktop settings fields sampled 26 Nov 2026), no border at rest,
`--border-strong` border while focused plus the focus ring on keyboard focus, `--radius` 8px, padding `--sp-2 --sp-4`,
placeholder `--fg-faint`. Search boxes (`.page-search`, `.wk-search`, `.jb-search`, `.as-search`) use the same fill,
radius and focus border. Android `TextField`: `sunken` fill, 8dp radius, `borderStrong` hairline only when focused;
`SearchField` stays a pill (touch). Borderless only where the field is the page content.

### Menu
Elevation 3 on `--raised`, `--radius-lg`, padding `--sp-2`. Items 32px (44px on coarse pointers), padding 0 `--sp-6`, gap
`--sp-4`, body type, `--radius` 8px. Since 26 Nov 2026 hover, focus and press lay a neutral `--fg` layer at `--state-selected` (Claude #E5E5E5 / #4F4F4F), instant; a danger item uses an `--err` layer at 10% (Claude #FAE7E7 / #523232). Danger item last, in `--err`. Android `MenuItem` keeps 48dp rows; its ripple is inset `sp2` with `radius` corners.
`<Menu trigger onClose>` with `<MenuItem icon danger href>` and `<MenuSeparator>` (web/src/ui/Menu.tsx,
components/menus.css). Arrow keys, Home and End move, typing a letter focuses the next item starting with it (repeats cycle, a multi-letter buffer resets after 700ms), Esc closes and refocuses the trigger, a press
outside closes. At max-width 480px the Menu is a bottom sheet portaled to the body (`--scrim` backdrop that closes it, 44px items, top radius `--radius-sheet`, `--safe-bottom` padding); the popover stays above 480px. Status: built; every menu uses it. cp-pop stays (it is a listbox), and `.as-menu` is the Lists button at the start of a Codex header (phone width only), not a menu.
Icons in menus follow [Iconography](design/iconography.md#menus).
`look="dl"` is the design language menu (Source control first, every menu by the old-system deletion): `popover="manual"` in the top layer, placed in script (`placeMenu`: below with left edges aligned, above only when it does not fit, right edges aligned when it does not fit to the right, clamped 2px inside the viewport), on `--surf-overlay` with a 1px border, `--shadow-md` and `--r-menu`, 24px items with 4px side margins and `--r-control`, `--overlay-hover` on hover and keyboard focus, shortcut 12px at 0.7, disabled 0.4. It fades and scales from 0.97 at the trigger corner in 120ms, not when opened by keyboard, and focuses its first item only when opened by keyboard (`lastInputWasKeyboard`).

### Row
Height `--row-h` 40px (`--touch` on coarse pointers), padding `--list-pad`. Leading check or
icon, title in body type up to 2 lines, meta in label type `--meta-fg`, trailing
IconButton sm or Chip shown on hover. Hairline only between groups.
`<Row leading title meta trailing lines href onClick>` (web/src/ui/Row.tsx, components/rows.css): 48px
minimum, title clamps to 1 or 2 lines, a hairline under each row starts at the title, state layers
as buttons (hover instant, press equals hover, a current or selected row `--state-selected`, one step darker than hover), a button, a link (with href) or a plain div that holds its own controls and passes its props on (`plain`). A button or plain Row takes an optional `action` (one IconButton sm) beside it. Anatomy, left to right: optional leading (24px), title, one meta line, one state slot, optional menu. Title and meta wrap to 2 lines each before an ellipsis (web `lines = 2` by default, Android `lines = 2`, `metaLines = 2`); pass 1 only for a list where a second line would mislead. `state` is the slot, at most one Badge or one short Status language word, at least `--row-state-w` (80px, Android `rowStateW`) and growing to fit it, content at its right edge; a row without a state gives its text the full width. `menu` (the Menu items) adds the one IconButton sm "kebab-vertical" labelled More through the `action` wrapper, last in the row; a long press opens it unless the caller passes `onLongPress`. `trailing` stays for content outside the anatomy (chevrons, counts). `AskRow` (web/src/ui/AskRow.tsx) is a Row with up to two actions at the end (one primary item and a More menu), used for Show all and the overview ask rows. Status: built; the topic timeline and meeting actions in Meetings, the digest, brief and Prep cards, the wiki page claims and search hits, and the Settings page use it.

Testing: Row and Chip are tested by rendering to static markup and asserting the root element, classes and each branch (plain, href, action) in `web/src/ui/Row.test.ts`, `longPress.test.ts` (the press timer) and `Button.test.ts`. A new branch or class on one of them needs a case in its test. `web/src/app/pages.smoke.test.tsx` renders Overview, Tasks, Meetings and `/design` on an empty store; a new top-level page or list gets a case there. `web/src/design/stories.test.tsx` checks that every primitive in this section has a page in `/design`.

Accessibility: a Row that opens something (button or link) takes its name from title and meta, so both must be real text. An IconButton always has `label` (it becomes `aria-label` and shows as its Tooltip; no `title`). Menu items are `role="menuitem"` inside `role="menu"`.

### AskRow
`<AskRow title meta actions>` (`ui/AskRow.tsx`): a Row with up to two actions at its end, one primary Button sm and an optional More IconButton; see Row.

### Confirm
`<Confirm title detail action run onClose input? neutral? extra?>` (`ui/Confirm.tsx`), raised through `confirm()` in `codex/view`: a Dialog with `alert`, icon, title, one detail line, an optional input, Cancel and one action named by its verb. Destructive by default (Button danger), `neutral` for a primary action. Focus on the action (or the input), Esc and the scrim cancel. Android: `ConfirmDialog` over `Dialog`.

### QuickPick
`<QuickPick title items current anchor onPick onClose extra?>` (`ui/QuickPick.tsx`): a filtered list under an anchor for long lists (models, repos). Type to filter, arrow keys move without wrapping, Enter picks, Esc closes and refocuses the trigger; a bottom sheet on touch. For 2 to 5 values use Chips.
Its two parts are exported for other pickers: `<Overlay label className onClose anchored? position?>` is the dimmed
panel with Back (role dialog; the command palette and the shortcuts sheet use it), and `<Listbox>` is the `role="listbox"`
option list of a combobox whose field keeps focus (composer `@`/`/` pop, wiki recipes, palette results).

### Panel (EuiPanel)
`<Panel title action padding>`; `.ui-panel`. Claude's list card (26 Nov 2026): `--group-card` fill (#F7F7F7 / #202020), `--radius-lg`, no shadow, hairline border in dark only. Android `Panel` uses `groupCard` with its hairline.
Padding md `--sp-8`, sm `--sp-2 --sp-6` for panels holding rows. Optional header: title role
on the left, an action (IconButton sm or Button quiet sm) on the right. No nested panels.

### Card
`<Card cover title meta selected>` and `<CardGrid>` in `ui/Card.tsx`; `.ui-card`, components/cards.css. A preview card for Travel trips and Sketches, styled as Claude's list card (26 Nov 2026): `--group-card` fill, `--radius-lg` (12px), no shadow, hairline border in dark only; hover and press a 3% `--fg` layer (#F0F0F0 vs Claude #F1F1F1). Cover on top (16:10, an img or iframe fills it), then the title (one line) and a meta caption; children (a state chip, totals) follow in the body. `selected` lays the neutral `--state-selected` layer with a `--border-strong` edge and sets `aria-pressed`. `CardGrid` fills columns of at least 220px and is one column at 600px and below. Tested in `web/src/ui/Card.test.ts`. Android: `Card` and `CardGrid` in `ui/Cards.kt` (`groupCard` fill with a hairline; selected is `av.selected` with a `borderStrong` hairline), columns from `cardColumns`, tested in `CardsTest.kt`.

### Badge
`<Badge status label? reason? count?>` in `ui/Badge.tsx`; `.badge`. Pill, `--size-2xs` high, `--fs-2xs` 600, foreground `--bg`.
The visible text is the status word in sentence case, or "N word" with `count` ("2 failed"). No other text.
- Seven words (Status language): waiting `--warn`; sent and done `--ok`; failed and late `--err`; skipped `--hover` with `--fg-muted`; new `--accent-fill`.
- Labels: `label` replaces the word only for "Needs you", "To review", "Needs review" and "Held" on waiting and "Live" on running, "Near cap" on waiting, "Overdue" on late, and on a Memory file row for "Conflicts" on waiting and "In wiki" or "Stale" on skipped.
- Reason: `reason` becomes `aria-label` and `title`, never visible text ("Missed" renders Late with that reason).
- Digits-only exception: count badges (tab bar, nav, Section count, group counts, the phone Jump to latest reply count) stay a raw `.badge` with neutral, quiet, waiting or running tone and hold only digits.
- Progress exception: the Today header shows one quiet `.badge` "N of M done" in its Section `action` once N is at least 1.
- Running exception: running has no Status language word. It shows "Running" or "Live" in `--accent-fill` with a dot; a spec task marked ` (in progress)` shows "In progress" the same way, in place of its Start button.
- One Badge per Row, trailing, never beside a second state badge. Counts such as "N to confirm" and filter labels are plain muted text.

### EmptyState (EuiEmptyPrompt)
`<EmptyState icon title hint action size>`; `.ui-empty`. Centred and quiet (Claude and Muse empty states): a bare
`--icon-xl` icon (`--icon-lg` at sm) in `--fg-faint`, the title 14 px (`--fs-lg`) in `--fg-muted`, an optional hint 13 px (`--fs-md`, subheadline on touch) in `--fg-faint`
(Claude empty panel). md sits near the top, not in the vertical centre: top padding `clamp(48px, 16vh, 160px)` on the web, 96 dp on Android;
then at most one action (a setup state names what is missing and its action is "Set up with <provider>", which asks the chat on screen). md for a whole view, sm inside a panel or report. The icon stays grey;
the accent is for the action.
Copy (Status language): the title is a sentence-case noun phrase with no trailing period ("No past meetings yet"), the hint is one short line with no period, and the one action is a Button sm directly under `.ui-empty`.
Status: built; used in `app/App.tsx`, `app/Unreachable.tsx`, `codex/Codex.tsx`, `codex/GoalsPage.tsx`, `codex/Overview.tsx`, `codex/PlanPreview.tsx`, `codex/Search.tsx`, `codex/TagPage.tsx`, `codex/jobs/JobPage.tsx`, `codex/jobs/Jobs.tsx`, `codex/meetings/Decisions.tsx`, `codex/meetings/Load.tsx`, `codex/meetings/MeetingList.tsx`, `codex/meetings/Person.tsx`, `codex/meetings/Review.tsx`, `codex/meetings/SeriesPage.tsx`, `codex/meetings/Week.tsx`, `codex/summary/Summary.tsx`, `codex/wiki/Feed.tsx`, `codex/wiki/ReviewList.tsx`, `codex/wiki/WikiIndex.tsx`, `codex/wiki/WikiPage.tsx`, `ops/Deploy.tsx`, `ops/Findings.tsx`, `ops/GitHub.tsx`, `ops/McpDetail.tsx`, `ops/McpStatus.tsx`, `sessions/AgentsPane.tsx`, `sessions/Sessions.tsx`, `workspace/BrowserPane.tsx`, `workspace/Explorer.tsx`.

### Skeleton and Loading
`<Loading text="Loading…">` (`ui/Skeleton.tsx`); `.ui-loading`. A centred spinner above one line in body `--fg-muted`, `role="status"`; the web twin of Android `Loading`; the spinner is neutral on both (`--fg-muted` / `fgMuted`, no accent; Claude keeps orange for the reply dot only, 27 Nov 2026). Lists keep `Skeleton`: 28 px (`--size-xl`) rows, radius `--radius` 8 px like the rows they stand in for, a `--hover` layer so they show on page and card fills, shimmer over `--pulse` 1.4 s (Claude shows no skeletons). Inline loading text in a row meta ends in an ellipsis.

### Grouped list
Overview cards (`.as-group`), the Meetings list and Meetings day groups are
inset grouped lists: page `--bg` (#191919 / #FFFFFF), card `--group-card`
(#202020 / #F7F7F7), `--radius-lg` radius, no border, rows 44px minimum with a hairline
inset to the text start. The Codex task lists, Goals, Search, Jobs and Summary (`.ui-group`), the editor Links, the wiki page claims and search hits (`.ui-group`) and the Meetings list (`.as-group` under `.mt-page`) use it. Section labels above cards are Footnote size, `--fg-muted`, sentence case. On desktop (above 900px) every sidebar row (chat rows, repo rows, file tree, Bin) is an inset pill (`--sp-4` margin, `--radius` 8px), and chat rows have no hairlines, like Claude's Recents; the phone chat list keeps its hairlines. Android keeps the grouped card, its `groupCard` fill already matches Claude's list card. A grouped card whose rows sit in wrappers (the Reply queue: `.ov-ask`) draws the inset hairline on the wrapper at the row's text start (52px with a lead, else `--list-pad`), never on the row and never full width.

### Section header
A header that heads a list of rows shows its full row count as the quiet Badge (`count={sectionCount(n)}`), including rows behind "Show all N" or a cap, and omits it at 0. A header over a single card, form or free text shows none. Series counts only its repeated rows, the rest are context.

Label type, `--fg-muted`, padding `--sp-4 --list-pad`, optional count Badge quiet and a
trailing IconButton sm (a text Button sm plain is allowed too). 44px hit area at max-width 480px. Collapsible headers rotate a chevron; no fill, state layer on hover.
`<Section label count action open onToggle>` (web/src/ui/Section.tsx, components/sections.css); with
`onToggle` the header is a button with `aria-expanded`. At max-width 480px a header that heads a group in Tasks, Meetings or the Today block is sticky at the top of its scroll container, opaque `--bg`, `--z-raised`. Status: built; the Meetings day headers, the Codex page and tag page headers, the reply draft header, the Deploy log, the MCP detail pane, every Fold, the report card and next-meeting card heads and the Week goals card and the Settings page use it.

### Stack
`<Stack gap align as>` (`ui/Layout.tsx`, `components/layout.css`): a column with a gap from the `--sp-*` steps, named
by step (`gap="6"` is `--sp-6`), never a pixel number; children stretch. Space separates groups: `gap="12"` between
sections, `gap="6"` inside one. Features use it instead of `display: flex; flex-direction: column` rules. Android:
`Stack` in `ui/Layout.kt` with the `Gap` enum (`Gap.S6` reads `Tokens.sp6`). Status: built; the guide examples and page
templates use it. Runtime values (a drag position, a fill percentage, a measured offset) reach CSS only through
`style={cssVars({ '--x': value })}` (`ui/Layout.tsx`): custom properties the feature CSS reads with `var()`, never a
literal style object, colour or spacing.

### Inline
`<Inline gap wrap justify align>` (`ui/Layout.tsx`): a centred row with an `--sp-*` gap (`gap="4"` between buttons and
chips), `wrap` for chip runs, `justify="between"` for a title and its one action. Android: `Inline` in `ui/Layout.kt`
(a `FlowRow` when `wrap`). Status: built; the page templates use it.

### Text
`<Text role tone as truncate>` (`ui/Text.tsx`, `components/type.css`): running text in one type role (body, meta,
caption, label, reading; meta and caption are `--fg-muted`) and tone (default, muted, danger, ok). Two sizes per
screen: body for titles and text, meta for values. Danger and ok always pair with a word, never colour alone. Android:
`Text(text, role = TextRole.Meta, tone = TextTone.Muted)` in `ui/Layout.kt`, reading `Type`. Status: built.

### Heading
`<Heading level role truncate>` (`ui/Text.tsx`): `level` sets h1 to h4, `role` the look; by default level 1 is
large-title, 2 title, 3 headline and 4 the section label. One title per page, then Section labels; weight and space
carry hierarchy. Android: `Heading(text, role = HeadingRole.Title)` with a heading semantics node. Status: built; the
page templates use it.

### Link
`<Link href external quiet>` (`ui/Text.tsx`): an inline `<a>` in `--link`, no underline at rest, underline on hover,
the focus ring. `external` opens a new tab with `rel="noopener noreferrer"`; `quiet` inherits the text colour with a
`--border-strong` underline for links in meta lines. A Link goes somewhere; an action is a Button. Android: `Link(text,
onClick)` in `av.link` with a 48dp touch target. Status: built.

### TextField
`<TextField label hint error invalid size multiline rows>` (`ui/Forms.tsx`, `components/forms.css`): a labelled input,
or a textarea with `multiline`, in the Field look. Sizes sm, md, lg read `--control-sm/md/lg` (28, 36, 44px); on
coarse pointers every size is at least `--touch` with `--type-input-size` text so iOS does not zoom. `FieldFrame` is
the shared anatomy: label (label type, `--fg-muted`) above, `--sp-2` gaps, one hint line in caption type under it, and
an `error` in `--err` that replaces the hint, sets `aria-invalid` and an `--err` border, and is read through
`aria-describedby` (`useFieldIds`). Read-only drops the fill for a `--border` hairline. The placeholder is the hint
for short fields; a hint line only when the label is not enough, and an error always says what to do. Android:
`bare` renders the control alone (no frame or label, className on the control) for composers and inline editors whose container draws the field. `TextField(value, onValueChange, label, hint, error, size = FieldSize.Md)` in `ui/Fields.kt` (border `err` when invalid). Status: built; features
move to it in the migration tasks.
`look="dl"` (also with `bare multiline`, the TextArea) is the design language field: 26px, `--r-control`, 1px `--border`, `--field` fill, 13px `--font-ui`, a 1px accent ring on focus.

### Select
`<Select label hint error size options>` (`ui/Forms.tsx`): a native `<select>` (the phone shows its own picker) with
the field fill, `appearance: none` and a `chevron-down` codicon in `--fg-muted`. For one pick from 6 or more values;
2 to 5 short ones are Chips, 2 to 7 with hints a RadioGroup. `bare` renders the native select alone, styled by className (a chip-style picker or an inline filter). Android: `Select(value, options, onSelect, label)` opens
a `Menu` under a field-look trigger. Status: built.

### Checkbox
`<Checkbox label hint error size>` (`ui/Forms.tsx`): a native checkbox in `--accent-fill` (`accent-color`), the label
in body type after it, sm and md. For a yes/no saved with a form or several picks from a list; a setting that applies
at once is a Switch. Android: `Checkbox(checked, onCheckedChange, label)` drawn with tokens, the whole row toggleable
with a 48dp target. Status: built.

### Switch
`<Switch label hint size checked>` (`ui/Forms.tsx`): a checkbox with `role="switch"` and `aria-checked`, label first
and the pill track at the end (`--touch-sm` by `--size-sm`, thumb `--fg-strong`, `--accent` track with an
`--on-accent` thumb when on; the jobs switch look), moving in `--dur` and still under reduced motion. Only for on/off
that applies at once, never for a choice between two values. Android: `Switch(checked, onCheckedChange, label)`, a
`Role.Switch` toggleable row. Status: built.

### RadioGroup
`<RadioGroup label name value options onChange size inline>` and `<Radio>` (`ui/Forms.tsx`): native radios sharing a
`name` inside a `role="radiogroup"` labelled by its label, so arrow keys move and pick without a roving hook. Each
option can carry a hint line. One pick from 2 to 7 options shown at once; `inline` wraps them in a row. Android:
`RadioGroup(value, options, onSelect, label)` with a `selectableGroup` and `Role.RadioButton` rows. Status: built.

### Dialog
`<Dialog title detail icon tone size alert modal bare actions onClose>` (`ui/Dialog.tsx`): a modal on native
`<dialog>.showModal()`, so the top layer makes the page inert and traps focus. Raised surface, `--radius-sheet`,
`--elev-3`, the scrim behind; sizes sm, md and lg take `--field-w`, `--column-w` and `--page-w`. Title (labels it),
one detail line (describes it), optional content, then actions at the end with the primary last. Esc and a press on
the scrim close it after the `--dur-dialog` exit (none under reduced motion), then `onClose` runs and focus returns to
the opener (`useReturnFocus`). `actions` and `children` may be `(close) => ReactNode`. `alert` sets
`role="alertdialog"`; `modal={false}` shows it in the page for docs. `bare` drops the title, detail and actions: the
children fill one scrolling box that takes `className` (what the old bottom sheets became). For a question before a change that cannot be
undone use Confirm. Android: `Dialog(title, onDismiss, detail, actions, content)` over AlertDialog with the same
raised card. Status: built.

### Popover
`<Popover trigger label placement width>` (`ui/Popover.tsx`): a non-modal box beside its trigger on the `popover`
attribute (top layer, light dismiss with Esc and a press outside), placed with CSS anchor positioning
(`position-area`, flipping when there is no room) and `useAnchor` where the browser lacks it; focus goes back to
the trigger on close. `trigger` renders the button with `aria-expanded`, `aria-controls` and `aria-haspopup`.
Raised, `--radius-lg`, `--elev-3`. For a few settings that apply at once; commands go in a Menu, forms with Save in a
Dialog. Android: `Popover(expanded, onDismiss, content)` over the Menu card. Status: built.

### Tooltip
`<Tooltip text placement describe whenTruncated>` (`ui/Tooltip.tsx`): one 12px line on `--surf-overlay` with a 1px
border and `--shadow-sm` after 500 ms of mouse hover, at once on keyboard focus (`:focus-visible`), never on touch;
once one has hidden, another within 300 ms shows at once without the fade. It sits in the top layer and is placed in
script from the trigger's box (`placeTip`: centred on the preferred side, flipped when that side has no room, kept 2px
inside the viewport), so no CSS anchor support or wrapper is needed. `whenTruncated` shows it only while the child's
text is cut off (ListRow labels). Esc hides it. The text is wired to the child through
`aria-describedby` (`describe={false}` when the child's label already says it). An empty `text` renders the child alone. IconButton shows its `label` through
it, so feature code needs no `title=`. Never the only copy of needed information. Android: `Tooltip(text, content)`
over the Material plain tooltip on long press. Status: built.

### Toast
`toast(text, { undo, action, tone, ms })` and `<Toaster>` (`ui/Toast.tsx`): one short message at the bottom
(`--toast-offset`, above the tab bar on phones) after a change, with Undo when it can be taken back; a new one
replaces the last and restarts the 5 s timer. The inverse surface with a plain action, an optional ok or err icon.
The one `<Toaster>` in App keeps a polite `role="status"` region mounted so each message is announced. Android: `Toast` over `SnackHost`. Status: built.

### Tabs
`<Tabs items value onChange label variant size id trailing>` and `<TabPanel tabs id>` (`ui/Data.tsx`,
`components/data.css`): `role="tablist"` with one `role="tab"` per item carrying `aria-selected` and
`aria-controls`; arrow keys, Home and End move and pick (`useRovingFocus`), and only the picked tab is in the tab
order. `line` (default) is quiet `--fg-muted` labels over a hairline, the picked one `--fg` with a 2 px
`--accent-fill` underline; `bar` is the editor strip (`--size-bar`, 44 on phones, cells split by hairlines, the
picked one on `--raised`, close buttons). An item's `title` shows through Tooltip (and names an icon-only tab). Two
to five short nouns for views of one place, never navigation between pages. Android: `Tabs(items, selected,
onSelect)` over a scrollable row with the same underline. Status: built; the editor tab bar
(`app/shell/EditorTabs.tsx`) uses `bar`.

### Table
`<Table columns rows rowKey label size onRow empty>` (`ui/Data.tsx`): dividers only (`--border` under each row,
none after the last), the header semibold with no fill and sticky on `--bg`, as the Markdown table rules say; cells
`--sp-4 --sp-6` (sm `--sp-2 --sp-4`), tabular figures, numbers `align: 'end'` and `width: 'fit'`. Wide tables scroll
sideways in their wrapper. For numbers compared across rows; a list of things with one title each stays Rows.
Android: `Table(columns, rows)` with weighted columns and hairlines. Status: built.

### Avatar
`<Avatar name src size>` (`ui/Data.tsx`): round, `--avatar-sm/md/lg` (20, 28, 40); the picture, else up to two
initials in headline weight on a 22% tint of the name hue (`shared/nameHue`, `NameHue.kt` gives Android the same
hue). `role="img"` named by `name`. Android: `Avatar(name, size)`. Status: built.

### Progress
`<Progress value max label size tone>` (`ui/Data.tsx`): a pill bar 2 px (sm) or 4 px (md) on `--hover`, filled
`--accent-fill` (or `--ok`, `--fg-muted`); `role="progressbar"` with `aria-valuenow` when `value` is given, else an
indeterminate segment sliding over `--pulse`. Show the count beside it ("3 of 4"). Android: `Progress(value)`. Status: built.

### Spinner
`<Spinner size label>`: the neutral `loading` codicon in `--fg-muted` (sm 14, md 16 px), decorative unless
`label` makes it a `role="status"`; Loading puts one above its line. Both stand still under reduced motion
(base.css). Android: `Spinner(size)`. Status: built.

### ListRow (design language)
`<ListRow size indent expanded icon label description trailing actions selected tip onClick>` (`ui/ListRow.tsx`,
`.lr` in `styles/components/language.css`): one line, square and full width, 22px (`tree`) or 28px (`nav`). Indent in
8px steps, a twistie when `expanded` is set, a bare 16px icon 8px before the label, the label, then the description
dimmed on the same line; the description truncates before the label, and a cut-off label shows its full text (or `tip`)
as a Tooltip. The trailing slot is at least 44px (`--w-trail`): `trailing` (badge, status letter, +/- counts) at rest
and `actions` (DlIconButtons) on hover or keyboard focus in the same place over the row colour, so nothing reflows.
The whole row is one hover and click target; Enter and Space click it. Hover is instant (`--list-hover`); selected is
`--list-selected`, and `--list-focus-selected` while the list has focus; the focus ring is 1px at -1px.
`<RowList label>` holds the rows as a `role="tree"` with one tab stop (the selected row, else the first), arrows,
Home, End and type-ahead (`ui/a11y`). Source control is the first screen on it. Status: built.

### SectionHeader (design language)
`<SectionHeader label count meta actions open onToggle>` (`.sh`): 22px, uppercase 11px 600, a twistie when it folds
(instantly), `meta` always on the right (a branch, a base picker), a count badge, and `actions` on hover or focus.
Status: built.

### DlButton (design language)
`<DlButton variant small icon loading>` (`.bt`): primary (`--accent-fill`), secondary (`--list-selected`) or ghost;
26px with 12px text and 4px 8px padding, 22px `small`; hover fades in `--t-quick` on `--curve`, pressed one step
darker, disabled 0.4, focus ring 2px out, `loading` spins the icon and disables it. One primary per view.
`<SplitButton label icon onClick menu>` is a primary DlButton with a chevron that opens a `look="dl"` Menu of related
actions (Source control's Commit). Named Dl until the old Button is deleted, then renamed Button. Status: built.

### DlIconButton (design language)
`<DlIconButton icon label toolbar on spin>` (`.ib`): a 16px codicon in a 20px box (rows) or 22px (`toolbar`),
transparent until hover, which fades in an `--fg` layer at 10% over `--t-quick` (16% pressed); disabled 0.4; the
label is the accessible name and always the Tooltip. Named Dl until the old IconButton is deleted. Status: built.

### SegmentedControl (design language)
`<SegmentedControl label options value onChange>` (`.seg`): one pick from 2 to 6 short options on a 26px
`--list-hover` track; the picked option sits on the thumb (`--list-selected` dark, `--surf-overlay` light). Options
take an optional dimmed count. A radiogroup with one tab stop; Left, Right, Home and End move and pick. Codex's Show
switch and the search scope use it. Status: built.

### FilterBar (design language)
`<FilterBar type filters on onToggle>` (`.fb`, `ui/FilterBar.tsx`) is the one filter row wherever filters appear:
the type as a SegmentedControl, then toggle chips (22px, 1px border) that fill with `--list-focus-selected` and show
a check when on. `<TokenField tokens onRemove>` (`.tf`) is the 26px search field beside it: active filters show as
removable tokens before the typed text, never as `due:today is:open`; Backspace at the start removes the last one.
`splitFilters(query, keys)` and `joinFilters(on, text)` turn a query into tokens and text and back. Home's search
and the Tasks search use it. Status: built.

## Patterns

Rules for how content is laid out, on top of the components. A spec that touches Overview, a card or a
list must say which pattern it follows. Anything the hub generates for the UI follows these too.

### Report card (digest, brief, summary)
What the hub produced about a period: the day digest, the morning brief, the away digest, a meeting summary.
- The hub writes structured rows (a JSON `rows` field, or one object per line), never a pre-wrapped text block
  with URLs in it. The UI never renders `pre-wrap` text from the hub.
- The card header is a Section header: a short title ("Today in Slack"), then quiet count Badges per
  outcome ("1 sent", "9 skipped"), then the time in label type. Not a sentence with counts in it.
- The body is a Grouped list. One Row per thing: title is the person or the subject, meta is the chat and one
  short reason or status, trailing is a status Badge. The whole row opens the thing (the task page, the meeting)
  in the app; never a bare URL. An external link is one IconButton sm with the "open" icon, at most one per row.
- Groups that need no action from the user (skipped, done, dry run) are folded behind their count; groups that
  do (failed, waiting) are open. Something that already has its own card (an ask in the Reply queue) is a count
  that links to that card, not a second list.
- Folded shows the first 3 rows and a "Show all N" quiet Button. Open state is remembered per card id, never
  shared between two cards.
- A dismiss is an IconButton sm "close" in the header, scoped to that one card.

### Row density
See [Layout and grid](design/layout.md#row-density).

### Overview page
The day at a glance on a phone. Three blocks in a fixed order, nothing else on the page: what is next, what needs
me, what is left today. After the Skeleton while loading, a block with nothing in it is not rendered.
1. **Up next**: one card, first match wins. A Section header (Up next) over a Grouped list of one Row. (a) The next
   meeting today that has not ended: title, one meta line (time, room, N people), one More
   IconButton sm (Menu: Prep, Open calendar, Notes) and no Prep Button; the whole Row opens the meeting. (b) With no meeting left, the first
   open task due today by due time (overdue tasks do not count): title, due time as meta, a Done Button sm; the
   title opens the task. (c) With neither, one EmptyState md (icon pass) with one line, no hint: "Nothing today. Next: <when> <title>"
   naming the next meeting or dated task, or just "Nothing today", and one primary New task Button sm opens the add sheet.
2. **Needs you**: shown only when the count is above zero. One button Row (Row density) titled "Needs you" with a
   quiet count Badge and a chevron, no actions. The count is the Needs you list plus the Reply queue. It opens a
   sheet (`as-sheet-overlay`, `Back`, `useSheetDrag`, role dialog) with a Needs you Section header carrying the total,
   then Asks and Meetings Sections over Grouped lists and the Replies Report card (empty groups have no header); Esc, the scrim and the back gesture close it and focus returns to the row. It holds only what waits on my reply or decision: no overdue, at-risk or suggested task. No row carries a Badge; the Section count Badges stay. DM and Slack rows have no visible X: Dismiss is the last More item and a left swipe dismisses with the one 5 s Undo snack; ask rows swipe left the same (Not mine on the web, Dismiss on the phone). On the phone an ask row shows one Add button and More (Open, Dismiss), and Make task and Dismiss on a DM or Slack row are More items. From 901px wide the sheet is a centred dialog (`as-dialog` on `Sheet`: `min(600px, 100% - 2 * --sp-8)` wide, at most 80% high, `--radius-sheet` on all corners, no handle); below that it is the bottom sheet.
3. **Today**: Section header with no count over one Grouped list of Rows in time order: the rest of today's
   meetings (title, time, a Live badge while it runs, no actions) and open tasks due today or overdue, overdue
   first (title, due time or a Late Badge, a leading check IconButton sm and one More IconButton sm with Snooze to
   tomorrow and Open). Three or more overdue tasks fold into one "N overdue" Row that opens Tasks, with a quiet "Move N overdue to today" Button sm in the header; an at-risk task's meta reads "At risk · due <when> · <N> short" in place of its time. Seven rows, then a "Show all N" quiet Button sm that expands in place. From the first task done today the header's action slot holds a quiet "N of M done" Badge (Badge progress exception); it is absent at N = 0.

After Today and Plan my day, a **Goals this week** block (hidden when the week has no goals): Section with the goal count over a Grouped list of Rows, each with the goal title, meta "At risk · 2/5 done" or "No tasks yet" (At risk only when the goal's open task estimates exceed the free work minutes left this week; under All the profile follows At risk), and a chevron; a Row opens the Goals page. Running chats show as a Running block after Needs you. The phone has the same Goals block.

The page header is the title and the menu button only: with no count line. A running focus timer shows in its bar.

Job runs: a job page shows run history from one Row (Row density) inside a Grouped list, titled Runs, with the last run's time and Badge and a chevron; it opens a sheet (`as-sheet-overlay`, `Back`, `useSheetDrag`, role dialog) of the 10 latest runs, and focus returns to the row on close.

Page shell: Codex pages and the Deploy, MCP and GitHub lists are `.wk` > `.wk-scroll` > `.mt-page` and add no wrapper, padding or background of their own. Their Page hero, the MCP grid and the GitHub detail keep their own layout. Agents keeps its fixed sidebar and takes only Row density and Grouped list styling.

### Status language and writing
See [Voice and tone](design/voice.md).

## Charts

Rules for every chart on web and Android (Finance value, stock price, gain bars, allocation, VIX term, sparklines), from the dataviz skill and the chart tokens (29 Nov 2026). Web code is in `web/src/finance/charts.tsx`, Android in `finance/Charts.kt`.

Form:
- Change over time is a line, a comparison of amounts is a horizontal bar, shares of a whole are share bars. A single number is a stat, not a chart.
- One y-axis. Two measures of different scale are two charts or rebased to a common base (portfolio vs SPY and QQQ is indexed to 100 at the range start).

Colour:
- Series take `--chart-1..6` (Android `chart1..6`) in token order, by entity, never by rank: portfolio `--chart-1` (blue), SPY `--chart-2` (orange), QQQ `--chart-3` (aqua), then yellow, magenta, violet; holdings, currencies and sectors in share bars take the same order. A filter that drops a series does not repaint the rest. The palette never cycles: a 7th row gets `--fg-muted` (`chartColor`), so long lists should fold into "Other".
- Gain and loss are `--gain` and `--loss` (Android `gain`, `loss`), not the status `--ok`/`--err`: numbers, gain bars and sparklines. Both reach 4.5:1 as text (light `#1a7f37`/`#cf222e`, dark `#3fb950`/`#f47067`) and always carry a sign or a word as well (`+1 240 kr`, `-3.2%`, "Loss"), since red and green alone fail for colour-blind readers. Gains and losses sit on either side of one zero baseline.
- Baselines and gridlines are `--chart-grid`; the crosshair and the "Prev close" line are `--fg-muted`. Stale account data and the VIX stress note use `--warn`, always as text.
- Text is `--fg` or `--fg-muted`, never a series colour; a coloured line, dot or swatch beside it carries identity.
- Both themes come from tokens only; no hex in chart code. Each theme has its own hue steps.
- `validate_palette.js` (29 Nov 2026) passes every check for the six series in both themes: dark on `#202020` worst adjacent CVD 8.4 (yellow/aqua), normal vision 19.3, all at least 3:1; light on `#f7f7f7` CVD 9.1, normal vision 19.6. Light orange, aqua, yellow and magenta sit under 3:1 on the light surface, so every series is direct-labelled or listed with its value (the relief rule). The first three (portfolio, SPY, QQQ) also pass all-pairs, as one line chart shows them together.

Marks:
- Lines 2px, round joins; markers at least 8px with a 2px `--bg` ring. Bars 4px rounded at the data end, square at the baseline, 2px gap between bars and between share segments.
- Trade markers: an up triangle for a buy, a down triangle for a sell, in `--fg` with the `--bg` ring.
- Sparklines are 1.5px, no axis or labels, coloured `--gain` or `--loss` by the period's direction (`sparkline().up`), neutral `--fg-muted` when unknown.

Axes and labels (no chart junk):
- One quiet axis: min and max value labels in Caption `--fg-muted`, start and end dates under the plot. No gridlines beyond one `--chart-grid` baseline (zero for gain bars, the range start for rebased lines). No chart borders, fills under lines, shadows or 3D.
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
- 2px `--bg` gap between tiles, no borders, radius 4px on the outer corners only.
- Labels in `--heat-ink`, centred: symbol and signed day % when the tile is at least 56x36px, the symbol alone down to 32x20px, nothing below (the tile still opens on hover or tap). Never truncate a symbol; drop the label instead.
- On web, hover shows a readout (name, last price, signed day %); on Android the tile's content description carries the same. A click or tap opens the detail page.
- A Heatmap / Table toggle sits above, remembered per device; the table is the accessible view with the same numbers.

Interaction:
- Web: a crosshair with a readout (date, each series' value) on hover over a line; a per-bar readout on hover over a bar. The hit target is the full plot height, not the 2px line.
- Android: tap or drag on the plot shows the same readout; it clears on lift or a tap outside.
- Range chips (1M / 6M / 1Y / 2Y, or 1M / 1Y / All) sit in one row above the chart; the default is chosen per chart in the spec.
- An empty range shows a one-line empty state in place of the plot, not an empty axis.

## Phone (web)

- **Bottom bar**: at max-width 900px the tab bar is a pill floating `--sp-4` from the sides and `--sp-2` above the safe area (`--surface`, 1px `--border`, `--elev-2`), icon above label, with a neutral `--raised` pill filling the selected tab. The composer is one floating pill (`--raised`, 1px `--border`) just above it: a round + (Add menu), the field, always a mic (dictation, fills the field and never sends), and a round `--fg` button with a `--bg` glyph that is Send or Queue with text, Stop while running with an empty field, and Talk when empty and idle. Talk dictates, and when the dictation ends (second tap, release after a hold, or the recognizer ends) the field is sent with `voice: true`; Talk sends nothing when nothing is heard, and the Dictate mic and Talk both show why voice input stopped in a message that lasts 7 s; with no recognizer it is a disabled Send arrow. SendAt sits left of the round button when text is typed. Above one line the radius becomes `--radius-lg`. The bar hides on the Chat tab while composing (`data-composing` on `.workbench`) and slides back in `--dur`; reduced motion shows and hides it instantly.

- **Chat layout** (Claude app look): an assistant reply is full width with no bubble, in the `reading` role (app font), with a quiet row of icon-only buttons under the last reply of a finished turn (Copy the Markdown source, Rewind files). A user message is right-aligned, at most 85% wide, filled with `--fg` mixed 5% into `--bg`, no border, `--radius-lg`, in the `reading` size, with a `mic` glyph before the text when it was spoken (`voice: true`; not kept across a server restart). A tool step is one `--fg-muted` line: a codicon by tool kind, verb and object, and a chevron that opens its detail; failed and denied steps keep `--err` text. Tool result cards (file, doc, sketch, spec, agent, review, pending) are Report cards through `TranscriptBox`: `--radius-lg`, `--surface`, 1px `--border`, a header row (icon, headline title, a `--link` action such as Open or Stop) over a hairline, then the body; Pending and Review show icon and title in the header and keep their buttons in the body. Above 900px the messages and the composer share one centred column of at most 90ch, so their edges line up. At 900px or less the chat header is a hamburger (chats list), a centred one-line title, New chat and More; the status line stays one centred muted line below, with the agents button at its end.

## Phone (native Android)

Rules for the native app in `android/`. Screens follow the same [Page templates](design/templates.md) (list, detail, settings, sheet) and [Content patterns](design/patterns.md) as the web. TokenGen applies `NATIVE_OVERRIDES`, `NATIVE_COLORS`, `NATIVE_SIZES` and `NATIVE_TYPE` after reading the frozen `android/tokens.css`, so Material wins over the web touch tokens there and `Tokens.kt` stays generated.

### Foundations
- **Spacing** is on the 4dp grid: sp2 4, sp4 8, sp6 12, sp8 16, sp12 24, sp16 32. sp1, sp3, sp5 and sp7 exist only so old call sites compile; new code does not use them. The screen margin is 16dp (`listPad`) on both sides and groups sit 24dp apart.
- **Touch targets** are 48dp with 8dp between targets. Painted controls may be smaller (Chip 32, Button sm 32) and reach 48 through `minimumInteractiveComponentSize`.
- **Icons** are 24dp as standard (IconBtn, nav, FAB, row leading, search), 20 inline in text and 18 in chips and buttons. Menu items use 24.
- **Rows** are 56dp with a title only and 72dp with meta; three-line rows grow to about 88dp. Leading element and text are 16dp apart.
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

- **Chat header** (`ChatHeader`) is 64dp: a hamburger that opens the Sessions tab, a centred one-line headline title over the muted repo, New chat (the Sessions New chat sheet for this chat's repo) and the chat menu. The Sessions tab bar (`PillTabBar` below 840dp) is a floating `surface` pill with a 1px `border`, icon above label and a neutral `selected` pill on the active tab (#E0E0E0 light, #444545 dark measured); the rail from 840dp takes the same indicator. A selected ListRow is `selected` too, with `fgMutedSelected` meta. The composer is the same pill as the web phone: round Add, field, mic, SendAt when typed, and the round Send, Stop or Talk button (hold or tap; `HOLD_MS`).
- **Header** is 64dp with a 22sp one-line title and an optional muted subheadline subtitle, and at most one action on a page (more go in a More menu). On the web phone the same header is `PhoneHeader` (`.wk-head`: Back, a one-line title, a muted subtitle and one trailing control) for Deploy, MCP, Settings, Files, Source Control and Pull Requests; a Section label that repeats that title is not rendered there. The scope chip shows only on tab roots, never on a page with a back button. Codex roots have no chip: a Lists button (`menu`, opening the drawer) replaces Back, and the profile label is muted text after the title (`PageHeader` `trailing`). On the web all eight Codex roots render `CodexHead` (`.codex-head`): Lists, one title size and weight, the muted profile label, then at most one search field and two controls; `.wk-head` and `.tasks-head` stay on sub-pages.
- **Sheet** opens with a title row (56dp, 22sp, an optional count and one trailing icon action), and its rows sit in Groups.
- **Menu icons** are 24dp, and a menu opened from a kebab keeps 12dp from the screen edge.
- **Loading and EmptyState**: a loading page shows `Loading` (spinner and one line). A page-level EmptyState has an icon and `small = false`. A section's EmptyState is small and sits under its SectionHeader, never inside a Group.

- **Separation** is by tone (see Colour below): `bg` page, `surface` for bars and cards, `raised` for menus and dialogs. Hairlines only sit between rows of a group.
- **Reading width**: the Codex tab and the list pages of More (Settings, MCP, Pull Requests, Deploy, Travel; `cappedRoute` in `app/Tabs.kt`) sit in a centred column of at most `pageMax` (760dp, as web's `.assistant`) on wider windows. Codex caps its content inside `CodexScreen`, so the Add task button and the snackbar keep the full width. Chat, Sessions, agent and work screens and the tools (Files, Source Control, Terminal, Browser, Sketches) use the full width.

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

### Worked example: Wiki page
The Wiki page keeps 16dp side margins and 16dp above the title. In the hero, title, meta line and summary are 8dp apart. Claim rows clamp to 3 lines and a tap expands the row in place. The index shows one ListRow "N claims to review" with a Chevron that opens Review claims. Older becomes a collapsible SectionHeader "Not used by Claude" (chevron, 48dp, no Show/Hide button and no hint sentence).

## Migration

### Enforcement
Two tests hold the line. Each has an only-shrinks baseline (file and rule counts) that is now empty, so any new violation fails.
- Web, `web/src/ui/enforce.test.ts` (baseline `ui/enforce.baseline.json`, `{}`), outside `web/src/ui`: `raw-button` (`<button>`), `raw-input` (`<input>`, `<select>`, `<textarea>`), `inline-style` (a `style={{…}}` object literal; runtime values go through `cssVars`), `title-attr` (`title=` on an intrinsic element; use Tooltip), `aria-role` (a literal `dialog`, `tab`, `listbox` or `menu` role). In `styles/features/*.css`: `css-px` (px other than `1px`, outside `@media` conditions), `css-radius`, `css-shadow`, `css-colour` (hex, `rgb()`, `hsl()`, named colours), `css-duration` (literal times in `transition` and `animation`) and `css-z` (numeric `z-index`). `ENFORCE_SHRINK=1` lowers the baseline after a fix; a raised count or a new file fails.
- Web, `web/src/ui/index.test.ts`: a file outside `ui/` that imports `ui/<File>` for a name the index exports fails.
- Android, `nativeapp/ui/EnforceTest.kt` (baseline `android/app/src/test/resources/enforce-baseline.json`, `{}`), outside `ui/`: `material3-import`, `raw-dp` and `raw-sp` (numeric `.dp` / `.sp` other than `0` and `1`). Write sizes as `Tokens` values or multiples (`Tokens.sp2 * 21`).

### Library migration (5 Dec 2026)
Every web feature builds its UI from `ui/index.ts` and every Android feature from `ui/`: both baselines are `{}`, the shell snack is Toast, Confirm is a Dialog and icon-only buttons show their label as a Tooltip. Left open: `styles/features/*.css` is 2971 lines (`wc -l`), against a target of at most 1446 (half of 2892 before the work); the token swaps kept the rules, and only replacing layout and type rules with Stack, Inline and Text will shrink it. The main JS chunk grew 3.0 KB gzip (86787 to 89811 B, `vite build`, `gzip -9`), within the 15 KB budget.

### Earlier migrations

Done: Summary uses Panel (filter card), every empty list or report uses EmptyState (the old
`.as-empty` and `.empty-state` styles are gone), and the menus use Menu. Chips are done: as-chip, cp-chip, mcp-chip and ag-chip use Chip, which takes `tone` (`work`, `personal`, `accent`) and `quiet` (dashed, faint). `mt-add` stays a form, since it is an input row, and uses Chip tokens (height, radius, accent-soft on focus).

As of 26 Nov 2026 the greys follow the Claude desktop app (see Colour roles): neutral #191919 or #FFFFFF page, #232424 or #FCFCFC sidebar, neutral `--selected` for selected rows instead of blue `--accent-soft`, a 1px #257DE0 focus ring, instant hover, `--radius-sm` 6px, 14px row titles and 12px sentence-case section labels. Android `NATIVE_COLORS` uses the same neutrals. Blue accent, teal agents, the serif and fonts are unchanged. Measurements and open items are in `.claude/specs/claude-look-ref/colors.md` and `compare.md`.

### Migration status

Custom list-row and header classes still in web/src. Todo means no use has been migrated yet. Partial means the class is gone from some files but still used in the files named. Done means the class is gone from TSX and CSS. Keep means it stays, with the reason under Replace with. Files are relative to web/src.

| Class | Files | Replace with | Status |
| --- | --- | --- | --- |
| ag-head | - | Section header | Done |
| ag-list, ag-row | - | Row | Done |
| ag-steps-list | sessions/AgentsPane.tsx | keep: layout (step list inside one card) | Keep |
| as-ctx-list | - | Grouped list | Done |
| as-date-head, as-date-row, as-date-rows | codex/AddSheet.tsx | keep: layout (date picker form rows in a sheet) | Keep |
| as-dayline | - | Section header | Done |
| as-draft-head | - | Section header | Done |
| as-drop-line | codex/Codex.tsx | keep: layout (drag insertion marker) | Keep |
| as-flag-item | codex/AddSheet.tsx, codex/TaskEditor.tsx | keep: layout (toggle chip in a form) | Keep |
| as-head | - | Section header | Done |
| as-links-list | - | Grouped list | Done |
| as-list | - | Grouped list | Done |
| as-row | codex/Task.tsx | Row | Done |
| as-swipe-row | codex/Swipe.tsx | keep: layout (swipe gesture container) | Keep |
| as-tt-menu-row | codex/TaskEditor.tsx | keep: layout (row inside a Menu) | Keep |
| deploy-log-head | none | Section header | Done |
| ex-head | - | Section header | Done |
| ex-row, ex-section-row | - | Row | Done |
| gh-head | none | Section header | Done |
| gh-item | none | Row | Done |
| gh-line | none | Row | Done |
| gh-list | none | Grouped list | Done |
| mcp-detail-head, mcp-tools-head | none | Section header | Done |
| mcp-item | - | Row | Done |
| mt-fold-head | - | Section header | Done |
| mt-item | - | Row | Done |
| mt-list | - | Grouped list | Done |
| mt-load-head | - | Section header | Done |
| mt-load-row | - | Row | Done |
| mt-log-item | - | Row | Done |
| mt-person-head | - | Section header | Done |
| mt-row | CSS only | Row (delete the unused rule) | Done |
| mt-rows | none | Grouped list | Done |
| mt-series-list | - | Grouped list | Done |
| mt-up-head | - | Section header | Done |
| ov-ask-line | - | Row (AskRow) | Done |
| settings-* | - | Section and Row | Done |
| sm-line | codex/summary/Summary.tsx | Row | Done |
| wk-claim | codex/meetings/OpenQuestions.tsx, codex/meetings/Pins.tsx, codex/meetings/Raise.tsx | Row | Partial |
| wk-contest-head | none | Section header | Done |
| wk-feed-head | none | Section header | Done |
| wk-feed-list | none | Grouped list | Done |
| wk-head, wk-head-act | codex/TaskEditor.tsx, codex/jobs/JobPage.tsx, codex/jobs/AutopilotPage.tsx, codex/meetings/MeetingPage.tsx, codex/meetings/Person.tsx, codex/meetings/SeriesPage.tsx, codex/wiki/ReviewList.tsx, codex/wiki/WikiPage.tsx | keep: layout (page title bar with actions, not a list header) | Keep |
| wk-label-row | none | Row | Done |
| wk-older-head | none | Section header | Done |

No hits: cp-* and the other listed prefixes have no class with these suffixes beyond the rows above.

Audited 7 Nov 2026 with `grep -rhoE "(^|[^a-z0-9-])(mt|ov|as|gh|wk|ex|ag|obs|sm|cp|mcp|deploy)-[a-z0-9-]*(row|head|header|line|dayline|list|item)s?(-[a-z0-9]+)?" web/src | sort | uniq -c`, then `grep -rlE "(^|[^a-z0-9-])<class>([^a-z0-9-]|$)" web/src --include="*.tsx"` per class for Files.

Each migration commit updates its row in the same diff.

#### Removed rules

Removed 7 Nov 2026 from web/src/styles/features. A class was dead when its name appeared in no file under web/src outside features (`grep -rwF "<class>" web/src --exclude-dir=features`), had no dynamic prefix match, and was not added by CodeMirror or xterm.

- assistant.css: as-chip-x, as-delete, as-edit-actions, as-edit-ago, as-edit-due, as-edit-meta, as-people, as-quote
- meetings.css: mt-body, mt-cal, mt-repeat, mt-title
- overview.css: ov-report, ov-wait
- wiki.css: sm-range
