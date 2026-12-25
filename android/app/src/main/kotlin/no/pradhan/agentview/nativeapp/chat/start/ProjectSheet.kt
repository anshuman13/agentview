package no.pradhan.agentview.nativeapp.chat.start

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.heightIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.readFolders
import no.pradhan.agentview.nativeapp.chat.boldMatches
import no.pradhan.agentview.nativeapp.net.FolderList
import no.pradhan.agentview.nativeapp.sessions.folderName
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FailedState
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.select

private const val HOME_FOLDER = ""

// The projects used last, a search for the rest, and any other folder of the Mac. For a new chat, and for a folder that
// is added to a chat: that leaves out the ones it has (`without`) and shows them on `top`.
@Composable
internal fun ProjectSheet(
    hub: Hub,
    title: String,
    picked: String?,
    onPick: (String) -> Unit,
    onDismiss: () -> Unit,
    onBack: (() -> Unit)? = null,
    without: Set<String> = emptySet(),
    top: @Composable () -> Unit = {}
) {
    // The folder that is looked in, null at the projects.
    var at by rememberSaveable { mutableStateOf<String?>(null) }
    val looking = at
    val (load, retry) = rememberLoad(looking) { looking?.let { hub.readFolders(it) } }
    val here = load.data
    val pick = { cwd: String ->
        onPick(cwd)
        onDismiss()
    }
    Sheet(
        onDismiss,
        if (looking == null) title else if (looking == HOME_FOLDER) "Home folder" else folderName(looking),
        padded = false,
        action = here?.let { { Button("Use this", { pick(it.path) }, size = ButtonSize.Sm) } },
        onBack = if (looking == null) onBack else ({ at = here?.parent })
    ) {
        if (looking == null) {
            top()
            Projects(hub, picked, without, pick) { at = HOME_FOLDER }
        } else {
            Folders(load, retry) { at = it }
        }
    }
}

@Composable
private fun Projects(hub: Hub, picked: String?, without: Set<String>, onPick: (String) -> Unit, onOther: () -> Unit) {
    val live by hub.store.state.select { it.live }
    val ws by hub.workspace.collectAsStateWithLifecycle()
    val all = remember(live, ws, without) { projectsByUse(live, ws).filter { it.cwd !in without } }
    val twice = remember(all) { all.groupBy { it.name }.filterValues { it.size > 1 }.keys }
    var query by rememberSaveable { mutableStateOf("") }
    var tallest by remember { mutableIntStateOf(0) }
    val found = remember(all, query) { foundProjects(all, query) }
    SearchField(query, { query = it }, "Search projects")
    // As high as it has been, so the sheet stays put while you type.
    Column(
        Modifier.heightIn(min = with(LocalDensity.current) { tallest.toDp() })
            .onSizeChanged { tallest = maxOf(tallest, it.height) }
    ) {
        found.forEach { r ->
            ChoiceRow(boldMatches(r.name, query), r.root.takeIf { r.name in twice }, r.cwd == picked, onClick = {
                onPick(r.cwd)
            })
        }
        if (found.isEmpty() && query.isNotBlank()) EmptyState("No project matches")
        ListRow("Another folder", leading = { FolderIcon() }, onClick = onOther)
    }
}

@Composable
private fun Folders(load: Loaded<FolderList?>, onRetry: () -> Unit, onOpen: (String) -> Unit) {
    val here = load.data
    when {
        here == null && load.error.isNotEmpty() -> FailedState("The folder did not open", onRetry, details = load.error)
        here?.folders?.isEmpty() == true -> EmptyState("No folders in it")
        else -> here?.folders?.forEach { name ->
            ListRow(name, leading = { FolderIcon() }, onClick = { onOpen("${here.path.trimEnd('/')}/$name") })
        }
    }
}

@Composable
private fun FolderIcon() = AvIcon("folder", null, Tokens.icon, tint = av.fgMuted)
