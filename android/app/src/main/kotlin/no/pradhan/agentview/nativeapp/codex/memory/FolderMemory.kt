package no.pradhan.agentview.nativeapp.codex.memory

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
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
import no.pradhan.agentview.nativeapp.sessions.since
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.ToastCard
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.rememberSettled
import no.pradhan.agentview.nativeapp.ui.select

internal const val NEEDS_MAC = "Needs the Mac"
private const val EDIT_LINES = 6

// Files are read from the Mac each time and never kept here. A short drop, as on the way back to the app, does not
// count.
@Composable
internal fun rememberOffline(hub: Hub): Boolean {
    val connected by hub.connected.collectAsStateWithLifecycle()
    return !connected && !rememberSettled(connected, OFFLINE_DELAY_MS)
}

// Draws the shown page of a folder: a file's title and its Back, or null for the list of files.
internal typealias MemoryFrame =
    @Composable (title: String?, onBack: (() -> Unit)?, scroll: ScrollState, body: @Composable ColumnScope.() -> Unit)
    -> Unit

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
    FolderMemory(hub, cwd, initial, rules, offer = { undo = it }) { title, onBack, scroll, body ->
        Sheet(
            close,
            title ?: "Memory",
            padded = false,
            full = title != null,
            onBack = onBack,
            scroll = scroll,
            content = undo?.let { underUndo(it, { undo = null }, body) } ?: body
        )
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
        FileMemory(hub, folder, open, state, frame)
    } else {
        frame(null, null, listScroll) { FileList(hub, folder, files, load, offline, newRules, state) }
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
        offline -> EmptyState(NEEDS_MAC, "The files are read from the Mac and are not kept on the phone")
        list == null && files.error.isEmpty() -> EmptyState("Loading files…")
        list == null -> EmptyState(
            "Could not load the files",
            files.error,
            action = { Button("Retry", load, size = ButtonSize.Sm) }
        )
        else -> {
            if (list.isEmpty()) {
                EmptyState(
                    "No rules or memory files",
                    "Add a rule to create one".takeIf { newRules != null }
                )
            }
            if (list.isNotEmpty()) FileRows(hub, list, folder) { state.open = it }
            if (!hub.readOnly && canAddRule(list, newRules)) AddRule(newRules, state)
        }
    }
}

@Composable
private fun FileRows(hub: Hub, list: List<MemoryFile>, folder: String, onOpen: (MemoryFile) -> Unit) {
    val now = remember(list) { System.currentTimeMillis() }
    Group {
        list.forEachIndexed { i, f ->
            if (i > 0) Hairline()
            val mark = rememberMark(hub, f, folder, now)
            ListRow(
                f.name,
                listOf(f.description, memoryWhere(f, folder), if (f.at > 0) since(f.at, now) else "")
                    .filter { it.isNotEmpty() }.joinToString(" · "),
                state = mark?.let { { MarkBadge(it) } },
                fitState = true,
                trailing = { AvIcon("chevron-right", tint = av.fgMuted) },
                onClick = { onOpen(f) }
            )
        }
    }
}

@Composable
private fun rememberMark(hub: Hub, f: MemoryFile, folder: String, now: Long): MemoryMark? {
    val facts by hub.codex.state.select { it.facts }
    return remember(f, facts, folder) { memoryMark(f, facts, segmentOf(folder), now) }
}

@Composable
private fun MarkBadge(m: MemoryMark) = Badge(m.mark, if (m.mark == "Conflicts") BadgeTone.Waiting else BadgeTone.Quiet)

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

// One file: its text, with Edit when it can be written and Forget when it is a memory.
@Composable
private fun FileMemory(hub: Hub, folder: String, f: MemoryFile, state: FolderState, frame: MemoryFrame) {
    var draft by rememberSaveable(f.path) { mutableStateOf<String?>(null) }
    var discard by remember(f.path) { mutableStateOf(false) }
    val now = remember(f) { System.currentTimeMillis() }
    val mark = rememberMark(hub, f, folder, now)
    val close = { state.open = null }
    if (discard) {
        ConfirmDialog("Discard the edit?", "Your changes to ${f.name} are not saved.", "Discard", close) {
            discard = false
        }
    }
    val edited = draft != null && draft != f.text
    frame(f.name, { if (edited) discard = true else close() }, rememberScrollState()) {
        Column(
            Modifier.padding(horizontal = Tokens.listPad),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
        ) {
            Text(memoryWhere(f, folder), style = Type.footnote, color = av.fgMuted)
            mark?.let { Text(markLine(it, f.at, now), style = Type.footnote, color = av.fgMuted) }
            val text = draft
            if (text != null) {
                FileDraft(text, state.saving, { draft = it }, { state.save(f, text) { draft = null } })
            } else {
                if (f.editable && !hub.readOnly) FileButtons(f, state) { draft = f.text }
                Markdown(f.text.ifBlank { "Empty" })
            }
        }
    }
}

@Composable
private fun ColumnScope.FileDraft(text: String, saving: Boolean, onText: (String?) -> Unit, onSave: () -> Unit) {
    TextField(text, onText, minLines = EDIT_LINES)
    Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        Button(
            "Save",
            onSave,
            enabled = text.isNotBlank() && !saving,
            variant = ButtonVariant.Filled,
            size = ButtonSize.Sm
        )
        Button("Cancel", { onText(null) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
    }
}

@Composable
private fun FileButtons(f: MemoryFile, state: FolderState, onEdit: () -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        Button("Edit", onEdit, size = ButtonSize.Sm, icon = "edit")
        if (!f.rules && !isMemoryIndex(f.path)) {
            Button("Forget", { state.forget(f) }, size = ButtonSize.Sm, icon = "trash", enabled = !state.saving)
        }
    }
}
