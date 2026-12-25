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

internal fun Hub.setMark(m: ServerMessage.Seen) {
    newMarks[m.sessionId] = m
    workspace.update { it.copy(saved = it.saved.withMark(m)) }
}
