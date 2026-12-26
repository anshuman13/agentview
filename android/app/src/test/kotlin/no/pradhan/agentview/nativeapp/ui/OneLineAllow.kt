@file:Suppress("MaxLineLength", "LargeClass")

package no.pradhan.agentview.nativeapp.ui

// Every place the Android app cuts text, with how its full text is read. OneLineTest fails on a cut not listed here
// and on a listed cut that is gone. A key is the file under nativeapp/ and its trimmed line, its value the route.
// Only the one-line kinds stay (tabs, chips, badges, buttons, chart labels, input fields) and clamps with an expand.
private const val FIELD = "input field: the editable text scrolls inside the field"

private const val SAY = "Home sentence: a tap opens the chat or meeting it came from, which shows it all"

internal val ONE_LINE_ALLOW = listOf<Pair<String, String>>(
    "chat/composer/Composer.kt: maxLines = 1," to "inline completion in the input: accepting it puts the full text in the field",
    "chat/composer/Composer.kt: overflow = TextOverflow.Ellipsis" to "inline completion in the input: accepting it puts the full text in the field",
    "chat/composer/Composer.kt: maxLines = if (typing) TYPING_LINES else DRAFT_LINES," to FIELD,
    "codex/overview/AskBar.kt: maxLines = MAX_LINES," to FIELD,
    "chat/composer/Pending.kt: maxLines = if (long && !open) LONG_VALUE_LINES else Int.MAX_VALUE" to "Show more under the text expands it in place",
    "chat/composer/PlanAsk.kt: maxLines = 1," to "Read the plan under it opens all of it",
    "chat/composer/PlanAsk.kt: overflow = TextOverflow.Ellipsis" to "Read the plan under it opens all of it",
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
    "workspace/ChangesUi.kt: maxLines = 6" to FIELD,
    "workspace/ChangesUi.kt: TextField(text, { text = it }, placeholder = \"Comment\", minLines = 2, maxLines = 6)" to FIELD,
    "workspace/PagesUi.kt: maxLines = 1" to "line number: digits only, the gutter grows to fit",
    "codex/thread/CardView.kt: maxLines = if (onClick == null) Int.MAX_VALUE else SAY_LINES," to SAY,
    "codex/thread/CardView.kt: overflow = TextOverflow.Ellipsis" to SAY,
)
