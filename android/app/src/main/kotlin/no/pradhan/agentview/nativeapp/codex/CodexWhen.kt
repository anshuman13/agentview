package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.codex.tasks.WEEKDAYS
import java.time.Instant

// The date, time and relative span written inside a task's text.
private val DATE_RE =
    Regex(
        "\\b(today|tomorrow|tmrw|next week|end of (?:the )?week|eow|" +
            "(?:on )?next (?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?|" +
            "(?:on )?(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?)\\b",
        RegexOption.IGNORE_CASE
    )
private val PART_RE =
    Regex("\\b(?:this |in the )?(morning|noon|lunch|afternoon|evening|tonight)\\b", RegexOption.IGNORE_CASE)
private val TIME_RE =
    Regex(
        "\\b(?:at |kl\\.? )?(\\d{1,2})(?:[:.](\\d{2}))?\\s?(am|pm)?\\b(?!\\s*(?:min|hour|hr|h\\b|day|week|%))",
        RegexOption.IGNORE_CASE
    )
private val REL_RE =
    Regex(
        "\\b(?:in\\s+(an?|one|half an?|\\d+)\\s*(minutes?|mins?|m|hours?|hrs?|h|days?|weeks?)\\b(?:\\s+from now)?|" +
            "(an?|one|\\d+)\\s*(minutes?|mins?|hours?|hrs?|days?|weeks?)\\s+(?:from now|later)\\b)",
        RegexOption.IGNORE_CASE
    )
private val AT_RE = Regex("^(at|kl)", RegexOption.IGNORE_CASE)
private const val AFTERNOON = 14
private val PARTS = mapOf(
    "morning" to MORNING,
    "noon" to NOON,
    "lunch" to NOON,
    "afternoon" to AFTERNOON,
    "evening" to EVENING,
    "tonight" to EVENING
)

// TIME_RE's am/pm group and REL_RE's amount and unit groups of the "2 days from now" form.
private const val AMPM_GROUP = 3
private const val REL_AMOUNT_GROUP = 3
private const val REL_UNIT_GROUP = 4
private const val LAST_HOUR = 23
private const val LAST_MINUTE = 59
private const val HALF = 0.5

// JavaScript day numbers (Sunday 0): Friday ends the work week; "end of week" means 17:00.
private const val FRIDAY = 5
private const val EOW_HOUR = 17
private const val NEXT_PREFIX = "next "
private const val DAY_ABBR = 3

class When(val at: Long?, val spans: List<IntRange>)

private fun clockOf(t: MatchResult, hint: Int?): Pair<Int, Int>? {
    var h = t.groupValues[1].toInt()
    val minute = t.groups[2]?.value?.toInt() ?: 0
    if (h > LAST_HOUR || minute > LAST_MINUTE) return null
    val ampm = t.groups[AMPM_GROUP]?.value?.lowercase()
    if (ampm == "pm" && h < NOON) h += NOON
    if (ampm == "am" && h == NOON) h = 0
    val afternoonHint = hint != null && hint >= NOON
    if (ampm == null && afternoonHint && h < NOON) h += NOON
    return h to minute
}

private fun span(m: MatchResult, offset: Int = 0) = (offset + m.range.first)..(offset + m.range.last)
private fun today(now: Long) = Instant.ofEpochMilli(now).atZone(codexZone).toLocalDate()
private fun dow(now: Long) = today(now).dayOfWeek.value % DAYS_PER_WEEK
private fun nz7(n: Int) = if (n == 0) DAYS_PER_WEEK else n

private fun at(now: Long, days: Int, hour: Int, minute: Int = 0) = atHour(
    today(now).plusDays(days.toLong()),
    hour,
    minute
)

private fun roundUp(ms: Long) = (ms + MINUTE_MS - 1) / MINUTE_MS * MINUTE_MS
private fun explicit(t: MatchResult) =
    t.groups[2] != null || t.groups[AMPM_GROUP] != null || AT_RE.containsMatchIn(t.value)

private fun timeAfterDays(text: String, end: Int): MatchResult? {
    val rest = text.substring(end)
    val t = TIME_RE.find(rest) ?: return null
    return t.takeIf { explicit(it) && rest.substring(0, it.range.first).isBlank() }
}

// 09:00 as it was typed, and not as a day without a time.
private fun typed(at: Long) = if (hourOf(at) == MORNING && minuteOf(at) == 0) at + TYPED_MS else at

