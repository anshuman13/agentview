package no.pradhan.agentview.nativeapp.chat.allwork

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.workPage
import no.pradhan.agentview.nativeapp.net.WorkPage
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.ui.WhileStarted

// The page of one row, with the older steps you asked for.
@Stable
class Piece(private val load: suspend (before: String) -> WorkPage) {
    var page by mutableStateOf<WorkPage?>(null)
        private set
    var failed by mutableStateOf(false)
        private set

    // Goes up with each Retry, which starts the reading again.
    var tries by mutableIntStateOf(0)
        private set
    var loadingEarlier by mutableStateOf(false)
        private set

    suspend fun refresh() {
        val got = attempt { load("") }
        failed = got.isFailure
        got.onSuccess { page = newest(page, it) }
    }

    fun retry() {
        failed = false
        tries++
    }

    suspend fun more() {
        val first = page?.events?.firstOrNull() ?: return
        if (loadingEarlier) return
        loadingEarlier = true
        attempt { load(first.id) }.onSuccess { old ->
            page = page?.let { it.copy(events = old.events + it.events, earlier = old.earlier) }
        }
        loadingEarlier = false
    }
}

// The newest steps after the older ones that are loaded, as long as the two meet.
internal fun newest(had: WorkPage?, got: WorkPage): WorkPage {
    val at = had?.events?.indexOfFirst { it.id == got.events.firstOrNull()?.id } ?: -1
    if (had == null || at <= 0) return got
    return got.copy(events = had.events.take(at) + got.events, earlier = had.earlier)
}

private const val READ_AGAIN_MS = 2_000L

// Reads the page, and again while the piece runs.
@Composable
internal fun rememberPiece(hub: Hub, chat: String, id: String): Piece {
    val piece = remember(chat, id) { Piece { before -> hub.workPage(chat, id, before) } }
    WhileStarted(piece, piece.tries) {
        do {
            piece.refresh()
            val runs = piece.page?.row?.live == true
            if (runs) delay(READ_AGAIN_MS)
        } while (runs)
    }
    return piece
}
