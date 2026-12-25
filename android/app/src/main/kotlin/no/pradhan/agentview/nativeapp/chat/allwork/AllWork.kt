package no.pradhan.agentview.nativeapp.chat.allwork

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.conflate
import no.pradhan.agentview.nativeapp.app.PIECE_ROUTE
import no.pradhan.agentview.nativeapp.app.Place
import no.pradhan.agentview.nativeapp.app.WORK_ROUTE
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.go
import no.pradhan.agentview.nativeapp.app.hub.stopTask
import no.pradhan.agentview.nativeapp.app.hub.stopTurn
import no.pradhan.agentview.nativeapp.chat.StoreState
import no.pradhan.agentview.nativeapp.net.WorkRow
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.select

fun Hub.openAllWork(chat: String) = go(Place(WORK_ROUTE, chat))

fun Hub.openPiece(chat: String, id: String) = go(Place(PIECE_ROUTE, id, chat))

// The rows of All work by chat, as they were last read, so the page and the page of a row open at once.
@Stable
class AllWork(private val load: suspend (chat: String) -> List<WorkRow>) {
    private val read = mutableStateMapOf<String, List<WorkRow>>()
    private val missed = mutableStateMapOf<String, Boolean>()

    fun of(chat: String): List<WorkRow>? = read[chat]

    // The last read did not work.
    fun failed(chat: String) = missed[chat] == true

    fun row(chat: String, id: String): WorkRow? = read[chat]?.firstOrNull { it.id == id }

    suspend fun refresh(chat: String) {
        missed[chat] = attempt { load(chat) }.onSuccess { read[chat] = it }.isFailure
    }
}

private const val BETWEEN_READS_MS = 700L

// Reads the rows while the page shows, again whenever work of the chat begins, ends or waits.
@Composable
internal fun KeepAllWork(hub: Hub, chat: String) {
    val moved by hub.store.state.select(chat) { if (it.shownId == chat) workKey(it) else emptyList() }
    WhileStarted(chat) {
        snapshotFlow { moved }.conflate().collect {
            hub.allWork.refresh(chat)
            delay(BETWEEN_READS_MS)
        }
    }
}

private val STEPS = setOf("tool_use", "tool_result", "agent")

private fun workKey(st: StoreState): List<Any?> = listOf(
    st.session?.running,
    st.events.count { it.kind in STEPS },
    st.session?.shells?.map { it.toolUseId to it.endedAt },
    st.live.map { listOf(it.id, it.running, it.pending, it.failed, it.agentList.size) }
)

// A side chat stops its turn, an agent or command is a task of this chat.
internal fun Hub.stopRow(r: WorkRow) {
    if (r.kind == "side") r.chat?.let(::stopTurn) else stopTask(r.id)
}
