package no.pradhan.agentview.nativeapp.net

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.Call
import okhttp3.Request
import okio.BufferedSource
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

val BACKOFF_SECONDS = listOf(1, 2, 4, 8, 15)
fun backoffMs(attempt: Int, random: () -> Double = Math::random): Long {
    val base = BACKOFF_SECONDS[minOf(attempt, BACKOFF_SECONDS.lastIndex)] * MS_PER_SECOND
    return (base * (1 + (random() * 2 - 1) * JITTER)).toLong()
}

// Feeds SSE lines to `onData`: `data:` lines of an unnamed event; named events such as ping only mark the link as
// alive.
// An event's id is reported at its blank line, so a drop mid-event leaves the last applied id.
class SseParser(private val onId: (String) -> Unit, private val onData: (String) -> Unit) {
    private val data = StringBuilder()
    private var named = false
    private var id: String? = null

    fun line(l: String) {
        when {
            l.isEmpty() -> {
                if (data.isNotEmpty() && !named) onData(data.toString())
                id?.let(onId)
                data.clear()
                named = false
                id = null
            }
            l.startsWith("id:") -> id = l.substring("id:".length).trim()
            l.startsWith("event:") -> named = true
            l.startsWith("data:") -> {
                if (data.isNotEmpty()) data.append('\n')
                data.append(l.substring("data:".length).removePrefix(" "))
            }
        }
    }
}

// Passes on link changes from the current connection loop only: a loop cancelled by a restart still runs
// its drop path after the new loop is up, and that late "down" would leave the app marked offline.
class StreamLink(private val onConnected: (Boolean) -> Unit) {
    private var gen = 0

    @Synchronized fun next(): Int = ++gen

    @Synchronized fun report(g: Int, up: Boolean) { if (g == gen) onConnected(up) }

    @Synchronized fun stop() {
        gen++
        onConnected(false)
    }
}

// GET /api/events with 1, 2, 4, 8, 15 s backoff (20% jitter) after a drop; resumes from the last event id.
class EventStream(
    private val scope: CoroutineScope,
    private val url: (lastId: String) -> String,
    onConnected: (Boolean) -> Unit,
    private val onData: (String) -> Unit,
) {
    private val http = sharedHttp.newBuilder().readTimeout(READ_TIMEOUT_S, TimeUnit.SECONDS).build()
    private var job: Job? = null

    @Volatile private var call: Call? = null

    // Of the last event that was handled whole.
    @Volatile var lastId = ""
        private set

    @Volatile var lastSeen = 0L

    // How many threads wait for the next line: a loop cancelled by a restart can still hold one beside the new loop's.
    private val reading = AtomicInteger()
    val waiting: Int get() = reading.get()
    private val link = StreamLink(onConnected)

    @Synchronized fun start() {
        cancel()
        val g = link.next()
        job = scope.launch(Dispatchers.IO) {
            var attempt = 0
            while (isActive) {
                try {
                    val request = Request.Builder().url(url(lastId)).header("accept", "text/event-stream").build()
                    val c = http.newCall(request)
                    call = c
                    c.execute().use { r ->
                        if (!r.isSuccessful) error("status ${r.code}")
                        attempt = 0
                        link.report(g, true)
                        val parser = SseParser({ lastId = it }, onData)
                        val src = r.body.source()
                        while (isActive) {
                            val line = next(src) ?: break
                            lastSeen = System.currentTimeMillis()
                            parser.line(line)
                        }
                    }
                } catch (_: Exception) {
                }
                link.report(g, false)
                if (!isActive) break
                delay(backoffMs(attempt++))
            }
        }
    }

    private fun next(src: BufferedSource): String? {
        reading.incrementAndGet()
        try {
            return src.readUtf8Line()
        } finally {
            reading.decrementAndGet()
        }
    }

    @Synchronized fun stop() {
        cancel()
        link.stop()
    }

    private fun cancel() {
        job?.cancel()
        call?.cancel()
        job = null
    }

    fun resetResume() { lastId = "" }
}

private const val READ_TIMEOUT_S = 45L
private const val MS_PER_SECOND = 1000L
private const val JITTER = 0.2
