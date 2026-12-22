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
import no.pradhan.agentview.nativeapp.sessions.rowId
import no.pradhan.agentview.nativeapp.sessions.rowsById
import no.pradhan.agentview.nativeapp.sessions.withRestored
import no.pradhan.agentview.nativeapp.ui.plural

class SeenMark(val id: String, val value: Long, val at: Long, val sent: Boolean)

// The server's seen times with each local mark applied that its POST has not confirmed, or
// that was made once the load began.
fun mergeSeen(server: Map<String, Long>, marks: List<SeenMark>, startedAt: Long): Map<String, Long> =
    server + marks.filter { !it.sent || it.at >= startedAt }.associate { it.id to it.value }

private fun Hub.postMark(m: SeenMark) {
    if (readOnly) return
    viewModelScope.launch {
        if (attempt {
                api.markSeen(m.id, unread = m.value == 0L)
            }.isSuccess && seenMarks[m.id] === m
        ) {
            seenMarks[m.id] = SeenMark(m.id, m.value, m.at, true)
        }
    }
}

private fun Hub.mark(sessionId: String, value: Long) {
    val m = SeenMark(sessionId, value, System.currentTimeMillis(), false)
    seenMarks[sessionId] = m
    workspace.value = workspace.value.let { it.copy(seen = it.seen + (sessionId to value)) }
    postMark(m)
}

fun Hub.refreshWorkspace(force: Boolean = false): Job? {
    val now = System.currentTimeMillis()
    if (!force && now - workspaceAt < WORKSPACE_MIN_AGE_MS) return null
    workspaceAt = now
    seenMarks.values.filter { !it.sent }.forEach { m ->
        SeenMark(
            m.id,
            m.value,
            now,
            false
        ).also {
            seenMarks[m.id] = it
            postMark(it)
        }
    }
    return viewModelScope.launch {
        val from = origin.value
        attempt {
            coroutineScope {
                val was = workspace.value
                val saved = async { attempt { groupChats(api.sessions()) }.getOrDefault(was.saved) }
                val repos = async { attempt { api.repos() }.getOrDefault(was.repos) }
                val trees = async { attempt { api.worktrees() }.getOrDefault(was.trees) }
                val pins = async { attempt { api.pins() }.getOrDefault(was.pins) }
                val seen = async { attempt { api.seen() }.getOrDefault(was.seen) }
                Workspace(repos.await(), trees.await(), saved.await(), pins.await(), seen.await())
            }
        }.onSuccess {
            if (from == origin.value) {
                workspace.value = it.copy(seen = mergeSeen(it.seen, seenMarks.values.toList(), now))
                seenMarks.values.removeAll { m -> m.sent && m.at < now }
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

// Marks the id and, for a sub-chat, its root row too, so opening it clears Mark as unread on the root.
internal fun Hub.markSeen(sessionId: String?) {
    if (sessionId == null) return
    val now = System.currentTimeMillis()
    mark(sessionId, now)
    rowsById(workspace.value.saved).rowId(sessionId)?.takeIf { it != sessionId }?.let { mark(it, now) }
}

fun Hub.markRead(sessionIds: List<String>) {
    sessionIds.forEach(::markSeen)
    undoable.tryEmit(Undoable("Marked ${plural(sessionIds.size, "chat")} as read") { sessionIds.forEach(::markUnread) })
}

// Seen time 0, so the chat shows Done until it is opened again.
fun Hub.markUnread(sessionId: String) = mark(sessionId, 0L)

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

fun Hub.nest(sessionId: String, parent: String) = write(
    if (parent.isEmpty()) "Could not un-nest the chat." else "Could not nest the chat."
) {
    api.nest(sessionId, parent)
    workspace.value = workspace.value.let { w ->
        w.copy(
            saved = w.saved.map {
                if (it.sessionId == sessionId) it.copy(nestedIn = parent.ifEmpty { null }) else it
            }
        )
    }
}

fun Hub.section(sessionId: String, name: String) = write("Could not move the chat.") {
    api.section(sessionId, name)
    workspace.value = workspace.value.let { w ->
        w.copy(
            saved = w.saved.map {
                if (it.sessionId == sessionId) it.copy(section = name.ifEmpty { null }) else it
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
