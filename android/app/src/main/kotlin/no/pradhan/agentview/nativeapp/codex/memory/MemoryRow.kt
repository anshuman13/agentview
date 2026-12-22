package no.pradhan.agentview.nativeapp.codex.memory

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.RowScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withLink
import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.wiki.ClaimTextSheet
import no.pradhan.agentview.nativeapp.codex.wiki.chatOf
import no.pradhan.agentview.nativeapp.codex.wiki.contestOf
import no.pradhan.agentview.nativeapp.codex.wiki.shortDate
import no.pradhan.agentview.nativeapp.codex.wiki.sourcesOf
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural

internal enum class MemoryKind { Waiting, Yours, Stale, Retired }

private const val MONTH_MS = 30 * DAY_MS
private const val CLAMP = 3

fun savedAtOnce(f: Row) = f.id.startsWith("said:")

fun isPinned(f: Row) = (f.long("pinned") ?: 0L) > 0

// A memory saved at once shows its Undo on the page for a day; Retire stays in the menu.
fun showsUndo(f: Row, now: Long) = savedAtOnce(f) && now - (f.long("at") ?: 0L) < DAY_MS

// The words before the chat's name in a row's second line.
internal fun whenText(f: Row, kind: MemoryKind, now: Long): String {
    val at = f.long("at") ?: 0L
    val day = if (at > 0) shortDate(at, now) else ""
    return when {
        kind == MemoryKind.Stale -> "Saved ${plural(((now - at) / MONTH_MS).toInt(), "month")} ago"
        kind == MemoryKind.Yours && savedAtOnce(f) -> "You said it $day"
        else -> day
    }
}

// What stands before the date: that it is pinned, contested or left out of new chats.
private fun rowMarks(f: Row, notGiven: Boolean): List<String> = listOfNotNull(
    "Pinned".takeIf { isPinned(f) },
    contestOf(f)?.let { "Contested by ${it.by}" },
    "Not given to chats".takeIf { notGiven }
)

// The date with the chat it came from as a link; a memory that would replace another shows that one first.
@Composable
private fun memoryMeta(f: Row, kind: MemoryKind, changes: Row?, info: MemoryRowInfo): AnnotatedString {
    val link = TextLinkStyles(SpanStyle(color = av.accentText))
    val chat = chatOf(f)
    val source = sourcesOf(f).firstOrNull()?.label?.ifEmpty { null } ?: chat?.let { "Untitled" }
    val parts = rowMarks(f, f.key in info.notGiven) + whenText(f, kind, info.now)
    return buildAnnotatedString {
        changes?.let { append("Changes: “${it.str("text") ?: ""}”\n") }
        append(parts.filter { it.isNotEmpty() }.joinToString(" · "))
        if (source == null) return@buildAnnotatedString
        append(" in ")
        if (chat == null) {
            append(source)
        } else {
            withLink(LinkAnnotation.Clickable(chat, link) { info.onChat(chat) }) { append(source) }
        }
    }
}

internal class MemoryRowInfo(
    val now: Long,
    val readOnly: Boolean,
    val flash: String?,
    val notGiven: Set<String>,
    val onChat: (String) -> Unit
)

@Composable
internal fun MemoryRow(f: Row, kind: MemoryKind, ops: MemoryOps, info: MemoryRowInfo, changes: Row? = null) {
    var full by remember(f.key) { mutableStateOf(false) }
    var editing by remember(f.key) { mutableStateOf(false) }
    val act = !info.readOnly
    ListRow(
        f.str("text") ?: "",
        memoryMeta(f, kind, changes, info),
        clamp = if (full) Int.MAX_VALUE else CLAMP,
        selected = f.id == info.flash,
        onClick = { full = !full },
        below = if (act && kind != MemoryKind.Retired) decisions(f, kind, ops, info.now) else null,
        trailing = when {
            kind != MemoryKind.Retired -> { { MoreButton { MemoryMenu(f, kind, ops, info, it) { editing = true } } } }
            act -> { { Small("Restore") { ops.restore(f) } } }
            else -> null
        }
    )
    if (editing) {
        ClaimTextSheet("Edit memory", f.str("text") ?: "", "Save", { editing = false }, claim = true) {
            ops.edit(f, it)
        }
    }
}

@Composable
private fun Small(text: String, variant: ButtonVariant = ButtonVariant.Outlined, onClick: () -> Unit) =
    Button(text, onClick, variant = variant, size = ButtonSize.Sm)

// The buttons under a row; null when it has none.
private fun decisions(
    f: Row,
    kind: MemoryKind,
    ops: MemoryOps,
    now: Long
): (@Composable RowScope.() -> Unit)? = when {
    kind == MemoryKind.Waiting -> {
        {
            Small("Approve", ButtonVariant.Filled) { ops.approve(f) }
            Small("Reject") { ops.reject(f) }
        }
    }
    kind == MemoryKind.Stale -> {
        {
            Small("Confirm", ButtonVariant.Filled) { ops.confirm(f) }
            Small("Retire") { ops.retire(f) }
        }
    }
    showsUndo(f, now) -> { { Small("Undo") { ops.undoSaved(f) } } }
    else -> null
}

@Composable
private fun ColumnScope.MemoryMenu(
    f: Row,
    kind: MemoryKind,
    ops: MemoryOps,
    info: MemoryRowInfo,
    dismiss: () -> Unit,
    onEdit: () -> Unit
) {
    val pick = { act: () -> Unit ->
        {
            dismiss()
            act()
        }
    }
    chatOf(f)?.let { id -> MenuItem("Open chat", "comment", pick { info.onChat(id) }) }
    if (info.readOnly) return
    MenuItem("Edit", "edit", pick(onEdit))
    if (kind == MemoryKind.Waiting) return
    if (isPinned(f)) MenuItem("Unpin", "pinned", pick { ops.unpin(f) }) else MenuItem("Pin", "pin", pick { ops.pin(f) })
    if (contestOf(f) != null) MenuItem("Resolve", "check", pick { ops.resolve(f) })
    MenuItem("Retire", "archive", pick { ops.retire(f) }, danger = true)
}
