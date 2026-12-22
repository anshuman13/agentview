package no.pradhan.agentview.nativeapp.chat

import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.agoShort
import no.pradhan.agentview.nativeapp.ui.isoMillis

@Serializable
data class MessageHit(
    val sessionId: String,
    val role: String,
    val text: String,
    val at: String = "",
    val title: String = "",
    val cwd: String = "",
    val parentId: String? = null
)

fun messageQuery(filter: String): String? = filter.trim().takeIf { it.length >= MIN_QUERY_CHARS }

fun messageMeta(h: MessageHit, now: Long): String =
    listOf(
        h.title.ifBlank {
            UNTITLED
        },
        if (h.role == "user") "You" else "Agent",
        agoShort(isoMillis(h.at), now)
    ).filter {
        it.isNotEmpty()
    }.joinToString(" · ")

private val HIT_LINK = Regex("!?\\[([^\\]]*)]\\([^)]*\\)")
private val HIT_LEAD = Regex("(?m)^\\s*(?:#{1,6}|>|[-*+]|\\d+\\.)\\s+")

// Code marks, bold, struck and italic pairs. A lone * or _ stays: it is a wildcard or part of a name.
private val HIT_MARKS = Regex("`+|\\*\\*|__|~~|(?<!\\S)[*_](?=\\S[^*_]*[*_])|(?<=\\S)[*_](?=[\\s.,;:!?)]|$)")

// A found message without its Markdown marks, on one line.
fun hitText(text: String) = text.replace(HIT_LINK, "$1").replace(HIT_LEAD, "").replace(HIT_MARKS, "")
    .replace(Regex("\\s+"), " ").trim()

fun boldMatches(text: String, query: String): AnnotatedString = buildAnnotatedString {
    append(text)
    val low = text.lowercase()
    query.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }.forEach { w ->
        var i = low.indexOf(w)
        while (i >= 0) {
            addStyle(SpanStyle(fontWeight = FontWeight.Bold), i, i + w.length)
            i = low.indexOf(w, i + w.length)
        }
    }
}

private const val MIN_QUERY_CHARS = 3
