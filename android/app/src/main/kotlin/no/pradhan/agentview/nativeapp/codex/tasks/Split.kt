package no.pradhan.agentview.nativeapp.codex.tasks

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.liveRows
import no.pradhan.agentview.nativeapp.codex.meetingTitle

private val NOT_WORD = Regex("[^\\p{L}\\p{N}'-]+")

// Whether title already says who person is, by the first name.
internal fun namesPerson(title: String, person: String) = person.substringBefore(' ') in title.split(NOT_WORD)

// The meeting's title when the meeting is known, "Slack · <person>" for a Slack task,
// where the person is people up to the first " · "; otherwise "".
// said is the task's title: a person it names stands there only.
fun taskOrigin(
    meeting: String?,
    source: String?,
    people: String?,
    said: String = "",
    meetingTitle: (String) -> String?
): String {
    if (meeting != null) meetingTitle(meeting)?.trim()?.takeIf { it.isNotEmpty() }?.let { return it }
    val person = if (source == "slack") (people ?: "").split(" · ")[0].trim() else ""
    return when {
        person.isEmpty() -> ""
        namesPerson(said, person) -> "Slack"
        else -> "Slack · $person"
    }
}

// Live meeting titles by profile:id.
fun meetingTitles(meetings: List<Row>): (String) -> String? {
    val byKey = liveRows(meetings).associate { it.key to meetingTitle(it) }
    return { byKey[it] }
}

fun matchesProfile(profile: String?, r: Row) = profile == null || r.profile == profile

private const val RANK_LAST = 1_000_000_000_000_000L

fun tagList(tags: String?) = (tags ?: "").split(Regex("\\s+")).filter { it.isNotEmpty() }

// Due time, undated last, then rank.
val byDue = compareBy<Row> { it.at ?: Long.MAX_VALUE }.thenBy { it.rank ?: RANK_LAST }

fun isRepeat(text: String?) = text != null && Regex("^\\s*Repeats:").containsMatchIn(text)

fun firstLine(text: String?) = text?.lineSequence()?.firstOrNull { it.isNotBlank() }?.trim() ?: ""
