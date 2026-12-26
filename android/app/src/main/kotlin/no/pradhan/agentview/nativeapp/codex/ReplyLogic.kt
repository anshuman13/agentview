package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.overview.shortPerson
import no.pradhan.agentview.nativeapp.codex.same.missedLine
import no.pradhan.agentview.nativeapp.codex.tasks.tagList
import no.pradhan.agentview.nativeapp.codex.thread.LastDone
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.Writes
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.loadErrorText
import java.time.Instant
import java.time.format.DateTimeFormatter

internal const val NOT_SENT = "Reply not sent"
private const val NOT_ASKED = "Question not sent"

fun isSaid(r: Row) = r.id.startsWith("said:")

data class Check(val done: Boolean, val label: String)

private val CHECK_RE = Regex("^\\s*[-*] \\[([ xX])\\](.*)$", RegexOption.MULTILINE)

// The checklist lines of a text.
fun checkItems(
    text: String?
): List<Check> = CHECK_RE.findAll(
    text ?: ""
).map { Check(it.groupValues[1].lowercase() == "x", it.groupValues[2].trim()) }.toList()

fun toggleCheck(text: String, n: Int): String {
    var i = 0
    return CHECK_RE.replace(text) { m ->
        val box = m.groupValues[1]
        if (i++ == n) m.value.replaceFirst("[$box]", if (box.lowercase() == "x") "[ ]" else "[x]") else m.value
    }
}

fun addCheck(text: String, label: String): String {
    val line = label.trim()
    if (line.isEmpty()) return text
    val lines = text.split("\n").toMutableList()
    val last = lines.indexOfLast { CHECK_RE.containsMatchIn(it) }
    if (last < 0) return "$text${if (text.isNotEmpty() && !text.endsWith("\n")) "\n" else ""}- [ ] $line"
    lines.add(last + 1, "- [ ] $line")
    return lines.joinToString("\n")
}

// Where a reply without a draft is written: the hub posts to a Slack thread, a mail is answered in its own app.
enum class ReplyPlace { Here, Thread, None }

fun replyPlace(r: Row) = when {
    safeHref(r.sourceUrl) == null -> ReplyPlace.None
    r.source == "slack" && (r.status == "open" || r.status == "suggested") -> ReplyPlace.Here
    else -> ReplyPlace.Thread
}

// Only you can decide, so the hub's draft assumes the most likely answer.
fun decides(r: Row) = "needs-you" in tagList(r.tags)

@Serializable class SentReply(val status: String = "", val url: String? = null, val at: Long? = null)

// Why a call failed, and when a usage limit ends.
fun errorLine(e: Throwable, fallback: String, now: Long) =
    untilLine(e.message?.ifEmpty { null }?.let(::loadErrorText) ?: fallback, (e as? ApiError)?.until, now)

fun sentMessage(status: String) = when (status) {
    "answered" -> "Not sent: the thread already has an answer"
    "changed" -> "Not sent: the thread changed since the draft"
    "sent" -> "Reply sent"
    else -> NOT_SENT
}

// The hub calls Mordin needs; Api implements them and tests fake them.
interface AssistantRemote {
    suspend fun autopilot(patch: String?): String

    // Leave it out: the reply that could not be sent is not tried again.
    suspend fun leaveReply(id: String): String
    suspend fun replyHistory(who: String): String
    suspend fun sendReply(id: String, edited: Boolean, text: String?): String

    // Sends the question of the row's ask_first; text is the reply that then says so.
    suspend fun askFirst(id: String, text: String): String
    suspend fun sendMail(profile: String, id: String, text: String): String
    suspend fun skipAsk(id: String)
}

// Sending goes through Writes, so a read-only run refuses it with a notice.
// thread says over its next card what became of a reply, while it is on screen.
class ReplyOps internal constructor(
    private val remote: AssistantRemote,
    private val writes: Writes,
    private val store: CodexStore,
    private val snack: (String, (() -> Unit)?) -> Unit,
    private val thread: LastDone? = null
) {
    fun allowed() = writes.allowed()

    // Posts at once, so only ReplyEdit.send calls it, after a tap on Send and the wait for Undo. A mail is answered
    // from the account of its profile. done gets the hub's answer, or why it failed, before the sync closes the task.
    // The text goes with the request, so an edit made a moment ago is what gets posted before it has synced.
    // quiet: one of a group, whose page says who got it and missed() who did not.
    fun send(
        row: Row,
        text: String,
        edited: Boolean,
        quiet: Boolean = false,
        done: (SentReply?, String?) -> Unit = { _, _ -> }
    ) = post(row, NOT_SENT, { r ->
        done(r, null)
        store.sync()
        if (quiet) return@post
        // The thread shows a reply that went out over the next card.
        val shown = thread?.open == true && (r.status == "sent" || thread.wrong(sentMessage(r.status), row))
        if (!shown) snack(sentMessage(r.status), null)
    }, { done(null, it) }, quiet) {
        if (row.source == GMAIL) {
            remote.sendMail(row.profile, row.id, text.trim())
        } else {
            remote.sendReply(row.id, edited, text.trim())
        }
    }

    // Those of a group who did not get its reply, said once for all of them.
    internal fun missed(rows: List<Row>) {
        if (thread?.missed(rows) != true) snack(missedLine(rows.map(::shortPerson)), null)
    }

    internal fun forgetWrong() = thread?.forgetWrong()

    // The changed reply is here before the card shows its buttons again.
    fun askFirst(row: Row, text: String, done: (SentReply?, String?) -> Unit) =
        post(row, NOT_ASKED, { r ->
            store.sync()
            done(r, null)
        }, { done(null, it) }) {
            remote.askFirst(row.id, text.trim())
        }

    private fun post(
        row: Row,
        fallback: String,
        went: suspend (SentReply) -> Unit,
        failed: (String?) -> Unit,
        quiet: Boolean = false,
        call: suspend () -> String
    ) {
        var answer: SentReply? = null
        var failure: String? = null
        writes.run(fallback, {
            try {
                check(canReply(store.current(row))) { "Not sent, this was closed meanwhile" }
                val r = protocolJson.decodeFromString(SentReply.serializer(), call())
                answer = r
                went(r)
            } catch (e: Exception) {
                val why = errorLine(e, fallback, System.currentTimeMillis())
                failure = why
                if (!quiet && thread?.wrong(why, row) != true) throw e
            }
        }) { if (answer == null) failed(failure) }
    }

    fun skip(row: Row, done: (Boolean) -> Unit = {}) {
        writes.run("Skip failed", {
            remote.skipAsk(row.id)
            store.sync()
            snack("Skipped, no reply sent", null)
        }, done)
    }
}

fun ymd(t: Long): String = DateTimeFormatter.ISO_LOCAL_DATE.format(Instant.ofEpochMilli(t).atZone(codexZone))
