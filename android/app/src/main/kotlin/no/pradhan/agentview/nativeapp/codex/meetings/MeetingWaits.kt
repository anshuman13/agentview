package no.pradhan.agentview.nativeapp.codex.meetings

import no.pradhan.agentview.nativeapp.codex.HOUR_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.firstName
import no.pradhan.agentview.nativeapp.codex.tasks.taskTitle

// Who waits for what before a meeting: what its people wait for from you, and what you wait for from them.

// person is null when it is not known who of the meeting waits. A tap leads to the task, the meeting or the mail.
class Wait(
    val person: String?,
    val what: String,
    val task: Row? = null,
    val meeting: Row? = null,
    val url: String? = null
) {
    val who get() = person?.let { firstName(displayName(it)) }
    val id get() = task?.key ?: "$who:${normalizeTitle(what)}"
}

class Waits(val fromYou: List<Wait>, val fromThem: List<Wait>)

fun waitsOf(m: Row, meetings: List<Row>, items: List<Row>, briefs: List<Row>, now: Long): Waits {
    val people = peopleOf(m)
    val prior = priorWith(m, meetings, items)
    val open = prior.flatMap { it.open }
    val (handed, own) = open.partition { !it.str("assignee").isNullOrBlank() }
    val tracked = trackedWaits(m, people, items, briefs, now)
    // A task that says you wait for somebody is not one they wait for.
    val yours = tracked.mapNotNull { it.task?.key }.toSet()
    val asked = people.flatMap { p ->
        val inbox = personInbox(p, items, emptyList(), emptyList())
        (inbox.asks + inbox.promises).map { Wait(p, taskTitle(it), it) }
    }
    val owed = own.map { Wait(people.singleOrNull(), taskTitle(it), it) }
    val promised = prior.flatMap { p ->
        othersOf(p.meeting).filter { o -> people.any { sameName(it, o.who) } }
            .map { Wait(it.who, it.what, meeting = p.meeting) }
    }
    return Waits(
        (asked + owed).distinctBy { it.id }.filter { it.id !in yours },
        (promised + handed.map { Wait(it.str("assignee"), taskTitle(it), it) } + tracked).distinctBy { it.id }
    )
}

// The open tasks "Waiting on Grace" and the mail without an answer, for the people of the meeting.
private fun trackedWaits(m: Row, people: List<String>, items: List<Row>, briefs: List<Row>, now: Long): List<Wait> {
    val tasks = items.associateBy { it.key }
    return waitingByPerson(items, briefs, m.profile, now).flatMap { g ->
        val person = people.firstOrNull { isPerson(g.name, it) } ?: return@flatMap emptyList()
        g.rows.map { Wait(person, it.title, tasks[it.key], url = it.url) }
    }
}

// A task often says only the first name.
private fun isPerson(name: String, guest: String) =
    sameName(name, guest) || firstName(displayName(guest)).equals(name.trim(), ignoreCase = true)

private fun oneName(rows: List<Wait>) = rows.map { it.who }.distinct().singleOrNull()

fun fromYouTitle(rows: List<Wait>) = oneName(rows)?.let { "$it waits for" } ?: "Others wait for"

fun fromThemTitle(rows: List<Wait>) = oneName(rows)?.let { "You wait for $it" } ?: "You wait for"

// The name on a wait's row, when the heading does not say it.
fun waitLine(w: Wait, rows: List<Wait>): String? = if (oneName(rows) == null) w.who else null

// The one line of the card: what they wait for from you goes before what you wait for.
fun cardWait(w: Waits): String? {
    val yours = w.fromYou.firstOrNull()
    val theirs = w.fromThem.firstOrNull()
    return when {
        yours != null -> "${fromYouTitle(listOf(yours))}: ${yours.what}"
        theirs != null -> "${fromThemTitle(listOf(theirs))}: ${theirs.what}"
        else -> null
    }
}

// The hub records a calendar meeting with other people. It can from an hour before the start until the end.
private fun recordsSoon(m: Row, now: Long): Boolean {
    val start = m.startsAt ?: return false
    return m.id.startsWith("cal:") && !isSolo(m) && now in (start - HOUR_MS) until (m.endsAt ?: start)
}

// The room whose microphone the page asks about, null when it does not ask: only while recording is possible in the
// next hour, not answered yet, and in a room this meeting or an earlier one of its series was recorded in.
fun roomToAsk(m: Row, meetings: List<Row>, now: Long): String? =
    if (m.long("room_me") != null || !recordsSoon(m, now)) {
        null
    } else {
        (listOf(m) + seriesOf(meetings, m)).firstNotNullOfOrNull { it.str("room")?.ifBlank { null } }
    }

// Once it is over the answer is in the More menu, and reads the transcript again.
fun roomLeftOpen(m: Row, now: Long): Boolean =
    m.long("room_me") == null && !m.str("room").isNullOrBlank() && (m.endsAt ?: m.startsAt ?: 0L) <= now
