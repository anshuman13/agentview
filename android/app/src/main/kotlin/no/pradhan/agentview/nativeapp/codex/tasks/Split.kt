package no.pradhan.agentview.nativeapp.codex.tasks

import no.pradhan.agentview.nativeapp.codex.NOON
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.dayEnd
import no.pradhan.agentview.nativeapp.codex.dayPlus
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.hourOf
import no.pradhan.agentview.nativeapp.codex.isAutoDone
import no.pradhan.agentview.nativeapp.codex.liveRows
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.search.overdue
import no.pradhan.agentview.nativeapp.codex.wasUnassigned

private val NOT_WORD = Regex("[^\\p{L}\\p{N}'-]+")

// Whether title already says who person is, by the first name.
internal fun namesPerson(title: String, person: String) = person.substringBefore(' ') in title.split(NOT_WORD)

// The open tasks by when they are due, and the item helpers around them.
class Split(
    val overdue: List<Row>,
    val today: List<Row>,
    val later: List<Row>,
    val review: List<Row>,
    val notes: List<Row>,
    val doneToday: List<Row>,
)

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

fun hasOpenTasks(items: List<Row>, profile: String?) = items.any {
    !it.deleted && it.status == "open" && it.source != "calendar" && matchesProfile(profile, it)
}

fun split(items: List<Row>, profile: String?, now: Long): Split {
    val today = dayStart(now)
    val open = ArrayList<Row>()
    val review = ArrayList<Row>()
    val notes = ArrayList<Row>()
    val done = ArrayList<Row>()
    for (r in items) {
        if (r.deleted || !matchesProfile(profile, r)) continue
        when (r.status) {
            "open" -> if (r.source != "calendar") open.add(r)
            "suggested" -> review.add(r)
            "note" -> notes.add(r)
            "done" -> if (r.statusTime >= today) done.add(r)
            "dismissed" ->
                if (isAutoDone(r.str("tags")) && !wasUnassigned(r.str("tags")) && r.statusTime >= today) done.add(r)
        }
    }
    open.sortWith(compareBy<Row> { it.at ?: 0L }.thenBy { it.updatedAt })
    return Split(
        overdue = open.filter { it.at != null && it.at!! < today },
        today = open.filter { it.at == null || (it.at!! >= today && it.at!! <= now) },
        later = open.filter { (it.at ?: 0L) > now },
        review = review.sortedByDescending { it.statusTime },
        notes = notes.sortedByDescending { it.updatedAt },
        doneToday = done.sortedByDescending { it.statusTime },
    )
}

const val UPCOMING_DAYS = 7
private const val RANK_LAST = 1_000_000_000_000_000L
private const val AFTERNOON_END = 17
private const val EVENING_PART = 3

fun ranked(rows: List<Row>) = rows.sortedWith(
    compareBy<Row> {
        it.rank ?: RANK_LAST
    }.thenBy { it.at ?: 0L }
)

fun partOf(r: Row): Int {
    val at = r.at ?: return 0
    val h = hourOf(at)
    return if (h < NOON) 1 else if (h < AFTERNOON_END) 2 else EVENING_PART
}

fun dueToday(s: Split, now: Long) = s.today + s.later.filter { it.at!! < dayEnd(now) }

// The day group of a due time: "nodate" without a due, "overdue" before today, "today", the day start for
// the next 7 days, then "later".
fun taskDay(at: Long?, now: Long): String = when {
    at == null -> "nodate"
    at < dayStart(now) -> "overdue"
    at < dayEnd(now) -> "today"
    at >= dayPlus(now, (UPCOMING_DAYS + 1).toLong()) -> "later"
    else -> dayStart(at).toString()
}

fun tagList(tags: String?) = (tags ?: "").split(Regex("\\s+")).filter { it.isNotEmpty() }

// Due time, undated last, then rank.
val byDue = compareBy<Row> { it.at ?: Long.MAX_VALUE }.thenBy { it.rank ?: RANK_LAST }

fun isRepeat(text: String?) = text != null && Regex("^\\s*Repeats:").containsMatchIn(text)

fun firstLine(text: String?) = text?.lineSequence()?.firstOrNull { it.isNotBlank() }?.trim() ?: ""
