package no.pradhan.agentview.nativeapp.app.hub

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import no.pradhan.agentview.nativeapp.app.CHAT_ROUTE
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.HOME
import no.pradhan.agentview.nativeapp.app.listOfRow
import no.pradhan.agentview.nativeapp.app.placeFor
import no.pradhan.agentview.nativeapp.app.push.sameAddress
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.net.attempt

private const val LOOK_MS = 15_000L
private const val NEW_CHAT_MS = 3_000L

// Follows a link from outside the app. What it names may be gone, or not on the phone yet.
fun Hub.follow(l: DeepLink) {
    following?.cancel()
    following = viewModelScope.launch {
        when {
            l.row != null -> followRow(l, l.row)
            l.chat != null -> followChat(l, l.chat)
            else -> link.value = l
        }
    }
}

// Its list shows until a sync has brought the row, and stays when the row is gone.
private suspend fun Hub.followRow(l: DeepLink, row: String) {
    val there = { st: CodexState -> st.loaded && !isGone(row, st) }
    if (there(codex.state.value)) {
        link.value = l
        return
    }
    val list = listOfRow(row).copy(starts = l.starts)
    link.value = list
    link.first { it == null }
    val asked = System.currentTimeMillis()
    viewModelScope.launch { codex.sync() }
    withTimeoutOrNull(LOOK_MS) { codex.state.first { there(it) || it.lastSync >= asked } }
    val stayed = history.value.top.route == placeFor(list, HOME)?.route
    if (stayed && there(codex.state.value)) link.value = l.copy(starts = false)
}

// The chat shows at once, on the Mac that sent the link. One that is closed there is opened again from the saved
// chats, and Sessions shows when it is not among them.
private suspend fun Hub.followChat(l: DeepLink, chat: String) {
    val macs = push.state.value.places.map { it.url } + knownMacs().map { it.url }
    val mac = l.mac?.let { m -> macs.firstOrNull { sameAddress(it, m) } }
    if (mac != null && !sameAddress(mac, origin.value)) saveOrigin(mac)
    link.value = l
    link.first { it == null }
    if (!isClosed(chat) || history.value.top.let { it.route != CHAT_ROUTE || it.id != chat }) return
    val session = l.session?.takeIf { s ->
        attempt { api.sessions() }.getOrNull()?.any { it.sessionId == s } != false
    }
    link.value = DeepLink(view = if (session != null && openSaved(session)) "agents" else "sessions")
}

// False while the Mac has not answered. Its list can be from before the chat started, so it gets a moment.
private suspend fun Hub.isClosed(chat: String): Boolean {
    val answered = withTimeoutOrNull(LOOK_MS) { liveLoaded.first { it } } != null
    return answered &&
        withTimeoutOrNull(NEW_CHAT_MS) { store.state.first { s -> s.live.any { it.id == chat } } } == null
}
