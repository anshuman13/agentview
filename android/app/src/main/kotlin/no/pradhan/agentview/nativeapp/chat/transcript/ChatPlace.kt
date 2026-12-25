package no.pradhan.agentview.nativeapp.chat.transcript

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.loadPlace
import no.pradhan.agentview.nativeapp.net.KeyValue
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.decodeOrKeep
import no.pradhan.agentview.nativeapp.net.protocolJson
import kotlin.math.abs

// Where a chat was being read: the lowest row in view with its offset, the prompt of its turn and when the row was. A
// chat the server opened again has new ids for its last rows, which the time finds.
@Serializable
data class ChatPlace(val key: String, val offset: Int, val turn: String?, val at: Long = 0L)

private const val PLACES_KEY = "chatPlaces"
private const val MAX_PLACES = 100
private const val LIST_WAIT_MS = 1000L

// `lasting` gives the id of a chat's session: its own id lasts until the server restarts.
class ChatPlaces(private val kv: KeyValue, private val lasting: (String) -> String) {
    private val serializer = MapSerializer(String.serializer(), ChatPlace.serializer())
    private val left = LinkedHashMap(kv.decodeOrKeep(PLACES_KEY, serializer, emptyMap()))

    // The chat that goes back to its place when it shows.
    val back = MutableStateFlow<String?>(null)

    fun of(chat: String): ChatPlace? = left[lasting(chat)] ?: left[chat]

    fun note(chat: String, place: ChatPlace?) {
        left.remove(chat)
        left.remove(lasting(chat))
        if (place != null) left[lasting(chat)] = place
        while (left.size > MAX_PLACES) left.remove(left.keys.first())
    }

    fun save() = kv.put(PLACES_KEY, protocolJson.encodeToString(serializer, left))

    fun goesBack(chat: String) = back.value == chat && of(chat) != null
}

private fun FoldRow.at(ats: Map<String, Long>): Long = when (this) {
    is FoldRow.Row -> ats[it.id]
    is FoldRow.Fold -> hidden.firstOrNull()?.let { ats[it.id] }
} ?: 0L

fun placeAt(list: List<FoldRow>, key: Any?, offset: Int, ats: Map<String, Long> = emptyMap()): ChatPlace? {
    val at = list.indexOfFirst { it.key == key }
    if (at < 0) return null
    val turn = list.drop(at).firstOrNull { (it as? FoldRow.Row)?.it is Item.User }
    return ChatPlace(list[at].key, offset, turn?.key, list[at].at(ats))
}

// The row of a place: its own, else the nearest in time once the events reach back that far. Minus one when it is not
// loaded.
fun rowOf(list: List<FoldRow>, place: ChatPlace, ats: Map<String, Long>): Int {
    val own = list.indexOfFirst { it.key == place.key }
    val timed = list.indices.filter { list[it].at(ats) > 0 }
    return when {
        own >= 0 -> own
        timed.none { list[it].at(ats) <= place.at } -> -1
        else -> timed.minBy { abs(list[it].at(ats) - place.at) }
    }
}

// The chat's rows with their times, and the rows before them on the screen.
internal class PlaceList(
    val rows: List<FoldRow>,
    private val ats: Map<String, Long>,
    private val state: LazyListState,
    private val lead: Int
) {
    // False when the row is not loaded.
    suspend fun show(place: ChatPlace): Boolean {
        val at = rowOf(rows, place, ats)
        if (at >= 0) state.scrollToItem(at + lead, if (rows[at].key == place.key) place.offset else 0)
        return at >= 0
    }
}

// Notes where the chat is being read; nothing while it is at its latest row.
@Composable
internal fun NotePlace(
    places: ChatPlaces,
    chatId: String,
    list: List<FoldRow>,
    ats: Map<String, Long>,
    listState: LazyListState,
    atBottom: Boolean
) {
    val times by rememberUpdatedState(ats)
    val rows by rememberUpdatedState(list)
    val bottom by rememberUpdatedState(atBottom)
    LaunchedEffect(chatId, listState) {
        snapshotFlow {
            val key = listState.layoutInfo.visibleItemsInfo.firstOrNull { v -> rows.any { it.key == v.key } }?.key
            Triple(key, listState.firstVisibleItemScrollOffset, bottom)
        }.collect { (key, offset, at) ->
            val place = if (at) null else placeAt(rows, key, offset, times)
            if (key != null && places.back.value != chatId) places.note(chatId, place)
        }
    }
}

// Goes back to the place when the chat opens, or when an agent, build or side chat over it closes. A row that is no
// longer loaded is loaded again. `onReturn` gets false when the place is gone.
@Composable
internal fun ReturnToPlace(hub: Hub, chatId: String, list: PlaceList, settled: Boolean, onReturn: (Boolean) -> Unit) {
    AskBackOnOpen(hub, chatId)
    val back by hub.places.back.collectAsStateWithLifecycle()
    val loaded = rememberPlaceLoaded(hub, chatId, back, settled)
    val tell by rememberUpdatedState(onReturn)
    LaunchedEffect(back, list.rows, loaded) {
        if (back != chatId || list.rows.isEmpty()) return@LaunchedEffect
        val place = hub.places.of(chatId)
        if (place != null) tell(true)
        if (place != null && !list.show(place)) {
            if (!loaded) return@LaunchedEffect
            // The rows follow the messages a moment later, which starts this again.
            delay(LIST_WAIT_MS)
            tell(false)
        }
        hub.places.back.value = null
    }
}

// Not when the chat opens at a message that was asked for.
@Composable
private fun AskBackOnOpen(hub: Hub, chatId: String) = DisposableEffect(chatId) {
    val elsewhere = hub.showTurn.value ?: hub.jumpTurn.value ?: hub.findRequest.value
    if (elsewhere == null && hub.places.of(chatId) != null) hub.places.back.value = chatId
    onDispose { }
}

@Composable
private fun rememberPlaceLoaded(hub: Hub, chatId: String, back: String?, settled: Boolean): Boolean {
    var loaded by remember(chatId, back) { mutableStateOf(false) }
    LaunchedEffect(chatId, back, settled) {
        val place = hub.places.of(chatId)
        if (back != chatId || !settled || place == null) return@LaunchedEffect
        attempt { hub.loadPlace(chatId, place) }
        loaded = true
    }
    return loaded
}
