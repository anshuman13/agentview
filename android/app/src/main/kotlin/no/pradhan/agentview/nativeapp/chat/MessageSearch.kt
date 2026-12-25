package no.pradhan.agentview.nativeapp.chat

import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import kotlinx.serialization.Serializable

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
