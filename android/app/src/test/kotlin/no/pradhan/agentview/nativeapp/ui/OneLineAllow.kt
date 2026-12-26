@file:Suppress("MaxLineLength", "LargeClass")

package no.pradhan.agentview.nativeapp.ui

// Every place the Android app cuts text, with how its full text is read. OneLineTest fails on a cut not listed here
// and on a listed cut that is gone. A key is the file under nativeapp/ and its trimmed line, its value the route.
// Only the one-line kinds stay (tabs, chips, badges, buttons, chart labels, input fields) and clamps with an expand.
private const val ONE_LINE = "OneLine: a tap opens it to wrap; in a row a long-press shows a popup"
private const val HEAT = "heatmap tile: a long-press reads out the full title under the map"
private const val BADGE = "badge: fixed short status words"
private const val BUTTON = "button: fixed short labels"
private const val FIELD = "input field: the editable text scrolls inside the field"
private const val CLAMP = "ListRow clamp: a tap on the row shows the whole title (wiki claims, tasks, chats, meetings)"

private const val SAY = "Home sentence: a tap opens the chat or meeting it came from, which shows it all"
private const val ITEM = "ItemRow: a tap opens the item, whose page shows it all"

internal val ONE_LINE_ALLOW = listOf<Pair<String, String>>(
    "ui/Components.kt: maxLines = if (open) Int.MAX_VALUE else lines," to ONE_LINE,
    "ui/Components.kt: overflow = TextOverflow.Ellipsis," to ONE_LINE,
    "ui/Components.kt: maxLines = clamp," to CLAMP,
    "ui/Components.kt: overflow = TextOverflow.Ellipsis," to CLAMP,
    "ui/Rows.kt: Text(title, style = RowTitle, color = av.fg, maxLines = TITLE_LINES, overflow = TextOverflow.Ellipsis)" to ITEM,
    "ui/Rows.kt: maxLines = 1," to ITEM,
    "ui/Rows.kt: overflow = TextOverflow.Ellipsis" to ITEM,
    "ui/Rows.kt: maxLines = 1," to "a project's name: its chats and the project sheet have it in full",
    "ui/Rows.kt: overflow = TextOverflow.Ellipsis" to "a project's name: its chats and the project sheet have it in full",
    "ui/Rows.kt: maxLines = 1," to "a project's name: its chats and the project sheet have it in full",
    "ui/Rows.kt: overflow = TextOverflow.Ellipsis" to "a project's name: its chats and the project sheet have it in full",
    "sessions/Sessions.kt: maxLines = 1," to "counts of the rows under it, and Usage has the limit",
    "sessions/Sessions.kt: overflow = TextOverflow.Ellipsis" to "counts of the rows under it, and Usage has the limit",
    "ui/Layout.kt: overflow: TextOverflow = TextOverflow.Clip," to "default only: Text wraps unless a caller passes maxLines",
    "chat/composer/Composer.kt: maxLines = 1," to "inline completion in the input: accepting it puts the full text in the field",
    "chat/composer/Composer.kt: overflow = TextOverflow.Ellipsis" to "inline completion in the input: accepting it puts the full text in the field",
    "chat/composer/Composer.kt: maxLines = if (typing) TYPING_LINES else DRAFT_LINES," to FIELD,
    "codex/overview/AskBar.kt: maxLines = MAX_LINES," to FIELD,
    "chat/composer/Pending.kt: maxLines = if (long && !open) LONG_VALUE_LINES else Int.MAX_VALUE" to "Show more under the text expands it in place",
    "chat/buildpage/PageBars.kt: maxLines = BOX_LINES" to FIELD,
    "chat/design/DesignFoot.kt: maxLines = BOX_LINES" to FIELD,
    "codex/board/ChangeBox.kt: maxLines = LINES" to FIELD,
    "chat/transcript/UserRow.kt: maxLines = if (open) Int.MAX_VALUE else FOLD_LINES," to "Show more under the text expands it in place",
    "chat/transcript/UserRow.kt: overflow = TextOverflow.Ellipsis," to "Show more under the text expands it in place",
    "codex/board/BoardCard.kt: maxLines = ROW_TITLE_LINES," to "a tap on the row opens the task with its whole title",
    "codex/board/BoardCard.kt: overflow = TextOverflow.Ellipsis" to "a tap on the row opens the task with its whole title",
    "codex/wiki/WikiReview.kt: maxLines = if (full) Int.MAX_VALUE else 2," to "a tap on the claim shows all of it",
    "codex/wiki/WikiReview.kt: overflow = TextOverflow.Ellipsis" to "a tap on the claim shows all of it",
    "codex/wiki/WikiSections.kt: maxLines = if (summaryOpen) Int.MAX_VALUE else SUMMARY_LINES," to "a tap on the summary shows all of it",
    "codex/wiki/WikiSections.kt: overflow = TextOverflow.Ellipsis" to "a tap on the summary shows all of it",
    "ops/PullsUi.kt: maxLines = 8" to FIELD,
    "ui/Badges.kt: maxLines = 1," to BADGE,
    "ui/Badges.kt: maxLines = 1" to BADGE,
    "ui/Buttons.kt: Text(text, style = style, color = fg, maxLines = 1, overflow = TextOverflow.Ellipsis)" to BUTTON,
    "ui/Buttons.kt: maxLines = 1," to "icon glyph: one codicon character, not text",
    "ui/Buttons.kt: Text(text, style = Type.callout, color = fg, maxLines = 1, overflow = TextOverflow.Ellipsis)" to "chip: fixed short labels such as a filter or status",
    "ui/Charts.kt: Text(r.tile.symbol, style = Type.caption, color = av.heatInk, maxLines = 1)" to HEAT,
    "ui/Charts.kt: maxLines = 1" to HEAT,
    "ui/Charts.kt: maxLines = 1" to "legend tick: a fixed label such as -2%, never longer",
    "ui/Components.kt: fun RowLabel(text: String, color: Color = av.fgMuted) = Text(text, style = Type.label, color = color, maxLines = 1)" to "status word: fixed short words at a row end, such as Done or Failed",
    "ui/Data.kt: M3Text(t.label, style = style, color = if (on) c.fg else c.fgMuted, maxLines = 1)" to "tab: fixed short segment labels",
    "ui/Data.kt: maxLines = 1" to "tab: fixed short labels",
    "ui/Data.kt: maxLines = 1" to "timeline time: a fixed HH:MM stamp",
    "ui/Fields.kt: maxLines = maxLines," to FIELD,
    "ui/Fields.kt: singleLine = singleLine, minLines = minLines, maxLines = maxLines," to FIELD,
    "ui/Fields.kt: maxLines = if (singleLine) 1 else Int.MAX_VALUE," to FIELD,
    "ui/Fields.kt: overflow = TextOverflow.Ellipsis" to FIELD,
    "ui/Layout.kt: text, modifier, color = color, style = style, maxLines = maxLines, overflow = overflow, softWrap = softWrap," to "parameter: Text wraps unless a caller passes maxLines, and each caller is listed here",
    "ui/Layout.kt: overflow: TextOverflow = TextOverflow.Clip" to "parameter: Text wraps unless a caller passes maxLines, and each caller is listed here",
    "ui/Layout.kt: M3Text(text, modifier, color = color, fontWeight = fontWeight, maxLines = maxLines, overflow = overflow)" to "parameter: Text wraps unless a caller passes maxLines, and each caller is listed here",
    "ui/Layout.kt: overflow: TextOverflow = TextOverflow.Clip," to "parameter: Text wraps unless a caller passes maxLines, and each caller is listed here",
    "ui/Layout.kt: text, modifier, color = color, style = style, maxLines = maxLines, overflow = overflow, softWrap = softWrap," to "parameter: Text wraps unless a caller passes maxLines, and each caller is listed here",
    "workspace/ChangesUi.kt: maxLines = 6" to FIELD,
    "workspace/ChangesUi.kt: TextField(text, { text = it }, placeholder = \"Comment\", minLines = 2, maxLines = 6)" to FIELD,
    "workspace/PagesUi.kt: maxLines = 1" to "line number: digits only, the gutter grows to fit",
    "codex/thread/CardView.kt: maxLines = if (onClick == null) Int.MAX_VALUE else SAY_LINES," to SAY,
    "codex/thread/CardView.kt: overflow = TextOverflow.Ellipsis" to SAY,
)
