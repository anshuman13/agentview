package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.StageMark
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av

// A choice that a tap makes and that closes its sheet.
@Composable
private fun <T> PickSheet(
    title: String,
    options: List<T>,
    current: T?,
    name: (T) -> String,
    pick: (T) -> Unit,
    onDismiss: () -> Unit,
    head: (@Composable () -> Unit)? = null,
    foot: (@Composable () -> Unit)? = null,
    lead: (@Composable (T) -> Unit)? = null
) {
    Sheet(onDismiss, title, padded = false, action = { IconBtn("close", "Close", onDismiss) }) {
        head?.invoke()
        options.forEach { o ->
            ChoiceRow(name(o), checked = o == current, leading = lead?.let { { it(o) } }, onClick = {
                onDismiss()
                pick(o)
            })
        }
        foot?.invoke()
    }
}

@Composable
internal fun StatusSheet(current: Column?, pick: (Column) -> Unit, onDismiss: () -> Unit) =
    PickSheet("Status", Column.entries, current, { it.label }, pick, onDismiss) { StageMark(it.stage) }

// One of the projects or none, which has its own name: all of them in the filter. onNew asks for the name of a new one.
@Composable
internal fun ProjectSheet(
    projects: List<String>,
    current: String?,
    pick: (String?) -> Unit,
    onDismiss: () -> Unit,
    none: String = "All projects",
    onNew: (() -> Unit)? = null
) {
    val new: (@Composable () -> Unit)? = onNew?.let { ask ->
        {
            ListRow("New project", leading = { AvIcon("add", null, Tokens.icon, tint = av.fgMuted) }, onClick = ask)
        }
    }
    // One that was just named has no other task yet.
    val all = listOf(null) + (projects + listOfNotNull(current)).distinct()
    PickSheet("Project", all, current, { it ?: none }, pick, onDismiss, head = new) { ProjectDot(it) }
}

@Composable
internal fun ProjectDot(project: String?) =
    Box(Modifier.size(Tokens.dot).background(project?.let { projectColor(it) } ?: av.fgMuted, CircleShape))

// The versions of a sketch, newest first. onNewest makes the one on show the newest again, where that can be done.
@Composable
internal fun VersionSheet(
    versions: List<Int>,
    current: Int,
    pick: (Int) -> Unit,
    onDismiss: () -> Unit,
    onNewest: (() -> Unit)? = null
) {
    val again: (@Composable () -> Unit)? = onNewest?.let { make ->
        {
            Hairline()
            ListRow("Make version $current the newest", onClick = {
                onDismiss()
                make()
            })
        }
    }
    PickSheet("Version", versions, current, { "Version $it" }, pick, onDismiss, foot = again)
}
