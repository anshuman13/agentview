package no.pradhan.agentview.nativeapp.chat.work

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.ChatWay
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.ui.select

internal class ParentChat(val over: Over, val back: () -> Unit)

// Opens another chat from the shown one, which Back returns to; a Step adds no way back.
internal fun Hub.openOver(chat: String, way: ChatWay = ChatWay.Chat) {
    shell.chatOpened(way, chat, store.wanted.ifEmpty { null })
    open(chat)
}

internal suspend fun Hub.openSavedOver(session: String, way: ChatWay = ChatWay.Chat): Boolean {
    val before = store.wanted.ifEmpty { null }
    if (!openSaved(session)) return false
    shell.chatOpened(way, store.wanted, before)
    return true
}

private suspend fun Hub.openParent(session: String): Boolean {
    if (!openSavedOver(session, ChatWay.Step)) return false
    places.back.value = store.wanted
    return true
}

// Puts a side chat's reply in the composer of the chat it was copied from, and goes there.
internal fun Hub.useInMain(session: String, text: String) {
    viewModelScope.launch { if (openParent(session)) useAgain(store.wanted, text) }
}

// The chat a build or side chat stands over. The line on top goes up to it where it was left; if that fails, it goes
// Back. Back itself goes to where this chat was opened from (ChatBack.kt).
@Composable
internal fun rememberParent(hub: Hub, live: LiveChat, onBack: (() -> Unit)?): ParentChat? {
    val ws by hub.workspace.collectAsStateWithLifecycle()
    val chats by hub.store.state.select { it.live }
    val over = remember(ws.saved, chats, live) { Families(ws.saved, chats).over(live) }
    val scope = rememberCoroutineScope()
    var switching by remember { mutableStateOf(false) }
    fun go() {
        val parent = over?.parent ?: return
        if (switching) return
        scope.launch {
            switching = true
            val ok = hub.openParent(parent)
            switching = false
            if (!ok) onBack?.invoke()
        }
    }
    LaunchedEffect(over) { hub.shell.mainOf.value = over?.takeIf { it.side }?.parent }
    return over?.let { o -> ParentChat(o) { go() } }
}
