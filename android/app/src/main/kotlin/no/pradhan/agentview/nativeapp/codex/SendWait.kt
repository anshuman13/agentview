package no.pradhan.agentview.nativeapp.codex

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import no.pradhan.agentview.nativeapp.codex.overview.shortPerson
import no.pradhan.agentview.nativeapp.codex.same.SameDesk
import no.pradhan.agentview.nativeapp.codex.thread.DraftChange
import no.pradhan.agentview.nativeapp.codex.thread.LastDone
import no.pradhan.agentview.nativeapp.net.KeyValue
import no.pradhan.agentview.nativeapp.ui.plural

const val UNDO_SECONDS = 5
private const val SECOND_MS = 1_000L
private const val WAITING = "reply.waiting"
private const val AT_ONCE = 4

// Android can stop an app in the background for hours; a wait that ends this much too late sends nothing.
private const val LATE_MS = 5_000L

// Where a reply is after a tap on Send.
sealed interface Sending {
    // left is in seconds; Undo still stops it.
    data class Waits(val left: Int) : Sending

    data object Posts : Sending

    data class Sent(val row: Row, val at: Long, val url: String?) : Sending

    data class Failed(val why: String) : Sending
}

// The seconds between a tap on Send and the reply going out. It lives as long as the app does and no longer, so a reply
// whose wait was cut off is never sent, and every page that shows the reply shows the same wait.
// kv remembers who a waiting reply is for, so the next start can say that it did not go out.
class SendWait(
    private val scope: CoroutineScope,
    private val kv: KeyValue? = null,
    private val now: () -> Long = System::currentTimeMillis
) {
    private val steps = mutableStateMapOf<String, Sending>()
    private val waits = HashMap<String, Job>()
    private val questions = mutableStateMapOf<String, AskFirst>()

    private val people = LinkedHashMap<String, String>()

    // What the last run of the app did not send because it was closed during the wait. Said once.
    fun cutOff(): String? {
        val who = kv?.get(WAITING)?.ifEmpty { null } ?: return null
        kv.put(WAITING, null)
        return "Not sent, the app was closed: $who"
    }

    private fun remember(key: String, who: String?) {
        if (who == null) people.remove(key) else people[key] = who
        kv?.put(WAITING, people.values.distinct().joinToString(" and ").ifEmpty { null })
    }

    // The last reply that went out, for its card in the thread.
    var sent by mutableStateOf<Sending.Sent?>(null)
        private set

    // Those that get one reply together. Their card is away while it goes out.
    private var together by mutableStateOf(emptySet<String>())
    val leaving get() = together.filterTo(HashSet()) { steps[it] !is Sending.Failed }

    // The replies on their way out, each from its own card.
    val held get() = steps.filterValues { it is Sending.Waits || it == Sending.Posts }.keys - together

    // One post is a run of its own on the hub, so of many only a few go at once.
    private val gate = Semaphore(AT_ONCE)

    fun of(key: String): Sending? = steps[key]

    // The question that goes out for this reply, when it is not the reply itself.
    fun asking(key: String): AskFirst? = questions[key]

    fun start(row: Row, question: AskFirst? = null, post: (done: (SentReply?, String?) -> Unit) -> Unit) {
        val key = row.key
        if (steps[key] != null && steps[key] !is Sending.Failed) return
        steps[key] = Sending.Waits(UNDO_SECONDS)
        if (question == null) questions.remove(key) else questions[key] = question
        remember(key, question?.let { "your question to ${it.who}" } ?: "your reply to ${shortPerson(row)}")
        waits[key] = scope.launch {
            val from = now()
            for (left in UNDO_SECONDS downTo 1) {
                steps[key] = Sending.Waits(left)
                delay(SECOND_MS)
            }
            remember(key, null)
            if (now() - from > UNDO_SECONDS * SECOND_MS + LATE_MS) {
                steps[key] = Sending.Failed("Not sent, the app was in the background")
            } else {
                steps[key] = Sending.Posts
                gate.acquire()
                post { reply, why ->
                    gate.release()
                    settle(row, reply, why)
                }
            }
        }
    }

    fun startAll(rows: List<Row>, post: (Row, done: (SentReply?, String?) -> Unit) -> Unit) {
        together = together + rows.map { it.key }
        rows.forEach { row -> start(row) { done -> post(row, done) } }
    }

    fun undo(key: String) {
        if (steps[key] !is Sending.Waits) return
        together = together - key
        waits.remove(key)?.cancel()
        remember(key, null)
        steps.remove(key)
    }

    fun forget(key: String) {
        if (steps[key] is Sending.Failed) steps.remove(key)
    }

    private fun settle(row: Row, reply: SentReply?, why: String?) {
        when (reply?.status) {
            null -> steps[row.key] = Sending.Failed(why ?: NOT_SENT)
            "changed" -> steps[row.key] = Sending.Failed(sentMessage(reply.status))
            "answered", "asked" -> steps.remove(row.key)
            "sent" -> {
                val done = Sending.Sent(row, reply.at ?: now(), reply.url ?: row.sourceUrl)
                if (row.key !in together) sent = done
                steps[row.key] = done
                // By then the hub has closed the task; a new question in the same thread opens it again.
                scope.launch {
                    delay(MINUTE_MS)
                    if (steps[row.key] === done) steps.remove(row.key)
                }
            }
            // Nothing says that it went out.
            else -> steps[row.key] = Sending.Failed(NOT_SENT)
        }
    }
}

// What happens to drafted replies, shared by every page that shows one.
internal class ReplyDesk(val wait: SendWait, val change: DraftChange) {
    val same = SameDesk(wait)
    val last = LastDone()
}

fun sendingTitle(step: Sending, row: Row) =
    if (step is Sending.Sent) "Sent to ${shortPerson(row)}" else "Sending to ${shortPerson(row)}"

fun sendingLine(step: Sending) = when (step) {
    is Sending.Waits -> "Goes out in ${plural(step.left, "second")}"
    Sending.Posts -> "Sending…"
    is Sending.Sent -> clock(step.at)
    is Sending.Failed -> step.why
}
