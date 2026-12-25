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
import no.pradhan.agentview.nativeapp.chat.FindRequest
import no.pradhan.agentview.nativeapp.chat.hitBeforeLoaded
import no.pradhan.agentview.nativeapp.chat.transcript.ChatPlace
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.SavedSession
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.sessions.Workspace
import no.pradhan.agentview.nativeapp.sessions.groupChats
import no.pradhan.agentview.nativeapp.sessions.withMark
import no.pradhan.agentview.nativeapp.sessions.withRestored
import no.pradhan.agentview.nativeapp.ui.loadErrorText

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
        if (from == origin.value) {
            launch { attempt { syncMuted() } }
            launch { syncResolved() }
        }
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
    val first = s.shown.firstOrNull()?.id ?: return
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

// Shows the part of the chat with this message, which loads alone when it is not there. False when it did not load.
suspend fun Hub.turnTo(chat: String, id: String) = store.turnTo(chat, id) ||
    attempt { api.around(chat, id) }.onSuccess { store.showPart(chat, it) }.isSuccess

suspend fun Hub.findInChat(chat: String, query: String) = attempt { api.findInChat(chat, query) }

suspend fun Hub.chatDays(chat: String) = attempt { api.chatDays(chat) }

// Loads what comes after the older part that shows. False when it did not load.
suspend fun Hub.loadLater(chat: String): Boolean {
    val last = store.state.value.part?.events?.lastOrNull()?.id ?: return true
    return attempt { api.after(chat, last) }.onSuccess { store.append(chat, last, it) }.isSuccess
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
                if (!turnTo(chat, turn)) loadUntil(chat, turn)
            } finally {
                loadingEarlier.value = false
            }
        }.onFailure { notify("Could not load earlier messages: ${it.message}") }
            .onSuccess { withTimeoutOrNull(JUMP_WAIT_MS) { jumpTurn.first { it == null } } }
        // Still set when the load failed or another chat was opened meanwhile.
        jumpTurn.value = null
    }
}

// Loads older messages until those a search found are there. The transcript opens at them once they are in it.
fun Hub.loadFound(find: FindRequest) {
    if (find.loading) return
    find.loading = true
    viewModelScope.launch {
        loadingEarlier.first { !it }
        loadingEarlier.value = true
        attempt { loadUntil(store.state.value.shownId) { !hitBeforeLoaded(it, find.query, find.at) } }.onFailure {
            findRequest.value = null
            notify("Could not load earlier messages: ${it.message}")
        }
        loadingEarlier.value = false
        find.loading = false
    }
}

// Loads older messages until those a chat was left at are there.
suspend fun Hub.loadPlace(chat: String, place: ChatPlace) {
    if (turnTo(chat, place.key)) return
    loadingEarlier.first { !it }
    loadingEarlier.value = true
    try {
        loadUntil(chat) { events ->
            events.any { it.id == place.turn } || (events.firstOrNull()?.at ?: Long.MAX_VALUE) <= place.at
        }
    } finally {
        loadingEarlier.value = false
    }
}

private suspend fun Hub.loadUntil(chat: String, turn: String) {
    val has = { events: List<ChatEvent> -> events.any { it.id == turn } }
    loadUntil(chat, has)
    check(has(store.state.value.events)) { "that prompt is gone" }
}

// Adds the older pages in one go.
private suspend fun Hub.loadUntil(chat: String, enough: (List<ChatEvent>) -> Boolean) {
    val s = store.state.value
    val first = s.events.firstOrNull()?.id ?: error("no messages")
    if (enough(s.events)) return
    var older = emptyList<ChatEvent>()
    var left = s.earlier
    while (left > 0 && (older.isEmpty() || !enough(older))) {
        val (page, earlier) = api.earlier(chat, older.firstOrNull()?.id ?: first, JUMP_PAGE)
        older = page + older
        left = earlier
    }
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

// At once, with Undo. A build goes without the chat that started it.
fun Hub.archive(sessionId: String, build: Boolean = false) = write(
    "Could not archive the chat. It is still in the list."
) {
    val row = workspace.value.saved.firstOrNull { it.sessionId == sessionId }
    val pinned = sessionId in workspace.value.pins
    api.archive(sessionId, only = build)
    workspace.value = workspace.value.let { w -> w.copy(saved = w.saved.filter { it.sessionId != sessionId }) }
    refreshWorkspace(force = true)
    loadBin()
    undoable.tryEmit(Undoable("Chat archived") { undoArchive(sessionId, row, pinned) })
}

private fun Hub.undoArchive(sessionId: String, row: SavedSession?, pinned: Boolean) = write(RESTORE_FAILED) {
    api.restore(sessionId, undo = true)
    if (row != null) workspace.value = withRestored(workspace.value, row, pinned)
    if (pinned) attempt { api.pin(sessionId, true) }
    if (row == null) refreshWorkspace(force = true)
    loadBin()
}

private const val RESTORE_FAILED = "Could not restore the chat. It is still archived."

// Restores the archived chat that is open to read. Its session says when it is back.
fun Hub.bringBack(sessionId: String, onFail: (String) -> Unit) {
    viewModelScope.launch {
        attempt { api.restore(sessionId) }.onFailure { onFail(loadErrorText(it.message.orEmpty())) }
        refreshWorkspace(force = true)
        loadBin()
    }
}

fun Hub.loadBin() {
    val from = origin.value
    viewModelScope.launch {
        val read = attempt { api.bin() }
        if (from != origin.value) return@launch
        read.onSuccess { bin.value = it }
        binFailed.value = read.isFailure
    }
}

// For sessions/all/ArchivedDeeds.kt, which says how they end.
internal suspend fun Hub.unmerged(ids: List<String>?) = api.unmerged(ids)
internal suspend fun Hub.restoreChats(ids: List<String>) = api.restoreChats(ids)
internal suspend fun Hub.deleteChats(ids: List<String>?, unmerged: Boolean) = api.deleteChats(ids, unmerged)

fun Hub.pin(sessionId: String, on: Boolean, undo: Boolean = false): Unit = write(
    "Could not ${if (on) "pin" else "unpin"} the chat. Try again."
) {
    api.pin(sessionId, on)
    workspace.value = workspace.value.let { w -> w.copy(pins = if (on) w.pins + sessionId else w.pins - sessionId) }
    if (undo) undoable.tryEmit(Undoable(if (on) "Pinned" else "Unpinned") { pin(sessionId, !on) })
}
