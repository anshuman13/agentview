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

// Searching every chat's prompts and replies starts at 3 characters.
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

// The hit text with each word of the query in bold, ignoring case.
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
