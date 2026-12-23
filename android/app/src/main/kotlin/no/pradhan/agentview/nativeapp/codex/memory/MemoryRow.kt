package no.pradhan.agentview.nativeapp.codex.memory

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.wiki.chatOf
import no.pradhan.agentview.nativeapp.codex.wiki.contestOf
import no.pradhan.agentview.nativeapp.codex.wiki.pastAge
import no.pradhan.agentview.nativeapp.codex.wiki.shortDate
import no.pradhan.agentview.nativeapp.codex.wiki.sourcesOf
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.MenuEntries
import no.pradhan.agentview.nativeapp.ui.MenuEntry
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.RowSwipe
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import no.pradhan.agentview.nativeapp.ui.stateLine

private const val MONTH_MS = 30 * DAY_MS

fun savedAtOnce(f: Row) = f.id.startsWith("said:")

fun isPinned(f: Row) = (f.long("pinned") ?: 0L) > 0

internal fun isRetired(f: Row) = f.str("state") == "retired"

// A memory saved at once shows its Undo on its page for a day; Retire stays in the menu.
fun showsUndo(f: Row, now: Long) = savedAtOnce(f) && now - (f.long("at") ?: 0L) < DAY_MS

// The chat or the page a memory came from; null when nothing says so.
internal fun sourceName(f: Row): String? =
    sourcesOf(f).firstOrNull()?.label?.ifEmpty { null } ?: chatOf(f)?.let { "Untitled" }

private fun whenText(f: Row, now: Long): String? {
    val at = f.long("at") ?: 0L
    return when {
        at <= 0 -> null
        pastAge(f, now) -> "Saved ${plural(((now - at) / MONTH_MS).toInt(), "month")} ago"
        savedAtOnce(f) -> "You said it ${shortDate(at, now)}"
        else -> shortDate(at, now)
    }
}

// A row's muted line: that it is pinned, when it was saved, and where it came from.
internal fun memoryLine(f: Row, now: Long): String =
    listOfNotNull("Pinned".takeIf { isPinned(f) }, whenText(f, now), sourceName(f)).joinToString(" · ")

// What a row and a memory's page can do beside deciding on one that waits.
internal class MemoryActs(
    val readOnly: Boolean,
    val ops: MemoryOps,
    val onChat: (String) -> Unit,
    val onEdit: (Row) -> Unit
)

@Composable
internal fun rememberOpenChat(hub: Hub): (String) -> Unit {
    val scope = rememberCoroutineScope()
    val open: (String) -> Unit = { id ->
        scope.launch { if (hub.openSaved(id)) hub.link.value = DeepLink(view = "agents") }
    }
    return open
}

@Composable
internal fun MemoryRow(f: Row, act: MemoryActs, now: Long, onOpen: () -> Unit) {
    val contest = contestOf(f)
    val line = memoryLine(f, now)
    val stale = !act.readOnly && pastAge(f, now)
    ItemRow(
        f.str("text").orEmpty(),
        onOpen,
        RowLead.None,
        line = if (contest == null) line else stateLine("Contested by ${contest.by}", av.needsYou, line),
        start = when {
            stale -> RowSwipe("Confirm", "check") { act.ops.confirm(f) }
            !act.readOnly && isRetired(f) -> RowSwipe("Restore", "history") { act.ops.restore(f) }
            else -> null
        },
        end = if (stale) RowSwipe("Retire", "archive") { act.ops.retire(f) } else null,
        menu = { MemoryMenu(f, act, now, it) }
    )
}

// Every action of a memory: the long press of its row and the More menu of its page. A change closes the page first,
// since its Undo shows under a sheet.
@Composable
internal fun ColumnScope.MemoryMenu(
    f: Row,
    act: MemoryActs,
    now: Long,
    dismiss: () -> Unit,
    onChange: () -> Unit = {}
) {
    val copyText = rememberCopyText()
    fun change(text: String, icon: String, danger: Boolean = false, run: () -> Unit) =
        MenuEntry(text, icon, danger) {
            onChange()
            run()
        }
    val ops = act.ops
    val chat = chatOf(f)?.let { id -> change("Open chat", "comment") { act.onChat(id) } }
    val copy = MenuEntry("Copy", "copy") { copyText(f.str("text").orEmpty(), "Memory") }
    val edits = when {
        act.readOnly -> emptyList()
        isRetired(f) -> listOf(change("Restore", "history") { ops.restore(f) })
        else -> listOfNotNull(
            change("Edit", "edit") { act.onEdit(f) },
            if (isPinned(f)) change("Unpin", "pinned") { ops.unpin(f) } else change("Pin", "pin") { ops.pin(f) },
            if (contestOf(f) == null) null else change("Resolve", "check") { ops.resolve(f) },
            if (showsUndo(f, now)) change("Undo", "discard") { ops.undoSaved(f) } else null,
            change("Retire", "archive", danger = true) { ops.retire(f) }
        )
    }
    MenuEntries(edits + listOfNotNull(copy, chat), dismiss)
}
