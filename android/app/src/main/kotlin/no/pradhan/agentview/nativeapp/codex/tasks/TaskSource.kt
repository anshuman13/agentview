package no.pradhan.agentview.nativeapp.codex.tasks

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.isSaid
import no.pradhan.agentview.nativeapp.net.protocolJson
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

class SourceLink(val icon: String, val label: String)

private val SOURCES = mapOf(
    "slack" to SourceLink("comment-discussion", "Slack"),
    "linear" to SourceLink("issues", "Linear"),
    "gmail" to SourceLink("mail", "Gmail"),
    "mail" to SourceLink("mail", "Mail"),
    "calendar" to SourceLink("calendar", "Calendar"),
    "meeting" to SourceLink("record", "Meeting"),
    "action" to SourceLink("checklist", "Meeting"),
    "github" to SourceLink("github", "GitHub"),
    "capture" to SourceLink("edit", "You"),
    "job" to SourceLink("history", "Job"),
    "chat" to SourceLink("sparkle", "Chat"),
)

// channelOf, sourceOf and sourceLink of web/src/hub/tasks/taskSource.ts; shared/fixtures/task-source.json holds the
// cases.
fun channelOf(r: Row) = SOURCES[r.source ?: "capture"] ?: SourceLink("circle-small", r.source ?: "")

fun sourceOf(r: Row) = if (isSaid(r)) SourceLink("reply", "You said") else channelOf(r)

// The link to a task's source: a meeting task links to its transcript.
fun sourceLink(r: Row) = sourceOf(r).let { if (!r.meetingId.isNullOrEmpty()) SourceLink(it.icon, "Transcript") else it }

const val LINK_LIMIT = 8
private val URL_RE = Regex("https?://[^\\s<>\"'\\[\\]]+")
private val TRAILING_RE = Regex("[.,;:)]+$")
private val HOST_RE = Regex("^https?://[^/?#]")

// linksIn, linkDomain and linkPath of web/src/hub/ask/data/links.ts; shared/fixtures/links-in.json holds the cases.
fun linksIn(notes: String, limit: Int = LINK_LIMIT) =
    URL_RE.findAll(notes).map {
        it.value.replace(TRAILING_RE, "")
    }.filter { HOST_RE.containsMatchIn(it) }.distinct().take(limit).toList()

fun linkDomain(url: String) = url.toHttpUrlOrNull()?.host?.removePrefix("www.") ?: url

// A longer link path is cut to this many characters.
private const val PATH_MAX = 40

fun linkPath(url: String): String {
    val u = url.toHttpUrlOrNull() ?: return ""
    val query = u.encodedQuery?.ifEmpty { null }?.let { "?$it" } ?: ""
    val path = if (u.encodedPath == "/") "" else u.encodedPath + query
    return if (path.length > PATH_MAX) "${path.take(PATH_MAX)}..." else path
}

// One way to handle a task the hub added from a thread: a one-line label and the exact reply it sends.
class Suggestion(val label: String, val draft: String)

private const val SUGGESTIONS_SHOWN = 3

// The task page's Suggestions from the `solutions` JSON list of {label, draft}; rows without a draft are skipped,
// at most 3; without any, the single `draft` as "Reply".
fun suggestions(solutions: String?, draft: String?): List<Suggestion> {
    val parsed = runCatching {
        protocolJson.parseToJsonElement(solutions ?: "[]").jsonArray.mapNotNull { e ->
            val o = e as? JsonObject ?: return@mapNotNull null
            val text = (o["draft"] as? JsonPrimitive)?.contentOrNull?.trim().orEmpty()
            val label = (o["label"] as? JsonPrimitive)?.contentOrNull?.trim().orEmpty()
            if (text.isEmpty()) null else Suggestion(label.ifEmpty { text }, text)
        }
    }.getOrDefault(emptyList()).take(SUGGESTIONS_SHOWN)
    if (parsed.isNotEmpty()) return parsed
    return draft?.trim()?.takeIf { it.isNotEmpty() }?.let { listOf(Suggestion("Reply", it)) } ?: emptyList()
}
