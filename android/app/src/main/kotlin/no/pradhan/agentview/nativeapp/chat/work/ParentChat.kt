package no.pradhan.agentview.nativeapp.chat.work

import androidx.activity.compose.BackHandler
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
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.ChatPanels
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.ui.select

internal class ParentChat(val over: Over, val back: () -> Unit)

// Opens a build on its tasks, and a side chat on its messages.
internal fun openWork(hub: Hub, chat: String) {
    hub.buildTasks.value = chat
    hub.open(chat)
}

private suspend fun Hub.openParent(session: String): Boolean {
    if (!openSaved(session)) return false
    places.back.value = store.wanted
    return true
}

// Puts a side chat's reply in the composer of the chat it was copied from, and goes there.
internal fun Hub.useInMain(session: String, text: String) {
    viewModelScope.launch { if (openParent(session)) useAgain(store.wanted, text) }
}

// The chat a build or side chat stands over. Back returns to it where it was left, only on the one-chat route (onChats
// set), so the Sessions pane keeps its own Back on wide windows; if that fails, Back goes to the list.
@Composable
internal fun rememberParent(hub: Hub, live: LiveChat, onChats: (() -> Unit)?): ParentChat? {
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
            if (!ok) onChats?.invoke()
        }
    }
    BackHandler(enabled = over != null && onChats != null && !switching) { go() }
    LaunchedEffect(over) { hub.shell.mainOf.value = over?.takeIf { it.side }?.parent }
    return over?.let { o -> ParentChat(o) { go() } }
}

// A build on its tasks goes to its messages for a find and a jump to a turn. Also opens the sheet
// a reply's Ask on the side asks for.
@Composable
internal fun MessagesOnDemand(hub: Hub, chat: String, panels: ChatPanels) {
    val jump by hub.jumpTurn.collectAsStateWithLifecycle()
    val turn by hub.showTurn.collectAsStateWithLifecycle()
    val side by hub.askSide.collectAsStateWithLifecycle()
    LaunchedEffect(jump, turn, panels.find) {
        if (jump != null || turn != null || panels.find) hub.buildTasks.value = null
    }
    LaunchedEffect(side) {
        if (side == chat) panels.askSide = true
        hub.askSide.value = null
    }
}
