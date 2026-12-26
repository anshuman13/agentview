package no.pradhan.agentview.nativeapp.codex.memory

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.input.ImeAction
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.Undoable
import no.pradhan.agentview.nativeapp.chat.transcript.isMemoryIndex
import no.pradhan.agentview.nativeapp.net.OFFLINE_DELAY_MS
import no.pradhan.agentview.nativeapp.sessions.segmentOf
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FailedState
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.MenuEntries
import no.pradhan.agentview.nativeapp.ui.MenuEntry
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.ToastCard
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.rememberSettled
import no.pradhan.agentview.nativeapp.ui.select

private const val NEEDS_MAC = "Needs the Mac"
private const val EDIT_LINES = 6

// Files are read from the Mac each time and never kept here. A short drop, as on the way back to the app, does not
// count.
@Composable
internal fun rememberOffline(hub: Hub): Boolean {
    val connected by hub.connected.collectAsStateWithLifecycle()
    return !connected && !rememberSettled(connected, OFFLINE_DELAY_MS)
}

// The shown page of a folder: a file with its title and its Back, or the list of files without them. menu and foot:
// what can be done with the file.
internal class MemoryShown(
    val title: String?,
    val onBack: (() -> Unit)?,
    val scroll: ScrollState,
    val menu: List<MenuEntry> = emptyList(),
    val foot: (@Composable ColumnScope.() -> Unit)? = null,
    val body: @Composable ColumnScope.() -> Unit
)

internal typealias MemoryFrame = @Composable (MemoryShown) -> Unit

// The Memory sheet of a chat: what its folder tells an agent. `initial` opens that file once the list has loaded.
@Composable
fun MemorySheet(hub: Hub, cwd: String, instructionFiles: List<String>, initial: String? = null, onDismiss: () -> Unit) {
    // Toasts draw under a sheet, so the Undo of the last change shows inside it, and as a toast once the sheet closes.
    var undo by remember(cwd) { mutableStateOf<Undoable?>(null) }
    val close = {
        undo?.let(hub.undoable::tryEmit)
        onDismiss()
    }
    val rules = ruleFile(cwd, instructionFiles)
    FolderMemory(hub, cwd, initial, rules, offer = { undo = it }) { shown ->
        val menu: (@Composable () -> Unit)? = if (shown.menu.isEmpty()) {
            null
        } else {
            { MoreButton { MenuEntries(shown.menu, it) } }
        }
        val body = withFoot(shown)
        Sheet(
            close,
            shown.title ?: "Memory",
            padded = false,
            full = shown.title != null,
            action = menu,
            onBack = shown.onBack,
            scroll = shown.scroll,
            content = undo?.let { underUndo(it, { undo = null }, body) } ?: body
        )
    }
}

private fun withFoot(shown: MemoryShown): @Composable ColumnScope.() -> Unit = {
    shown.body(this)
    shown.foot?.let { foot ->
        Column(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp6)) { foot() }
    }
}

private fun underUndo(
    change: Undoable,
    onDone: () -> Unit,
    body: @Composable ColumnScope.() -> Unit
): @Composable ColumnScope.() -> Unit = {
    ToastCard(change.text, "Undo", {
        onDone()
        change.undo?.invoke()
    }, Modifier.padding(horizontal = Tokens.listPad).padding(bottom = Tokens.sp4))
    body()
}

// What an agent reads in this folder: its rules, the global instructions and the memory files. `newRules` is the file
// a first rule creates, only from a chat of the folder.
@Composable
internal fun FolderMemory(
    hub: Hub,
    folder: String,
    initial: String? = null,
    newRules: String? = null,
    onChange: () -> Unit = {},
    offer: (Undoable) -> Unit = { hub.undoable.tryEmit(it) },
    frame: MemoryFrame
) {
    val (files, load) = rememberLoad(folder) { hub.memoryFiles(folder) }
    val state = remember(folder) {
        FolderState(hub, folder, offer) {
            load()
            onChange()
        }
    }
    val offline = rememberOffline(hub)
    val listScroll = rememberScrollState()
    var opened by remember(folder) { mutableStateOf(initial == null) }
    LaunchedEffect(files.data) {
        if (!opened && files.data != null) {
            opened = true
            state.open = files.data.firstOrNull { it.path == initial }
        }
    }
    LaunchedEffect(offline) { if (!offline && files.data == null && !files.busy) load() }
    val open = state.open
    if (open != null) {
        FileMemory(hub, folder, open, files.data ?: listOf(open), state, frame)
    } else {
        frame(MemoryShown(null, null, listScroll) { FileList(hub, folder, files, load, offline, newRules, state) })
    }
}

