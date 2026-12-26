package no.pradhan.agentview.nativeapp.codex.tasks

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.codex.DAYS_PER_WEEK
import no.pradhan.agentview.nativeapp.codex.EVENING
import no.pradhan.agentview.nativeapp.codex.MORNING
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.atHour
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.dayIn
import no.pradhan.agentview.nativeapp.codex.daysFrom
import no.pradhan.agentview.nativeapp.codex.hourOf
import no.pradhan.agentview.nativeapp.codex.minuteOf
import no.pradhan.agentview.nativeapp.codex.overview.dueAt
import no.pradhan.agentview.nativeapp.codex.overview.hasTime
import no.pradhan.agentview.nativeapp.net.protocolJson
import java.time.Instant

// When a task was first due and how it moved since, from the list the hub keeps in `moves`, the words for a due time,
// and the days a task moves to. The desktop has the same in moves.rs; both run shared/fixtures/task-moves.json.

@Serializable
private class Move(val at: Long, val from: Long? = null, val to: Long? = null, val by: String = "", val times: Int = 0)

private fun movesOf(r: Row): List<Move> {
    val kept = r.str("moves")?.let { runCatching { protocolJson.decodeFromString<List<Move>>(it) }.getOrNull() }
    return kept?.ifEmpty { null } ?: listOfNotNull(rolled(r))
}

// Moved by the night before the hub kept the list.
private fun rolled(r: Row): Move? {
    val from = r.long("rolled_from") ?: return null
    return r.at?.takeIf { daysFrom(it, from) > 0 }?.let { Move(from, from, it, "mekk") }
}

// The first day it was due, while that is before the day it is due now.
fun firstDue(r: Row): Long? {
    val first = movesOf(r).firstOrNull()?.from ?: return null
    return first.takeIf { r.at?.let { at -> daysFrom(at, first) > 0 } ?: true }
}

// "4 January", with the year when it is another one.
fun longDate(at: Long, now: Long) = dayIn(at, now, "d MMMM")

private val COUNTS =
    listOf("two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve")

private fun ago(days: Int) = when (days) {
    0 -> "today"
    1 -> "yesterday"
    else -> "${COUNTS.getOrElse(days - 2) { "$days" }} days ago"
}

// How a task came to the day it is on, for the page behind First due. rows has the day and what happened on it.
class Trail(val heading: String, val says: String, val rows: List<Pair<String, String>>)

fun trailOf(r: Row, title: String, now: Long): Trail? {
    val first = firstDue(r) ?: return null
    val gone = daysFrom(now, first).toInt()
    val since = if (gone >= 0) ago(gone) else "on ${longDate(first, now)}"
    return Trail(
        "Since ${longDate(first, now)}",
        "$title was first due $since.",
        listOf(dayIn(first, now) to "First due") + movesOf(r).map { dayIn(it.at, now) to moveSaid(it, now) }
    )
}

private fun moveSaid(m: Move, now: Long): String {
    val day = m.to?.let { longDate(it, now) }
    return when {
        day == null -> "Date taken away by you"
        m.by == "you" -> "Moved to $day by you"
        else -> "Moved ${nightWords(m, day)} by Mekk, because it was not done"
    }
}

private fun nightWords(m: Move, day: String) = when {
    m.times > 1 -> "day by day to $day"
    m.to != null && m.from != null && daysFrom(m.to, m.from) == 1L -> "to the next day"
    else -> "to $day"
}

// The time of day, null when only the day is set. One due at 00:00 has only its day too.
private fun timeOf(at: Long) = clock(at).takeIf { hasTime(dueAt(at)) }

private fun nearDay(at: Long, now: Long) = when (daysFrom(at, now)) {
    0L -> "Today"
    1L -> "Tomorrow"
    -1L -> "Yesterday"
    else -> null
}

// "Today 14:00", "18 January 15:00", and with only a day "Monday 18 January".
fun whenWords(at: Long?, now: Long): String {
    if (at == null) return "No date"
    val time = timeOf(at)
    val day = nearDay(at, now) ?: (if (time == null) "${dayIn(at, at, "EEEE")} " else "") + longDate(at, now)
    return listOfNotNull(day, time).joinToString(" ")
}

// What the line after a move says.
fun movedWords(at: Long?, now: Long): String = when {
    at == null -> "Has no date now"
    isTonight(at, now) -> "Moved to tonight"
    else -> "Moved to " + dayTimeWords(at, now)
}

// "tomorrow 10:00" or "Friday", in the middle of a line. sep stands between the day and the time.
fun dayTimeWords(at: Long, now: Long, sep: String = " ") =
    listOfNotNull(dayWords(at, now), timeOf(at)).joinToString(sep)

private fun isTonight(at: Long, now: Long) = daysFrom(at, now) == 0L && hourOf(at) == EVENING && minuteOf(at) == 0

private fun dayWords(at: Long, now: Long) = nearDay(at, now)?.lowercase()
    ?: if (daysFrom(at, now) in 2 until DAYS_PER_WEEK) dayIn(at, at, "EEEE") else longDate(at, now)

// The days a task moves to without a calendar.
enum class Shift(val label: String) {
    Tonight("Tonight 19:00"),
    Tomorrow("Tomorrow"),
    NextWeek("Next week"),

    // Only an answer about a task that kept sliding has it.
    Month("In a month"),
    NoDate("No date");

    fun at(now: Long): Long? {
        val today = Instant.ofEpochMilli(now).atZone(codexZone).toLocalDate()
        return when (this) {
            Tonight -> atHour(today, EVENING)
            Tomorrow -> atHour(today.plusDays(1), MORNING)
            NextWeek -> atHour(today.plusDays(DAYS_PER_WEEK + 1L - today.dayOfWeek.value), MORNING)
            Month -> atHour(today.plusMonths(1), MORNING)
            NoDate -> null
        }
    }

    fun said(now: Long) = if (this == NextWeek) "Moved to next week" else movedWords(at(now), now)
}

fun shiftsAt(now: Long) =
    Shift.entries.filter { it != Shift.Month && (it != Shift.Tonight || hourOf(now) < EVENING) }
