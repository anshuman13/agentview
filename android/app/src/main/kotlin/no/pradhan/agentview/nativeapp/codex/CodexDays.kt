package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.codex.jobs.DAYS
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

// Day arithmetic and labels in the device time zone.
var codexZone: ZoneId = ZoneId.systemDefault()

const val MORNING = 9
const val EVENING = 19
const val NOON = 12
const val DAY_MS = 86_400_000L
const val DAYS_PER_WEEK = 7
const val MINUTE_MS = 60_000L
const val HOUR_MS = 3_600_000L

fun localDay(t: Long): LocalDate = date(t)

// A due time at 09:00 is a day without a time. One that somebody typed is saved a second later, so that both can be
// told apart. A move to another day keeps it.
const val TYPED_MS = 1_000L

private fun date(t: Long): LocalDate = Instant.ofEpochMilli(t).atZone(codexZone).toLocalDate()
fun atHour(day: LocalDate, hour: Int, minute: Int = 0): Long = day.atTime(
    hour,
    minute
).atZone(codexZone).toInstant().toEpochMilli()
fun dayStart(t: Long): Long = date(t).atStartOfDay(codexZone).toInstant().toEpochMilli()
fun dayEnd(t: Long): Long = date(t).plusDays(1).atStartOfDay(codexZone).toInstant().toEpochMilli()
fun dayPlus(t: Long, days: Long): Long = date(t).plusDays(days).atStartOfDay(codexZone).toInstant().toEpochMilli()
fun hourOf(t: Long) = Instant.ofEpochMilli(t).atZone(codexZone).hour
fun minuteOf(t: Long) = Instant.ofEpochMilli(t).atZone(codexZone).minute

fun daysFrom(t: Long, now: Long): Long = java.time.temporal.ChronoUnit.DAYS.between(date(now), date(t))

fun weekStart(now: Long): Long = date(
    now
).minusDays(((date(now).dayOfWeek.value - 1).toLong())).atStartOfDay(codexZone).toInstant().toEpochMilli()

fun clock(t: Long): String = DateTimeFormatter.ofPattern("HH:mm").format(Instant.ofEpochMilli(t).atZone(codexZone))
fun dayLabel(t: Long): String = DateTimeFormatter.ofPattern(
    "d MMM",
    Locale.ENGLISH
).format(Instant.ofEpochMilli(t).atZone(codexZone))

// "22 Dec", or "22 Dec 2025" for another year than now's. The form "MMMM" gives the month.
fun dayIn(t: Long, now: Long, form: String = "d MMM"): String = DateTimeFormatter.ofPattern(
    if (date(t).year == date(now).year) form else "$form yyyy",
    Locale.ENGLISH
).format(date(t))
fun weekdayDate(t: Long) = DateTimeFormatter.ofPattern(
    "EEE, d MMM",
    Locale.ENGLISH
).format(Instant.ofEpochMilli(t).atZone(codexZone))
fun weekday(t: Long) = DateTimeFormatter.ofPattern(
    "EEE",
    Locale.ENGLISH
).format(Instant.ofEpochMilli(t).atZone(codexZone))

fun dayHeading(t: Long, now: Long) = if (daysFrom(t, now) == 1L) "Tomorrow" else weekdayDate(t)

private fun jsDow(d: DayOfWeek) = d.value % DAYS_PER_WEEK

fun nextNine(now: Long, profile: String? = null): Long {
    val d = date(now)
    val skip = if (profile == WORK) listOf(0, 0, 0, 0, 0, 2, 1)[jsDow(d.dayOfWeek)] else 0
    return atHour(d.plusDays(1L + skip), MORNING)
}

fun nineToday(now: Long) = atHour(date(now), MORNING)

fun snoozeLaterAt(at: Long?, now: Long, profile: String? = null) = nextNine(maxOf(at ?: 0, now), profile)

// At the time it had, also when that has passed.
fun sameTimeToday(at: Long?, now: Long): Long =
    if (at == null) dayStart(now) else atHour(date(now), hourOf(at), minuteOf(at)) + at % MINUTE_MS

fun todayAt(at: Long?, now: Long): Long {
    val from = at ?: now
    val t = atHour(date(now), hourOf(from), minuteOf(from)) + from % MINUTE_MS
    return if (t > now) t else now
}

fun dayOfMonth(t: Long) = date(t).dayOfMonth

// "this morning", "tomorrow 14:30", "Fri 09:00", else the date.
// clockOnly always shows the clock time, never "morning" or "evening".
fun whenText(at: Long, now: Long, withTime: Boolean = false, clockOnly: Boolean = false): String {
    val days = daysFrom(at, now)
    val onHour = !clockOnly && minuteOf(at) == 0
    val part = when {
        onHour && hourOf(at) == MORNING -> "morning"
        onHour && hourOf(at) == EVENING -> "evening"
        else -> null
    }
    val time = part ?: clock(at)
    return when {
        days == 0L -> if (part != null) "this $part" else time
        days == 1L -> "tomorrow $time"
        days == -1L -> "yesterday $time"
        days in 2 until DAYS_PER_WEEK -> "${weekday(at)} $time"
        else -> if (withTime) "${dayLabel(at)} $time" else dayLabel(at)
    }
}

// web meetingWhen: a meeting's day and time for search hits, a bare clock today, else "Tomorrow 09:15", "Mon 09:15",
// "1 Dec 09:15".
fun meetingWhen(at: Long, now: Long) = whenText(at, now, withTime = true, clockOnly = true).replaceFirstChar {
    it.uppercase()
}

// The due text of an open task row: Nd late, the day and time, or only the time under its day.
fun dueText(row: Row, now: Long, inDay: Boolean = false): String? {
    val at = row.at ?: return null
    if (row.status == "note" || row.status == "done") return null
    val late = -daysFrom(at, now)
    val slot = minuteOf(at) == 0 && hourOf(at) in listOf(MORNING, EVENING)
    return when {
        late > 0 -> "${late}d late"
        !inDay -> whenText(at, now)
        slot -> null
        else -> clock(at)
    }
}