@Composable
private fun FileList(
    hub: Hub,
    folder: String,
    files: Loaded<List<MemoryFile>>,
    load: () -> Unit,
    offline: Boolean,
    newRules: String?,
    state: FolderState
) {
    val list = files.data
    when {
        offline -> EmptyState(NEEDS_MAC, small = false)
        list == null && files.error.isEmpty() -> EmptyState("Loading files…")
        list == null -> FailedState("Could not load the files", load, details = files.error, small = true)
        else -> {
            if (list.isEmpty()) {
                EmptyState(
                    "No rules or memory files",
                    "Add a rule to create one".takeIf { newRules != null }
                )
            }
            if (list.isNotEmpty()) FileRows(list, folder) { state.open = it }
            if (!hub.readOnly && canAddRule(list, newRules)) AddRule(newRules, state)
        }
    }
}

@Composable
private fun FileRows(list: List<MemoryFile>, folder: String, onOpen: (MemoryFile) -> Unit) {
    Column(Modifier.padding(horizontal = Tokens.listPad)) { Muted("Told to every chat in this folder.") }
    val (memory, rules) = list.partition { "/memory/" in it.path && !it.rules }
    (rules + memory).forEach { f ->
        ItemRow(memoryTitle(f, folder, list), { onOpen(f) }, RowLead.None, lined = true, trailing = {
            AvIcon("chevron-right", null, Tokens.iconMd, tint = av.fgMuted)
        })
    }
}

@Composable
private fun rememberMark(hub: Hub, f: MemoryFile, folder: String, now: Long): MemoryMark? {
    val facts by hub.codex.state.select { it.facts }
    return remember(f, facts, folder) { memoryMark(f, facts, segmentOf(folder), now) }
}

@Composable
private fun AddRule(newRules: String?, state: FolderState) {
    var text by rememberSaveable { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    // The keyboard goes with the saved rule, or it covers the Undo.
    val saved = {
        text = ""
        focus.clearFocus()
    }
    TextField(
        text,
        { text = it },
        Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        singleLine = true,
        placeholder = "Add a rule",
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { scope.launch { state.addRule(text, newRules, saved) } })
    )
}

// One file: its text with Edit, or the field with Save. Back gives up what is typed, after a question.
@Composable
private fun FileMemory(
    hub: Hub,
    folder: String,
    f: MemoryFile,
    all: List<MemoryFile>,
    state: FolderState,
    frame: MemoryFrame
) {
    var draft by rememberSaveable(f.path) { mutableStateOf<String?>(null) }
    var discard by remember(f.path) { mutableStateOf(false) }
    val now = remember(f) { System.currentTimeMillis() }
    val mark = rememberMark(hub, f, folder, now)
    val title = memoryTitle(f, folder, all)
    val text = draft
    val end = {
        draft = null
        state.failed = false
    }
    if (discard) {
        ConfirmDialog("Discard the edit?", "Your changes to $title are not saved.", "Discard", end) { discard = false }
    }
    val back = {
        when (text) {
            null -> state.open = null
            f.text -> end()
            else -> discard = true
        }
    }
    val writes = f.editable && !hub.readOnly
    val forgets = writes && text == null && !f.rules && !isMemoryIndex(f.path)
    val forget = MenuEntry("Forget", "trash", danger = true, enabled = !state.saving) { state.forget(f) }
    val foot: (@Composable ColumnScope.() -> Unit)? = if (writes) {
        { FileButton(f, text, state, end) { draft = it } }
    } else {
        null
    }
    frame(
        MemoryShown(title, back, rememberScrollState(), listOfNotNull(forget.takeIf { forgets }), foot) {
            Column(Modifier.padding(horizontal = Tokens.listPad)) {
                if (text != null) {
                    TextField(text, { draft = it }, minLines = EDIT_LINES)
                } else {
                    mark?.let { Muted(markLine(it, f.at, now)) }
                    Markdown(f.text.ifBlank { "This file is empty." })
                }
            }
        }
    )
}

@Composable
private fun FileButton(
    f: MemoryFile,
    text: String?,
    state: FolderState,
    onEnd: () -> Unit,
    onText: (String) -> Unit
) {
    if (text == null) return Button("Edit", { onText(f.text) }, variant = ButtonVariant.Raised, fill = true)
    Button(
        if (state.failed) "Retry" else "Save",
        { state.save(f, text, onEnd) },
        enabled = text.isNotBlank() && !state.saving,
        variant = ButtonVariant.Filled,
        fill = true
    )
}