private fun parseRelative(text: String, r: MatchResult, now: Long): When? {
    val n = r.groups[1]?.value ?: r.groupValues[REL_AMOUNT_GROUP]
    val unit = (r.groups[2]?.value ?: r.groupValues[REL_UNIT_GROUP]).lowercase()
    val amount = if (n.startsWith(
            "half",
            true
        )
    ) {
        HALF
    } else if (Regex("^(an?|one)$", RegexOption.IGNORE_CASE).matches(n)) 1.0 else n.toDouble()
    val key = if (unit == "m" || unit.startsWith("min")) 'm' else unit[0]
    val spans = mutableListOf(span(r))
    val perDay = if (key == 'd') 1 else if (key == 'w') DAYS_PER_WEEK else 0
    if (perDay > 0 && (amount * perDay) % 1.0 == 0.0) {
        val day = today(now).plusDays((amount * perDay).toLong())
        val end = r.range.last + 1
        timeAfterDays(text, end)?.let { t ->
            val (h, m) = clockOf(t, null) ?: return null
            return When(typed(atHour(day, h, m)), spans + listOf(span(t, end)))
        }
        val clock = Instant.ofEpochMilli(now).atZone(codexZone).toLocalTime()
        return When(roundUp(day.atTime(clock).atZone(codexZone).toInstant().toEpochMilli()), spans)
    }
    val ms = if (perDay > 0) amount * perDay * DAY_MS else amount * if (key == 'm') MINUTE_MS else HOUR_MS
    return When(typed(roundUp(now + ms.toLong())), spans)
}

private fun isEow(word: String) = word == "eow" || word.startsWith("end of")

private fun daysOf(word: String, now: Long): Int {
    val w = word.lowercase().removePrefix("on ")
    val dw = dow(now)
    val nextMonday = nz7((DAYS_PER_WEEK + 1 - dw) % DAYS_PER_WEEK)
    return when {
        w == "today" -> 0
        w == "tomorrow" || w == "tmrw" -> 1
        w == "next week" -> nextMonday
        isEow(w) -> if (dw == 0) FRIDAY - DAYS_PER_WEEK else FRIDAY - dw
        w.startsWith(NEXT_PREFIX) -> {
            val abbr = w.substring(NEXT_PREFIX.length, NEXT_PREFIX.length + DAY_ABBR)
            nextMonday + ((WEEKDAYS.indexOfFirst { it.startsWith(abbr) } + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK)
        }
        else -> nz7((WEEKDAYS.indexOfFirst { it.startsWith(w.take(DAY_ABBR)) } - dw + DAYS_PER_WEEK) % DAYS_PER_WEEK)
    }
}

private fun timeAfter(text: String, d: MatchResult?, p: MatchResult?): Pair<MatchResult, Int>? {
    val anchor = if (d != null && p != null) (if (d.range.first > p.range.first) d else p) else d ?: p
    val offset = anchor?.let { it.range.first + it.value.length } ?: 0
    val rest = text.substring(offset)
    val t = TIME_RE.find(rest) ?: return null
    return if (explicit(t) || (anchor != null && rest.substring(0, t.range.first).isBlank())) t to offset else null
}

private fun dayTimeAt(now: Long, dayCount: Int?, hourOf: Int?, minute: Int, eow: Boolean): Long? {
    var days = dayCount
    var hour = hourOf
    if (eow) {
        hour = hour ?: EOW_HOUR
        if (at(now, days ?: 0, hour, minute) <= now) days = (days ?: 0) + DAYS_PER_WEEK
    }
    if (hour == null) {
        if (days == 0) return null
        hour = MORNING
    }
    if (days == null) days = if (at(now, 0, hour, minute) > now) 0 else 1
    return at(now, days, hour, minute)
}

private fun parseDayTime(text: String, now: Long): When? {
    val d = DATE_RE.find(text)
    val p = PART_RE.find(text)
    val time = timeAfter(text, d, p)
    if (d == null && p == null && time == null) return null
    val spans = listOfNotNull(d, p).map { span(it) }.toMutableList()
    var hour: Int? = p?.let { PARTS[it.groupValues[1].lowercase()] }
    var minute = 0
    if (time != null) {
        val (h, m) = clockOf(time.first, hour) ?: return null
        hour = h
        minute = m
        spans.add(span(time.first, time.second))
    }
    val eow = d != null && isEow(d.groupValues[1].lowercase().removePrefix("on "))
    val stamp = dayTimeAt(now, d?.let { daysOf(it.groupValues[1], now) }, hour, minute, eow) ?: return When(null, spans)
    return When(if (hour != null) typed(stamp) else stamp, spans.sortedBy { it.first })
}

fun parseWhen(text: String, now: Long): When? {
    val r = REL_RE.find(text)
    return if (r != null) parseRelative(text, r, now) else parseDayTime(text, now)
}

fun stripWhen(text: String, w: When?): String {
    var out = text
    for (s in (w?.spans ?: emptyList()).sortedByDescending {
        it.first
    }) out = out.substring(0, s.first) + out.substring(s.last + 1)
    return out
        .replace(Regex("^\\s*(?:add a task to|add a task|remind me to|reminder to)\\s+", RegexOption.IGNORE_CASE), "")
        .replace(Regex("[\\s,]*(?:and )?(?:set|add) a reminder\\s*$", RegexOption.IGNORE_CASE), "")
        .replace(Regex("\\s{2,}"), " ").trim()
}

// A line on what failed, with when the usage limit ends while it lasts.
fun untilLine(why: String, until: Long?, now: Long): String {
    if (until == null || until <= now) return why
    val at = whenText(until, now, withTime = true, clockOnly = true)
    val on = when (daysFrom(until, now)) {
        0L -> "at "
        in 2 until DAYS_PER_WEEK -> "on "
        else -> ""
    }
    return "$why It ends $on$at."
}
