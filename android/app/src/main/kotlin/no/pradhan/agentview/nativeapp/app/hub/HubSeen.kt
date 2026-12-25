package no.pradhan.agentview.nativeapp.app.hub

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.sessions.withMark

// Which chats you have seen. The server decides and keeps it; the phone only says which chat is on screen.

internal fun Hub.watchSeen() {
    viewModelScope.launch {
        var before: OnScreen? = null
        combine(
            combine(foregroundNow, shell.chatShows, connected) { up, shows, on -> up && shows && on },
            store.state.map(::onScreen).distinctUntilChanged()
        ) { visible, chat -> chat?.takeIf { visible } }.distinctUntilChanged().collect { now ->
            if (now != null && reportsSeen(before, now) && !readOnly) launch { attempt { api.markSeen(now.session) } }
            before = now
        }
    }
}

// A chat was pinned or muted on some device.
internal fun Hub.setPins(m: ServerMessage.Pins) {
    workspace.update { it.copy(pins = m.pins) }
    holdMuted(m.mutes.toSet())
}

private fun Hub.holdMuted(ids: Set<String>) {
    muted.value = ids
    prefs.edit().putStringSet("muted", ids).apply()
}

private const val MUTES_SENT = "mutesSent"

// Reads the muted chats. The ones an older version kept on this phone alone go to the server first, once.
internal suspend fun Hub.syncMuted() {
    val from = origin.value
    var ids = api.mutes().toSet()
    if (!prefs.getBoolean(MUTES_SENT, false) && !readOnly) {
        val own = muted.value - ids
        own.forEach { api.mute(it, true) }
        ids = ids + own
        prefs.edit().putBoolean(MUTES_SENT, true).apply()
    }
    if (from == origin.value) holdMuted(ids)
}

fun Hub.mute(sessionId: String, on: Boolean) = write(
    "Could not ${if (on) "mute" else "unmute"} the chat. Try again."
) {
    api.mute(sessionId, on)
    holdMuted(if (on) muted.value + sessionId else muted.value - sessionId)
}

internal fun Hub.setMark(m: ServerMessage.Seen) {
    newMarks[m.sessionId] = m
    workspace.update { it.copy(saved = it.saved.withMark(m)) }
}
