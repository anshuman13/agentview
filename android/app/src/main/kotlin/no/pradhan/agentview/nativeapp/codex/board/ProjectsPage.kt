package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.neverSynced
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.ProjectMark
import no.pradhan.agentview.nativeapp.ui.Stage
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextDialog
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.codex.Row as ItemRow

// The mark and the percent at the end of a row stand under each other in this width.
private val STATUS_W = 70.dp

private val ProgressState.stage get() = when (this) {
    ProgressState.Todo -> Stage.Waiting
    ProgressState.Going -> Stage.Half
    ProgressState.Done -> Stage.Done
}

@Composable
internal fun StatusCell(percent: Int?, modifier: Modifier = Modifier, mark: @Composable () -> Unit) = Row(
    modifier.width(STATUS_W),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    mark()
    if (percent != null) Text("$percent%", style = Type.subheadline, color = av.fgMuted)
}

@Composable
internal fun ProjectsHeader(items: List<ItemRow>, hub: Hub, sheets: BoardSheets, onMenu: () -> Unit) =
    PageHeader("Projects", onMenu = onMenu) {
        if (!hub.readOnly && hub.board.rows(items).list.isNotEmpty()) {
            IconBtn("add", "New project", { sheets.naming = true })
        }
    }

@Composable
private fun ProjectLine(project: Project, menu: ProjectMenu?, onOpen: () -> Unit) = ListRow(
    project.name,
    trailing = {
        val p = project.progress
        StatusCell(p.percent) { ProjectMark(p.state.stage, percent = p.percent) }
    },
    menu = menu?.let { m -> { close -> ProjectMenuItems(m, close) } },
    onClick = onOpen
)

// What a long press on a project offers. up and down are null at the ends of the list.
private class ProjectMenu(
    val up: (() -> Unit)?,
    val down: (() -> Unit)?,
    val rename: () -> Unit,
    val delete: () -> Unit
)

@Composable
private fun ProjectMenuItems(m: ProjectMenu, close: () -> Unit) {
    val then = { act: () -> Unit ->
        {
            close()
            act()
        }
    }
    m.up?.let { MenuItem("Move up", "arrow-up", then(it)) }
    m.down?.let { MenuItem("Move down", "arrow-down", then(it)) }
    MenuItem("Rename", "edit", then(m.rename))
    DeleteItem(close, m.delete)
}

// The list of projects.
@Composable
internal fun ProjectsPage(
    hub: Hub,
    st: CodexState,
    act: ProjectActions,
    sheets: BoardSheets,
    onOpen: (String) -> Unit,
    onRetry: () -> Unit
) {
    val list = hub.board.rows(st.items).list
    var renaming by remember { mutableStateOf<String?>(null) }
    when {
        !st.loaded -> LoadingRows("Loading projects")
        neverSynced(st) -> EmptyState("The projects could not be loaded", "They are safe.", small = false) {
            Button("Retry", onRetry)
        }
        list.isEmpty() -> EmptyState(
            "Put tasks that belong together in a project",
            small = false,
            action = if (hub.readOnly) {
                null
            } else {
                { Button("New project", { sheets.naming = true }, variant = ButtonVariant.Filled) }
            }
        )
        else -> LazyColumn(
            Modifier.fillMaxSize(),
            hub.board.projects,
            contentPadding = PaddingValues(bottom = Tokens.sp16)
        ) {
            itemsIndexed(list, key = { _, p -> p.name }) { i, project ->
                val move = { by: Int -> { act.shift(project.name, list, by) } }
                val menu = ProjectMenu(
                    move(-1).takeIf { i > 0 },
                    move(1).takeIf { i < list.lastIndex },
                    { renaming = project.name },
                    { act.remove(project.name) }
                )
                ProjectLine(project, menu.takeUnless { hub.readOnly }) { onOpen(project.name) }
            }
        }
    }
    if (sheets.naming) {
        TextDialog("New project", "", "Create", { name ->
            sheets.naming = false
            act.make(name)?.let(onOpen)
        }, { sheets.naming = false })
    }
    renaming?.let { name -> RenameDialog(name, act, { renaming = null }) }
}

@Composable
internal fun RenameDialog(name: String, act: ProjectActions, onClose: () -> Unit, onDone: (String) -> Unit = {}) =
    TextDialog("Rename project", name, "Rename", { typed ->
        onClose()
        act.rename(name, typed)?.let(onDone)
    }, onClose)
