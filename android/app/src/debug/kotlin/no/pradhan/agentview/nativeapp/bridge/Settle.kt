package no.pradhan.agentview.nativeapp.bridge

import android.content.Context
import android.content.ContextWrapper
import android.os.SystemClock
import androidx.compose.runtime.Recomposer
import androidx.lifecycle.ViewModelProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExecutorCoroutineDispatcher
import no.pradhan.agentview.nativeapp.MainActivity
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.sharedHttp

const val TICK_MS = 16L
private const val REQUESTS = "requests"
private const val LIMIT_MS = 5000L

// At rest is this long without a request or moved text: a build card asks for more half a second after a change
// (BUILD_POLL_DELAY_MS).
private const val QUIET_MS = 600L

// And at least so many looks: on a busy emulator one look can take most of that time.
private const val LOOKS = 8

// Work in the background that goes on for this long without a change on the screen is not what the screen waits for.
private const val WORK_MS = 2000L

// `frame` is whether Compose has more to draw, `layout` the texts and their places, `behind` whether the app has not
// handled all the server sent, `working` whether a coroutine runs or waits for a thread, and `loading` whether Mordin's
// first rows failed to come and are asked for again after a pause, in which nothing else shows that they are missing.
data class Seen(
    val linked: Boolean,
    val requests: List<String>,
    val frame: Boolean,
    val layout: Any,
    val behind: Boolean = false,
    val working: Boolean = false,
    val loading: Boolean = false
)

// When the screen is at rest: connected, no request on its way and no text that moves, as in the Mac's
// desktop/app/src/shell/settle.rs, but for longer, and with nothing left to handle. An animation without end, such as a
// spinner, moves no text. With `drawn` off it only waits for the requests, whatever the screen does.
class Settle(private val drawn: Boolean = true) {
    private var layout: Any? = null
    private var since = 0L
    private var still = 0
    private var calm = 0
    private var idle = 0
    private val waited = sortedSetOf<String>()

    // What to answer once the screen is at rest, null while it is not. Refused after the limit.
    fun look(ms: Long, seen: Seen): String? {
        val moved = drawn && layout != null && layout != seen.layout
        layout = seen.layout
        val open = open(seen, moved)
        waited += open
        if (open.isEmpty()) {
            still++
        } else {
            still = 0
            since = ms
        }
        calm = if (seen.frame) 0 else calm + 1
        idle = if (seen.working) 0 else idle + 1
        if (still >= LOOKS && ms - since >= quiet()) {
            return "settled in $ms ms${after()}${if (drawn && calm < LOOKS) ", an animation goes on" else ""}"
        }
        if (ms >= LIMIT_MS) throw Refused(TIMED_OUT, "not settled in $ms ms, still waits for ${left(open, seen)}")
        return null
    }

    private fun quiet() = when {
        idle < LOOKS -> WORK_MS
        drawn -> QUIET_MS
        else -> 0
    }

    private fun after() = if (waited.isEmpty()) "" else ", waited for ${waited.joinToString()}"

    private fun open(seen: Seen, moved: Boolean) = listOfNotNull(
        "the server".takeIf { !seen.linked },
        REQUESTS.takeIf { seen.requests.isNotEmpty() },
        "news on the stream".takeIf { seen.behind },
        "Mordin's first rows".takeIf { drawn && seen.loading },
        "text that moved".takeIf { moved }
    )

    private fun left(open: List<String>, seen: Seen) = open.joinToString {
        if (it == REQUESTS) "$it (${seen.requests.distinct().joinToString()})" else it
    }.ifEmpty { "the app to finish its work" }
}

fun sent(): String = settled(Settle(drawn = false), null)

// `mark` is an event id the stub put on the stream after all it had to send (/stub/mark), or nothing.
fun settle(mark: String): String {
    val id = mark.ifEmpty { null }?.let { it.toLongOrNull() ?: throw Refused(BAD_REQUEST, "settle takes an event id") }
    return settled(Settle(), id)
}

private fun settled(settle: Settle, mark: Long?): String {
    val start = SystemClock.elapsedRealtime()
    while (true) {
        val seen = onMain { look(mark) }
        settle.look(SystemClock.elapsedRealtime() - start, seen)?.let { return it }
        Thread.sleep(TICK_MS)
    }
}

private fun look(mark: Long?): Seen {
    val windows = shownWindows()
    val hub = windows.firstNotNullOfOrNull(::hub)
    return Seen(
        linked = hub?.connected?.value ?: true,
        requests = calls().filter { it !in STREAMS },
        frame = Recomposer.runningRecomposers.value.any { it.hasPendingWork },
        // An icon can turn without end.
        layout = windows.map { w -> w.marks.filter { it.kind != Kind.Icon } },
        behind = mark != null && hub != null && (hub.stream.lastId.toLongOrNull() ?: 0) < mark,
        working = working(scheduler(), hub?.stream?.waiting ?: 0),
        loading = hub?.codex?.state?.value?.run { !loaded && reconnecting } ?: false
    )
}

// The threads that Dispatchers.Default and IO share, as kotlinx.coroutines describes them.
internal fun scheduler() = (Dispatchers.Default as ExecutorCoroutineDispatcher).executor.toString()

private val WORK =
    Regex("""CPU = (\d+), blocking = (\d+),.*CPU queue size = (\d+), global blocking queue size = (\d+)""")

// Whether a thread of theirs works or something waits for one. The event stream holds a thread
// while it waits for news, and OkHttp no longer lists its call by then.
internal fun working(threads: String, streams: Int): Boolean {
    val counts = WORK.find(threads)?.groupValues?.drop(1)?.map(String::toInt) ?: return false
    return counts.sum() > streams
}

// These two stay open for as long as the app runs.
private val STREAMS = setOf("/api/events", "/ws")

// Every client of the app shares this dispatcher.
private fun calls(): List<String> = sharedHttp.dispatcher.run { queuedCalls() + runningCalls() }
    .map { it.request().url.encodedPath }

internal fun hub(window: ShownWindow): Hub? {
    val context = composeRoots(window.view).firstOrNull()?.view?.context
    val around = generateSequence<Context>(context) { (it as? ContextWrapper)?.baseContext }
    return around.filterIsInstance<MainActivity>().firstOrNull()?.let { ViewModelProvider(it)[Hub::class.java] }
}
