package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.taskTranscript
import no.pradhan.agentview.nativeapp.chat.transcript.ChatView
import no.pradhan.agentview.nativeapp.chat.transcript.nextView
import no.pradhan.agentview.nativeapp.net.BuildTranscript
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.loadErrorText

private const val AGAIN_MS = 5000L
private const val NEWEST = 40

// The transcript of one try of a task. It has no stream of its own, so the newest events are read again while the agent
// works.
@Stable
internal class TaskFeed(
    private val hub: Hub,
    private val chat: String,
    private val run: String,
    private val n: Int,
    private val tryN: Int
) {
    var view by mutableStateOf<ChatView?>(null)
        private set
    var earlier by mutableIntStateOf(0)
        private set
    var session by mutableStateOf<String?>(null)
        private set
    var error by mutableStateOf("")
        private set
    var loadingEarlier by mutableStateOf(false)
        private set

    private var page: BuildTranscript? = null
    private val one = Mutex()

    suspend fun refresh() = one.withLock {
        attempt {
            val kept = page
            val joined = kept?.let { joinPages(it, hub.taskTranscript(chat, run, n, tryN, limit = NEWEST)) }
            show(joined ?: hub.taskTranscript(chat, run, n, tryN))
        }.onSuccess { error = "" }.onFailure { error = loadErrorText(it.message.orEmpty()) }
        Unit
    }

    suspend fun more() = one.withLock {
        val kept = page ?: return@withLock
        val first = kept.events.firstOrNull() ?: return@withLock
        loadingEarlier = true
        attempt { show(withEarlier(kept, hub.taskTranscript(chat, run, n, tryN, before = first.id))) }
            .onFailure { hub.notify("Earlier steps did not load") }
        loadingEarlier = false
    }

    private suspend fun show(next: BuildTranscript) {
        val before = view ?: ChatView.EMPTY
        view = withContext(Dispatchers.Default) {
            nextView(before, "$run:$n:$tryN", next.events, System.currentTimeMillis())
        }
        page = next
        earlier = next.earlier
        session = next.session
    }
}

@Composable
internal fun rememberTaskFeed(page: BuildPage, build: String, work: Work, tryN: Int): TaskFeed {
    val feed = remember(page, build, work.n, tryN) { TaskFeed(page.hub, page.chat, build, work.n, tryN) }
    val live = work.tries.any { it.n == tryN && it.end == null }
    WhileStarted(feed, live) {
        feed.refresh()
        while (live) {
            delay(AGAIN_MS)
            feed.refresh()
        }
    }
    return feed
}
