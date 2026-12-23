package no.pradhan.agentview.nativeapp.codex.jobs

import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.weekdayDate

private const val CRON_FIELDS = 5
private const val HOURS = 24
private const val MINUTES = 60
private const val HALF_HOUR = 30
private const val MAX_TIMES = 3
private const val SUNDAY = 7
private const val LAST_DAY = 31
private const val LAST_MONTH = 12
private const val EVERY_DAY = "every day"
private const val SATURDAY = 6
private val WEEKDAYS = (1 until SATURDAY).toList()
private val WEEKEND = listOf(0, SATURDAY)
private val CRON_PART = Regex("^(?:\\*|(\\d{1,2})(?:-(\\d{1,2}))?)(?:/(\\d{1,2}))?$")

// When a schedule of shared/tasks/schedule.ts runs, in words. A cron line that has none is never shown as it is.
fun describeSchedule(s: String?): String =
    scheduleWords(s) ?: if (s.isNullOrBlank()) "" else "Custom schedule"

// Null when there are no short words for it.
fun scheduleWords(s: String?): String? {
    val text = s?.trim().orEmpty()
    val once = onceAt(text)
    val plain = parseSchedule(text)
    return when {
        once != null -> "Once ${weekdayDate(once)} ${clock(once)}"
        plain.kind == CUSTOM -> cronWords(text.split(Regex("\\s+")))
        plain.kind == "hourly" -> "Every hour"
        plain.kind == "daily" -> "Every day ${plain.time}"
        plain.kind == "weekdays" -> "Weekdays ${plain.time}"
        else -> "${DAY_NAMES[DAYS.indexOf(plain.day)]} ${plain.time}"
    }
}

private fun cronWords(fields: List<String>): String? {
    if (fields.size != CRON_FIELDS) return null
    val (minute, hour, date) = fields
    val (month, day) = fields.takeLast(2)
    val minutes = cronSet(minute, 0, MINUTES - 1)
    val hours = cronSet(hour, 0, HOURS - 1)
    val days = dayWords(date, day).takeIf { cronSet(month, 1, LAST_MONTH)?.size == LAST_MONTH }
    return if (minutes == null || hours == null || days == null) null else timeWords(minutes, hours, days)
}

private fun timeWords(minutes: List<Int>, hours: List<Int>, days: String): String? {
    val often = oftenWords(minutes, hours)
    return when {
        often != null -> listOf(often, days).filter { it != EVERY_DAY }.joinToString(", ")
        minutes.size == 1 && hours.size <= MAX_TIMES ->
            "${days.replaceFirstChar { it.uppercase() }} ${listed(hours.map { clockText(it, minutes.first()) })}"
        else -> null
    }
}

private fun clockText(hour: Int, minute: Int) = "%02d:%02d".format(hour, minute)

private fun listed(parts: List<String>) =
    if (parts.size == 1) parts.first() else "${parts.dropLast(1).joinToString(", ")} and ${parts.last()}"

// "Every half hour, 08 to 17"; null when the hours are a few set times.
private fun oftenWords(minutes: List<Int>, hours: List<Int>): String? {
    val apart = step(minutes, MINUTES)
    val hourly = step(hours, HOURS)
    val every = when {
        hours.size == 1 || hourly == null -> null
        minutes.size == 1 -> if (hours.size < MAX_TIMES) null else every(hourly, "hour")
        hourly != 1 -> null
        apart == HALF_HOUR -> "Every half hour"
        apart != null && minutes.size == MINUTES / apart -> every(apart, "minute")
        else -> null
    }
    val allDay = hourly != null && hours.size * hourly >= HOURS
    return every?.let { if (allDay) it else "$it, %02d to %02d".format(hours.first(), hours.last()) }
}

private fun every(n: Int, unit: String) = if (n == 1) "Every $unit" else "Every $n ${unit}s"

// How far apart evenly spread values are, when that also fits the whole; null otherwise.
private fun step(values: List<Int>, whole: Int): Int? =
    values.zipWithNext { a, b -> b - a }.distinct().singleOrNull()?.takeIf { whole % it == 0 }

// As in cron, a day matches either field when both are limited, which no short words say.
private fun dayWords(date: String, day: String): String? {
    val dates = cronSet(date, 1, LAST_DAY).orEmpty()
    val days = cronSet(day, 0, SUNDAY).orEmpty().map { it % SUNDAY }.distinct().sorted()
    return when {
        dates.isEmpty() || days.isEmpty() -> null
        date != "*" -> dates.singleOrNull()?.takeIf { day == "*" }?.let { "day $it of the month" }
        days.size == SUNDAY -> EVERY_DAY
        days == WEEKDAYS -> "weekdays"
        days == WEEKEND -> "weekends"
        else -> listed(days.map { DAY_NAMES[it] })
    }
}

private fun cronSet(field: String, min: Int, max: Int): List<Int>? {
    val parts = field.split(',').map { cronPart(it, min, max) }
    return if (null in parts) null else parts.filterNotNull().flatten().distinct().sorted()
}

private fun cronPart(part: String, min: Int, max: Int): List<Int>? {
    val (from, to, by) = CRON_PART.find(part)?.destructured ?: return null
    val low = from.toIntOrNull() ?: min
    val high = to.toIntOrNull() ?: if (from.isEmpty() || by.isNotEmpty()) max else low
    val every = by.toIntOrNull() ?: 1
    return if (every > 0 && low in min..high && high <= max) (low..high step every).toList() else null
}
