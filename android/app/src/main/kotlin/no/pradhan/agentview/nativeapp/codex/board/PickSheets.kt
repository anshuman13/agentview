package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.runtime.Composable
import io.github.anshuman13.tilework.ChoiceRow
import io.github.anshuman13.tilework.Hairline
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.ListRow
import io.github.anshuman13.tilework.Sheet
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.ui.ProjectMark
import no.pradhan.agentview.nativeapp.ui.Stage
import no.pradhan.agentview.nativeapp.ui.StageMark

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
            ListRow(
                "New project",
                leading = { TileworkIcon("add", null, Tokens.icon, tint = palette.fgMuted) },
                onClick = ask
            )
        }
    }
    // One that was just named has no other task yet.
    val all = listOf(null) + (projects + listOfNotNull(current)).distinct()
    PickSheet("Project", all, current, { it ?: none }, pick, onDismiss, head = new) { ProjectMark(Stage.Waiting) }
}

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
