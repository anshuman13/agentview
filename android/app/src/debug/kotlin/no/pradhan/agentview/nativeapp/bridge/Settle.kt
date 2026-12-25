package no.pradhan.agentview.nativeapp.bridge

import android.content.Context
import android.content.ContextWrapper
import android.os.SystemClock
import androidx.compose.runtime.Recomposer
import androidx.lifecycle.ViewModelProvider
import no.pradhan.agentview.nativeapp.MainActivity
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.sharedHttp

const val TICK_MS = 16L
private const val REQUESTS = "requests"
private const val LIMIT_MS = 5000L

// Text still for so many looks counts as at rest.
private const val LOOKS = 8

// An animation without end, such as a spinner, moves no text: after this long only it is left.
private const val ANIMATED_MS = 600L

// `frame` is whether Compose has more to draw, `layout` the texts and their places.
data class Seen(val linked: Boolean, val requests: List<String>, val frame: Boolean, val layout: Any)

// When the screen is at rest, by the rule of the Mac's desktop/app/src/shell/settle.rs: connected, no request on its
// way and no text that moves.
class Settle {
    private var layout: Any? = null
    private var since = 0L
    private var still = 0
    private var calm = 0
    private val waited = sortedSetOf<String>()

    // What to answer once the screen is at rest, null while it is not. Refused after the limit.
    fun look(ms: Long, seen: Seen): String? {
        val moved = layout != null && layout != seen.layout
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
        val animated = calm < LOOKS
        if (still >= LOOKS && (!animated || ms - since >= ANIMATED_MS)) {
            return "settled in $ms ms${after()}${if (animated) ", an animation goes on" else ""}"
        }
        if (ms >= LIMIT_MS) throw Refused(TIMED_OUT, "not settled in $ms ms, still waits for ${left(open, seen)}")
        return null
    }

    private fun after() = if (waited.isEmpty()) "" else ", waited for ${waited.joinToString()}"

    private fun open(seen: Seen, moved: Boolean) = listOfNotNull(
        "the server".takeIf { !seen.linked },
        REQUESTS.takeIf { seen.requests.isNotEmpty() },
        "text that moved".takeIf { moved }
    )

    private fun left(open: List<String>, seen: Seen) = open.joinToString {
        if (it == REQUESTS) "$it (${seen.requests.distinct().joinToString()})" else it
    }.ifEmpty { "an animation" }
}

fun settle(): String {
    val start = SystemClock.elapsedRealtime()
    val settle = Settle()
    while (true) {
        val seen = onMain(::look)
        settle.look(SystemClock.elapsedRealtime() - start, seen)?.let { return it }
        Thread.sleep(TICK_MS)
    }
}

private fun look(): Seen {
    val windows = shownWindows()
    return Seen(
        linked = windows.firstNotNullOfOrNull(::hub)?.connected?.value ?: true,
        requests = requests(),
        frame = Recomposer.runningRecomposers.value.any { it.hasPendingWork },
        // An icon can turn without end.
        layout = windows.map { w -> w.marks.filter { it.kind != Kind.Icon } }
    )
}

// Every client of the app shares this dispatcher. These two stay open for as long as the app runs.
private val STREAMS = setOf("/api/events", "/ws")

private fun requests(): List<String> = sharedHttp.dispatcher.run { queuedCalls() + runningCalls() }
    .map { it.request().url.encodedPath }.filter { it !in STREAMS }

internal fun hub(window: ShownWindow): Hub? {
    val context = composeRoots(window.view).firstOrNull()?.view?.context
    val around = generateSequence<Context>(context) { (it as? ContextWrapper)?.baseContext }
    return around.filterIsInstance<MainActivity>().firstOrNull()?.let { ViewModelProvider(it)[Hub::class.java] }
}
