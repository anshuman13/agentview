package no.pradhan.agentview.nativeapp.codex.tasks

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.isSaid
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
