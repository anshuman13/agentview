package no.pradhan.agentview.nativeapp.app.hub

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.SavedSession
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.sessions.Workspace
import no.pradhan.agentview.nativeapp.sessions.groupChats
import no.pradhan.agentview.nativeapp.sessions.withMark
import no.pradhan.agentview.nativeapp.sessions.withRestored

fun Hub.refreshWorkspace(force: Boolean = false): Job? {
    val now = System.currentTimeMillis()
    if (!force && now - workspaceAt < WORKSPACE_MIN_AGE_MS) return null
    workspaceAt = now
    newMarks.clear()
    return viewModelScope.launch {
        val from = origin.value
        var read = false
        attempt {
            coroutineScope {
                val was = workspace.value
                val saved = async { attempt { groupChats(api.sessions()) }.also { read = it.isSuccess } }
                val repos = async { attempt { api.repos() }.getOrDefault(was.repos) }
                val trees = async { attempt { api.worktrees() }.getOrDefault(was.trees) }
                val pins = async { attempt { api.pins() }.getOrDefault(was.pins) }
                Workspace(repos.await(), trees.await(), saved.await().getOrDefault(was.saved), pins.await())
            }
        }.onSuccess {
            if (from == origin.value) {
                workspace.value = it.copy(saved = newMarks.values.fold(it.saved) { rows, m -> rows.withMark(m) })
                chatsFailed.value = !read && it.saved.isEmpty()
                if (connected.value && read) chatsRead.value = true
            }
        }.onFailure { workspaceAt = 0 }
        if (from == origin.value) viewModelScope.launch { syncResolved() }
    }
}

fun Hub.refreshMcpGroups() {
    viewModelScope.launch {
        attempt {
            protocolJson.decodeFromString(
                MapSerializer(String.serializer(), String.serializer()),
                read("/api/mcp/groups")
            )
        }.onSuccess { mcpGroups.value = it }
    }
}

fun Hub.loadEarlier() {
    val s = store.state.value
    val first = s.events.firstOrNull()?.id ?: return
    if (loadingEarlier.value) return
    val chat = s.shownId
    loadingEarlier.value = true
    viewModelScope.launch {
        attempt { api.earlier(chat, first) }
            .onSuccess { (older, earlier) -> store.prepend(chat, first, older, earlier) }
            .onFailure { notify("Could not load earlier messages: ${it.message}") }
        loadingEarlier.value = false
    }
}

// Goes to a prompt of the shown chat. Older pages are fetched until it is there and added in one go, so the transcript
// is built once.
fun Hub.jumpTo(chat: String, turn: String) {
    if (jumpTurn.value != null) return
    jumpTurn.value = turn
    viewModelScope.launch {
        attempt {
            loadingEarlier.first { !it }
            loadingEarlier.value = true
            try {
                loadUntil(chat, turn)
            } finally {
                loadingEarlier.value = false
            }
        }.onFailure { notify("Could not load earlier messages: ${it.message}") }
            .onSuccess { withTimeoutOrNull(JUMP_WAIT_MS) { jumpTurn.first { it == null } } }
        // Still set when the load failed or another chat was opened meanwhile.
        jumpTurn.value = null
    }
}

private suspend fun Hub.loadUntil(chat: String, turn: String) {
    val s = store.state.value
    val first = s.events.firstOrNull()?.id ?: error("no messages")
    if (s.events.any { it.id == turn }) return
    var older = emptyList<ChatEvent>()
    var left = s.earlier
    while (left > 0 && older.none { it.id == turn }) {
        val (page, earlier) = api.earlier(chat, older.firstOrNull()?.id ?: first, JUMP_PAGE)
        older = page + older
        left = earlier
    }
    check(older.any { it.id == turn }) { "that prompt is gone" }
    store.prepend(chat, first, older, left)
}

private const val JUMP_PAGE = 500
private const val JUMP_WAIT_MS = 3000L

fun Hub.rename(sessionId: String, title: String) = write("Could not rename the chat. The old title is kept.") {
    api.rename(sessionId, title)
    workspace.value = workspace.value.let { w ->
        w.copy(
            saved = w.saved.map {
                if (it.sessionId == sessionId) it.copy(title = title) else it
            }
        )
    }
}

fun Hub.archiveBuild(sessionId: String, done: () -> Unit) = write(
    "Could not delete the build. It is still in the list."
) {
    api.archiveBuild(sessionId)
    done()
    refreshWorkspace(force = true)
    loadBin()
    undoable.tryEmit(Undoable("Build moved to the bin") { restore(sessionId, null, false) })
}

fun Hub.archive(sessionId: String) = write("Could not archive the chat. It is still in the list.") {
    val row = workspace.value.saved.firstOrNull { it.sessionId == sessionId }
    val pinned = sessionId in workspace.value.pins
    api.archive(sessionId)
    workspace.value = workspace.value.let { w -> w.copy(saved = w.saved.filter { it.sessionId != sessionId }) }
    refreshWorkspace(force = true)
    loadBin()
    undoable.tryEmit(Undoable("Archived") { restore(sessionId, row, pinned) })
}

private fun Hub.restore(sessionId: String, row: SavedSession?, pinned: Boolean) = write(RESTORE_FAILED) {
    api.restore(sessionId)
    if (row != null) workspace.value = withRestored(workspace.value, row, pinned)
    if (pinned) attempt { api.pin(sessionId, true) }
    if (row == null) refreshWorkspace(force = true)
    loadBin()
}

private const val RESTORE_FAILED = "Could not restore the chat. It is still in the bin."

fun Hub.loadBin() {
    val from = origin.value
    viewModelScope.launch { attempt { api.bin() }.onSuccess { if (from == origin.value) bin.value = it } }
}

fun Hub.restoreFromBin(sessionId: String) {
    if (readOnly) return
    viewModelScope.launch {
        val ok = attempt { api.restore(sessionId) }.isSuccess
        notify(if (ok) "Chat restored" else RESTORE_FAILED)
        if (ok) {
            bin.value = bin.value.filterNot { it.sessionId == sessionId }
            refreshWorkspace(force = true)
            loadBin()
        }
    }
}

fun Hub.deleteFromBin(sessionId: String) {
    if (readOnly) return
    viewModelScope.launch {
        val ok = attempt { api.deleteChat(sessionId) }.isSuccess
        notify(if (ok) "Chat deleted" else "Could not delete the chat. It is still in the bin.")
        if (ok) bin.value = bin.value.filterNot { it.sessionId == sessionId }
    }
}

fun Hub.emptyBin() = write("Could not empty the bin") {
    api.emptyBin()
    bin.value = emptyList()
}

fun Hub.pin(sessionId: String, on: Boolean, undo: Boolean = false): Unit = write(
    "Could not ${if (on) "pin" else "unpin"} the chat. Try again."
) {
    api.pin(sessionId, on)
    workspace.value = workspace.value.let { w -> w.copy(pins = if (on) w.pins + sessionId else w.pins - sessionId) }
    if (undo) undoable.tryEmit(Undoable(if (on) "Pinned" else "Unpinned") { pin(sessionId, !on) })
}
