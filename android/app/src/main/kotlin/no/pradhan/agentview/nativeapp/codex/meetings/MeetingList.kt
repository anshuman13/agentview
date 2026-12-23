package no.pradhan.agentview.nativeapp.codex.meetings

import no.pradhan.agentview.nativeapp.codex.DAYS_PER_WEEK
import no.pradhan.agentview.nativeapp.codex.HOUR_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.dayPlus
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.daysFrom
import no.pradhan.agentview.nativeapp.codex.liveRows
import no.pradhan.agentview.nativeapp.codex.overview.allDay
import no.pradhan.agentview.nativeapp.codex.overview.soonLine
import no.pradhan.agentview.nativeapp.codex.thread.decisionsOf
import no.pradhan.agentview.nativeapp.codex.uniqueEvents
import no.pradhan.agentview.nativeapp.codex.weekdayDate
import no.pradhan.agentview.nativeapp.ui.plural
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.Locale

// What the phone's Meetings page shows and in what order: the meeting that is on or comes next, the others of this week
// by day. The filter shows the ones that are over, by day with the newest first, or what is open from all of them.

const val COMING_ROWS = 7
const val EARLIER_ROWS = 6

enum class MeetingShow(val label: String) {
    Coming("Coming up"),
    Earlier("Earlier"),
    Questions("Open questions"),
    Decisions("Decisions"),
    People("People you wait for")
}

class MeetingDay(val label: String, val rows: List<FoldEntry<Row>>)

class MeetingList(
    val card: Row?,
    val days: List<MeetingDay>,
    val earlier: List<MeetingDay>,
    private val says: MeetingSays
) {
    // How many of today's are over, which only the filter would show.
    fun overToday(now: Long) = earlier.firstOrNull()?.rows.orEmpty().sumOf { e ->
        val rows = if (e is FoldEntry.Fold) e.rows else listOf((e as FoldEntry.One).m)
        rows.count { daysFrom(it.startsAt ?: 0L, now) == 0L }
    }

    val coming get() = card != null || days.isNotEmpty()
    val empty get() = !coming && earlier.isEmpty()

    fun comingLine(m: Row) = says.coming(m)

    fun earlierLine(m: Row) = says.earlier(m)
}

// The card is the first meeting that has not ended, on or not, so of two at once the one that began first. An all-day
// event and a focus block are only rows.
fun meetingList(meetings: List<Row>, items: List<Row>, now: Long): MeetingList {
    val dated = uniqueEvents(liveRows(meetings).filter { it.startsAt != null }.sortedBy { it.startsAt })
    val (over, ahead) = dated.partition { (it.endsAt ?: startOf(it)) <= now }
    val card = ahead.firstOrNull { !isBlock(it) && !allDay(it) }
    val says = MeetingSays(meetings, items, now)
    val today = dayStart(now)
    val end = dayPlus(today, DAYS_PER_WEEK.toLong() + 1)
    fun byDay(rows: List<Row>, dayOf: (Row) -> Long) = rows.groupBy(dayOf)
        .map { (day, of) -> MeetingDay(dayTitle(day, of, now), foldMeetings(of, says::facts)) }
    // What began on an earlier day and still runs is a row of today.
    val days = byDay(ahead.filter { it !== card && startOf(it) < end }) { maxOf(dayStart(startOf(it)), today) }
    return MeetingList(card, days, byDay(over.reversed()) { dayStart(startOf(it)) }, says)
}

// One decision of a meeting that is over.
class Decided(val meeting: Row, val at: Int, val text: String) {
    val key get() = "${meeting.key}:$at"
}

// Every decision, the newest meeting first.
fun allDecisions(meetings: List<Row>, now: Long): List<Decided> =
    uniqueEvents(liveRows(meetings).filter { startOf(it) in 1..now }.sortedByDescending(::startOf))
        .flatMap { m -> decisionsOf(m).mapIndexed { i, text -> Decided(m, i, text) } }

private fun startOf(m: Row) = m.startsAt ?: 0L

