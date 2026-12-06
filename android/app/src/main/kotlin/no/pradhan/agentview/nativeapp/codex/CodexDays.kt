package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.codex.jobs.DAYS
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

// Day arithmetic and labels of web/src/hub (days.ts, time.tsx, data/when.ts, data/dates.ts) in the device time zone.
var codexZone: ZoneId = ZoneId.systemDefault()

const val MORNING = 9
const val EVENING = 19
const val NOON = 12
const val DAY_MS = 86_400_000L
const val DAYS_PER_WEEK = 7
const val MINUTE_MS = 60_000L
const val HOUR_MS = 3_600_000L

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

// Whole days from today to the day of t.
fun daysFrom(t: Long, now: Long): Long = java.time.temporal.ChronoUnit.DAYS.between(date(now), date(t))

fun weekStart(now: Long): Long = date(
    now
).minusDays(((date(now).dayOfWeek.value - 1).toLong())).atStartOfDay(codexZone).toInstant().toEpochMilli()

fun clock(t: Long): String = DateTimeFormatter.ofPattern("HH:mm").format(Instant.ofEpochMilli(t).atZone(codexZone))
fun dayLabel(t: Long): String = DateTimeFormatter.ofPattern(
    "d MMM",
    Locale.ENGLISH
).format(Instant.ofEpochMilli(t).atZone(codexZone))
fun weekdayDate(t: Long) = DateTimeFormatter.ofPattern(
    "EEE, d MMM",
    Locale.ENGLISH
).format(Instant.ofEpochMilli(t).atZone(codexZone))
fun weekday(t: Long) = DateTimeFormatter.ofPattern(
    "EEE",
    Locale.ENGLISH
).format(Instant.ofEpochMilli(t).atZone(codexZone))

// "Tomorrow", else the short weekday and date.
fun dayHeading(t: Long, now: Long) = if (daysFrom(t, now) == 1L) "Tomorrow" else weekdayDate(t)

// The JavaScript day number: Sunday 0, Monday 1 through Saturday 6.
private fun jsDow(d: DayOfWeek) = d.value % DAYS_PER_WEEK

// 09:00 tomorrow; for work the weekend is skipped.
fun nextNine(now: Long, profile: String? = null): Long {
    val d = date(now)
    val skip = if (profile == WORK) listOf(0, 0, 0, 0, 0, 2, 1)[jsDow(d.dayOfWeek)] else 0
    return atHour(d.plusDays(1L + skip), MORNING)
}

// Today's 09:00 slot, a date-only due today.
fun nineToday(now: Long) = atHour(date(now), MORNING)

fun snoozeLaterAt(at: Long?, now: Long, profile: String? = null) = nextNine(maxOf(at ?: 0, now), profile)

// Move-to-today target: today at the task's own time of day, or now when that time has passed.
fun todayAt(at: Long?, now: Long): Long {
    val from = at ?: now
    val t = atHour(date(now), hourOf(from), minuteOf(from))
    return if (t > now) t else now
}

// web moveTo (tasks/days.ts): the task's own time of day on that day, 09:00 when undated, null when already on it.
fun moveToDay(at: Long?, day: Long): Long? {
    if (at != null && dayStart(at) == dayStart(day)) return null
    return if (at == null) atHour(date(day), MORNING) else atHour(date(day), hourOf(at), minuteOf(at))
}

fun dayOfMonth(t: Long) = date(t).dayOfMonth

class Snooze(val label: String, val at: (now: Long, profile: String?) -> Long)

private const val THREE_HOURS_MS = 3 * HOUR_MS

val SNOOZES = listOf(
    Snooze("In 1 hour") { now, _ -> (now + HOUR_MS + MINUTE_MS - 1) / MINUTE_MS * MINUTE_MS },
    Snooze("In 3 hours") { now, _ -> now + THREE_HOURS_MS },
    Snooze(
        "Tonight"
    ) { now, _ -> if (hourOf(now) < EVENING) atHour(date(now), EVENING) else atHour(date(now).plusDays(1), EVENING) },
    Snooze("Tomorrow") { now, p -> nextNine(now, p) },
    Snooze("Next week") { now, _ ->
        atHour(
            date(now).plusDays(
                (
                    ((DAYS_PER_WEEK + 1 - jsDow(date(now).dayOfWeek)) % DAYS_PER_WEEK).takeIf {
                        it != 0
                    } ?: DAYS_PER_WEEK
                    ).toLong()
            ),
            MORNING
        )
    },
)

// The time beside a snooze chip's label ("Tonight · 19:00", "Next week · Mon 09:00"): only the clock when the label
// already names the day, else the day word and the clock, so the chip never says the same thing twice.
fun snoozeWhen(label: String, at: Long, now: Long): String {
    val days = daysFrom(at, now)
    return when {
        days == 0L || (days == 1L && label == "Tomorrow") -> clock(at)
        days == 1L -> "tomorrow ${clock(at)}"
        days in 2..DAYS_PER_WEEK -> "${weekday(at)} ${clock(at)}"
        else -> "${dayLabel(at)} ${clock(at)}"
    }
}

// web snoozes() (AskBar.tsx): Tonight is hidden from 19:00.
fun snoozeChoices(now: Long) = SNOOZES.filter { it.label != "Tonight" || hourOf(now) < EVENING }

// web/src/hub/time.tsx when: "this morning", "tomorrow 14:30", "Fri 09:00", else the date.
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

// The due text of an open task row (web Task.tsx dueText): Nd late, the day and time, or only the time under its day.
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
