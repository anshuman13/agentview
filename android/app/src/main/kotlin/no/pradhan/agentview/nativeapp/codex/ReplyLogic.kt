package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.tasks.tagList
import no.pradhan.agentview.nativeapp.net.Writes
import no.pradhan.agentview.nativeapp.net.protocolJson
import java.time.Instant
import java.time.format.DateTimeFormatter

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

// Only you can decide, so the hub drafted a holding note instead of an answer.
fun decides(r: Row) = "needs-you" in tagList(r.tags)

@Serializable class SentReply(val status: String = "", val url: String? = null)

fun sentMessage(status: String) = when (status) {
    "answered" -> "Not sent: someone already answered in the thread"
    "changed" -> "Not sent: the thread changed since the draft"
    else -> "Reply sent"
}

// The hub calls Mordin needs; Api implements them and tests fake them.
interface AssistantRemote {
    suspend fun autopilot(patch: String?): String
    suspend fun replyHistory(who: String): String
    suspend fun sendReply(id: String, edited: Boolean, text: String?): String
    suspend fun skipAsk(id: String)
}

// Sending goes through Writes, so a read-only run refuses it with a notice.
class ReplyOps(
    private val remote: AssistantRemote,
    private val writes: Writes,
    private val store: CodexStore,
    private val snack: (String, (() -> Unit)?) -> Unit,
) {
    // The text goes with the request, so an edit made a moment ago is what gets posted before it has synced.
    fun send(row: Row, text: String, edited: Boolean, done: (Boolean, String?) -> Unit = { _, _ -> }) {
        var failure: String? = null
        writes.run("Reply not sent", {
            try {
                val r = protocolJson.decodeFromString(
                    SentReply.serializer(),
                    remote.sendReply(row.id, edited, text.trim())
                )
                store.sync()
                snack(sentMessage(r.status), null)
            } catch (e: Exception) {
                failure = e.message ?: "Reply not sent"
                throw e
            }
        }) { ok -> done(ok, failure) }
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