private fun dayTitle(day: Long, rows: List<Row>, now: Long) = when (daysFrom(day, now)) {
    0L -> if (rows.any { startOf(it) <= now }) "Today" else "Later today"
    1L -> "Tomorrow"
    -1L -> "Yesterday"
    else -> longDay(day)
}

// The first rows of these days; a day without a row left has no heading.
fun firstDays(days: List<MeetingDay>, limit: Int): List<MeetingDay> {
    var left = limit
    return days.mapNotNull { d ->
        val rows = d.rows.take(left)
        left -= rows.size
        if (rows.isEmpty()) null else MeetingDay(d.label, rows)
    }
}

// The one thing the muted line of a meeting's row says.
class MeetingSays(meetings: List<Row>, items: List<Row>, private val now: Long) {
    private val actions = items.groupBy { it.profile to it.meetingId }
    private val series = inSeries(meetings)
    private val cadences by lazy {
        meetings.filter { it.key in series }.groupBy(::seriesKeyOf).mapValues { cadenceOf(it.value) }
    }

    private fun actionsOf(m: Row) = actions[m.profile to m.id].orEmpty()

    fun facts(m: Row) = foldFactsOf(m, actionsOf(m), series, now)

    fun coming(m: Row): String? = when {
        allDay(m) -> "All day"
        isLive(m, now) -> soonLine(m, now)
        hasNotes(m) -> HAS_NOTES
        else -> usual(m)
    }

    fun earlier(m: Row): String? {
        val count = actionCount(actionsOf(m), m)
        val open = count.total - count.done + count.review
        return when {
            open > 0 -> "${plural(open, "action")} for you"
            !m.str("summary").isNullOrBlank() -> "Has a summary"
            hasNotes(m) -> HAS_NOTES
            else -> usual(m)
        }
    }

    private fun usual(m: Row) = cadences[seriesKeyOf(m)]?.takeIf { m.key in series } ?: peopleCount(m)
}

private const val HAS_NOTES = "You have notes"

private fun peopleCount(m: Row) = peopleOf(m).size.takeIf { it > 0 }?.let { plural(it, "person", "people") }

fun dayWord(m: Row, now: Long): String = dayWord(startOf(m), now)

fun dayWord(at: Long, now: Long): String = when (daysFrom(at, now)) {
    0L -> "Today"
    1L -> "Tomorrow"
    -1L -> "Yesterday"
    else -> weekdayDate(at)
}

// The same after another word: "Weekly sync · yesterday".
fun dayInLine(at: Long, now: Long): String =
    dayWord(at, now).let { if (daysFrom(at, now) in -1L..1L) it.lowercase() else it }

private val LONG_DAY = DateTimeFormatter.ofPattern("EEE d MMMM", Locale.ENGLISH)

private fun longDay(t: Long): String = LONG_DAY.format(Instant.ofEpochMilli(t).atZone(codexZone))

// When a meeting that has not ended is: "Now, until 22:35", "In 12 min, until 17:00", "Tomorrow 09:15 to 09:30".
fun aheadTime(m: Row, now: Long): String {
    val start = startOf(m)
    val day = when (daysFrom(start, now)) {
        0L -> "Today"
        1L -> "Tomorrow"
        else -> longDay(start)
    }
    return when {
        allDay(m) -> "$day, all day"
        start - now < HOUR_MS -> soonLine(m, now)
        else -> "$day ${clock(start)}${m.endsAt?.let { " to ${clock(it)}" }.orEmpty()}"
    }
}

// The line under a coming meeting's title: when, and the room.
fun aheadLine(m: Row, now: Long): String =
    listOfNotNull(aheadTime(m, now), m.str("room")?.ifBlank { null }).joinToString(" · ")

// Where Join leads; an event without other people or a call has none.
fun joinLink(m: Row): String? = if (isEvent(m)) null else safeHref(m.str("calendar_url"))

// The meetings of the search: ranked for a query, and with only filters the ones that have begun, newest day first.
fun foundMeetings(kept: List<Row>, query: String, said: Set<String>, now: Long): List<Row> =
    if (query.isBlank()) groupMeetings(kept, now).flatMap { it.rows } else searchMeetings(kept, query, said, now)
