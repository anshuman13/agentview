package no.pradhan.agentview.nativeapp.chat.old

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import io.github.anshuman13.tilework.Found
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.loadFound
import no.pradhan.agentview.nativeapp.chat.ChatFinds
import no.pradhan.agentview.nativeapp.chat.FindRequest
import no.pradhan.agentview.nativeapp.chat.findInChat
import no.pradhan.agentview.nativeapp.chat.findStart
import no.pradhan.agentview.nativeapp.chat.hitBeforeLoaded
import no.pradhan.agentview.nativeapp.chat.transcript.ChatView
import no.pradhan.agentview.nativeapp.chat.transcript.FoldRow
import no.pradhan.agentview.nativeapp.chat.transcript.scrollToTop
import no.pradhan.agentview.nativeapp.ui.LocalFoundQuery

// The message a search found, whose line stands out for a moment. word: a hit of Find, whose word stands out until the
// next one.
class FoundMessage(val id: String, val query: String, val word: Boolean = false)

private const val STANDS_OUT_MS = 3000L

// A message of a transcript. The one a search found shows its line.
@Composable
internal fun FoundIn(found: FoundMessage?, id: String, content: @Composable () -> Unit) {
    val query = found?.takeIf { it.id == id }?.let { Found(it.query, it.word) }
    CompositionLocalProvider(LocalFoundQuery provides query) { Box { content() } }
}

// The list a chat opens at the found line in, with the rows under its first message.
internal class FoundList(val rows: List<FoldRow>, val state: LazyListState, val lead: Int) {
    // The turn whose steps have the message.
    fun foldOf(id: String?) =
        rows.filterIsInstance<FoldRow.Fold>().firstOrNull { r -> r.hidden.any { it.id == id } }

    suspend fun show(key: String?) {
        val at = rows.indexOfFirst { it.key == key }
        if (at >= 0) state.scrollToItem(at + lead)
    }

    // Puts the row at the top, or without it the one with the least `far`. Its key and place in the list.
    suspend fun showTop(key: String, far: (key: String) -> Long): Pair<String, Int>? {
        val own = rows.indexOfFirst { it.key == key }
        val at = if (own >= 0) own else rows.indices.minByOrNull { far(rows[it].key) } ?: return null
        state.scrollToTop(at + lead)
        return rows[at].key to at + lead
    }
}

// Opens the chat at the message a search found. Older messages load until it is there, and one among the steps of a
// turn opens these.
@Composable
internal fun OpenAtFound(
    hub: Hub,
    finds: ChatFinds,
    view: ChatView,
    list: FoundList,
    onLeaveLatest: () -> Unit,
    onOpenSteps: (String) -> Unit
) {
    val leaveLatest by rememberUpdatedState(onLeaveLatest)
    val openSteps by rememberUpdatedState(onOpenSteps)
    val found = finds.found.value
    LaunchedEffect(found) {
        if (found == null || found.word) return@LaunchedEffect
        delay(STANDS_OUT_MS)
        finds.found.value = null
    }
    val find = finds.here
    LaunchedEffect(find, list.rows) {
        if (find == null || list.rows.isEmpty()) return@LaunchedEffect
        leaveLatest()
        if (loadsFirst(hub, view, find)) return@LaunchedEffect
        val id = foundMessage(view, find)
        val fold = list.foldOf(id)
        list.show(fold?.key ?: id)
        if (fold != null) openSteps(fold.id)
        finds.found.value = id?.let { FoundMessage(it, find.query) }
        hub.findRequest.value = null
    }
}

// The search looks in the newest messages, and in older ones once these are there.
private fun loadsFirst(hub: Hub, view: ChatView, find: FindRequest): Boolean {
    val older = hub.store.state.value.earlier > 0 && hitBeforeLoaded(view.events, find.query, find.at)
    if (view.part) hub.store.leavePart() else if (older) hub.loadFound(find)
    return view.part || older
}

private fun foundMessage(view: ChatView, find: FindRequest): String? {
    val hits = findInChat(view.events, find.query, find.at)
    return hits.getOrNull(findStart(view.events, hits, find.at))
}
