package no.pradhan.agentview.nativeapp.chat.transcript

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.jumpTo

// Where a chat was being read: the lowest row in view with its offset, and the prompt of its turn.
data class ChatPlace(val key: String, val offset: Int, val turn: String?)

class ChatPlaces {
    val left = mutableMapOf<String, ChatPlace>()

    // The chat that goes back to its place when it shows.
    val back = MutableStateFlow<String?>(null)

    fun note(chat: String, place: ChatPlace?) {
        if (place == null) left.remove(chat) else left[chat] = place
    }

    fun goesBack(chat: String) = back.value == chat && chat in left
}

fun placeAt(list: List<FoldRow>, key: Any?, offset: Int): ChatPlace? {
    val at = list.indexOfFirst { it.key == key }
    if (at < 0) return null
    val turn = list.drop(at).firstOrNull { (it as? FoldRow.Row)?.it is Item.User }
    return ChatPlace(list[at].key, offset, turn?.key)
}

// Notes where the chat is being read; nothing while it is at its latest row.
@Composable
internal fun NotePlace(
    places: ChatPlaces,
    chatId: String,
    list: List<FoldRow>,
    listState: LazyListState,
    atBottom: Boolean
) {
    val rows by rememberUpdatedState(list)
    val bottom by rememberUpdatedState(atBottom)
    LaunchedEffect(chatId, listState) {
        snapshotFlow {
            val key = listState.layoutInfo.visibleItemsInfo.firstOrNull { v -> rows.any { it.key == v.key } }?.key
            Triple(key, listState.firstVisibleItemScrollOffset, bottom)
        }.collect { (key, offset, at) ->
            val place = if (at) null else placeAt(rows, key, offset)
            if (key != null && places.back.value != chatId) places.note(chatId, place)
        }
    }
}

// Goes back to the place when an agent, build or side chat over the chat closes. A row that is no longer loaded is
// loaded again with its turn.
@Composable
internal fun ReturnToPlace(
    hub: Hub,
    chatId: String,
    list: List<FoldRow>,
    listState: LazyListState,
    settled: Boolean,
    lead: Int,
    onReturn: () -> Unit
) {
    val back by hub.places.back.collectAsStateWithLifecycle()
    val leaveLatest by rememberUpdatedState(onReturn)
    LaunchedEffect(back, list, settled) {
        if (back != chatId || list.isEmpty()) return@LaunchedEffect
        val place = hub.places.left[chatId]
        if (place != null) {
            leaveLatest()
            if (!hub.loadPlace(chatId, place, list, settled)) return@LaunchedEffect
            val at = list.indexOfFirst { it.key == place.key }
            if (at >= 0) listState.scrollToItem(at + lead, place.offset)
        }
        hub.places.back.value = null
    }
}

// False while the chat itself still loads. A page that arrives changes the list, which starts the return again.
private suspend fun Hub.loadPlace(chat: String, place: ChatPlace, list: List<FoldRow>, settled: Boolean): Boolean {
    if (list.none { it.key == place.key }) {
        if (!settled) return false
        place.turn?.let { jumpTo(chat, it) }
    }
    jumpTurn.first { it == null }
    return true
}
