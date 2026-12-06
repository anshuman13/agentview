package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.codex.tasks.WEEKDAYS
import java.time.Instant

// web/src/codex/data/when.ts: the date, time and relative span written inside a task's text.
private val DATE_RE =
    Regex(
        "\\b(today|tomorrow|tmrw|next week|end of (?:the )?week|eow|(?:on )?next (?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?|(?:on )?(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?)\\b",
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
        "\\b(?:in\\s+(an?|one|half an?|\\d+)\\s*(minutes?|mins?|m|hours?|hrs?|h|days?|weeks?)\\b(?:\\s+from now)?|(an?|one|\\d+)\\s*(minutes?|mins?|hours?|hrs?|days?|weeks?)\\s+(?:from now|later)\\b)",
        RegexOption.IGNORE_CASE
    )
private val AT_RE = Regex("^(at|kl)", RegexOption.IGNORE_CASE)
private val PARTS =
    mapOf("morning" to 9, "noon" to 12, "lunch" to 12, "afternoon" to 14, "evening" to 19, "tonight" to 19)

class When(val at: Long?, val spans: List<IntRange>)

private fun clockOf(t: MatchResult, hint: Int?): Pair<Int, Int>? {
    var h = t.groupValues[1].toInt()
    val minute = t.groups[2]?.value?.toInt() ?: 0
    if (h > 23 || minute > 59) return null
    val ampm = t.groups[3]?.value?.lowercase()
    if (ampm == "pm" && h < 12) h += 12
    if (ampm == "am" && h == 12) h = 0
    if (ampm == null && hint != null && hint >= 12 && h < 12) h += 12
    return h to minute
}

private fun span(m: MatchResult, offset: Int = 0) = (offset + m.range.first)..(offset + m.range.last)
private fun today(now: Long) = Instant.ofEpochMilli(now).atZone(codexZone).toLocalDate()
private fun dow(now: Long) = today(now).dayOfWeek.value % 7
private fun nz7(n: Int) = if (n == 0) 7 else n

private fun at(now: Long, days: Int, hour: Int, minute: Int = 0) = atHour(
    today(now).plusDays(days.toLong()),
    hour,
    minute
)

private fun roundUp(ms: Long) = (ms + 59_999) / 60_000 * 60_000
private fun explicit(t: MatchResult) = t.groups[2] != null || t.groups[3] != null || AT_RE.containsMatchIn(t.value)

// A time written right after a whole-day span ("in 2 days at 9"), or null when there is none.
private fun timeAfterDays(text: String, end: Int): MatchResult? {
    val rest = text.substring(end)
    val t = TIME_RE.find(rest) ?: return null
    return t.takeIf { explicit(it) && rest.substring(0, it.range.first).isBlank() }
}

// "in 1 hour", "half an hour", "2 days from now", "in 3 days 14:00".
private fun parseRelative(text: String, r: MatchResult, now: Long): When? {
    val n = r.groups[1]?.value ?: r.groupValues[3]
    val unit = (r.groups[2]?.value ?: r.groupValues[4]).lowercase()
    val amount = if (n.startsWith(
            "half",
            true
        )
    ) {
        0.5
    } else if (Regex("^(an?|one)$", RegexOption.IGNORE_CASE).matches(n)) 1.0 else n.toDouble()
    val key = if (unit == "m" || unit.startsWith("min")) 'm' else unit[0]
    val spans = mutableListOf(span(r))
    val perDay = if (key == 'd') 1 else if (key == 'w') 7 else 0
    if (perDay > 0 && (amount * perDay) % 1.0 == 0.0) {
        val day = today(now).plusDays((amount * perDay).toLong())
        val end = r.range.last + 1
        timeAfterDays(text, end)?.let { t ->
            val (h, m) = clockOf(t, null) ?: return null
            return When(atHour(day, h, m), spans + listOf(span(t, end)))
        }
        val clock = Instant.ofEpochMilli(now).atZone(codexZone).toLocalTime()
        return When(roundUp(day.atTime(clock).atZone(codexZone).toInstant().toEpochMilli()), spans)
    }
    val ms = if (perDay > 0) amount * perDay * DAY_MS else amount * if (key == 'm') 60_000 else 3_600_000
    return When(roundUp(now + ms.toLong()), spans)
}

private fun isEow(word: String) = word == "eow" || word.startsWith("end of")

// Days from today for a day word: "today", "tmrw", "next week", "eow", "next fri", "on thursday".
private fun daysOf(word: String, now: Long): Int {
    val w = word.lowercase().removePrefix("on ")
    val dw = dow(now)
    val nextMonday = nz7((8 - dw) % 7)
    return when {
        w == "today" -> 0
        w == "tomorrow" || w == "tmrw" -> 1
        w == "next week" -> nextMonday
        isEow(w) -> if (dw == 0) -2 else 5 - dw
        w.startsWith("next ") -> nextMonday + ((WEEKDAYS.indexOfFirst { it.startsWith(w.substring(5, 8)) } + 6) % 7)
        else -> nz7((WEEKDAYS.indexOfFirst { it.startsWith(w.take(3)) } - dw + 7) % 7)
    }
}

// The time after the later of the day word and part of day ("fri at 14:30"), or any explicit time when there is neither.
private fun timeAfter(text: String, d: MatchResult?, p: MatchResult?): Pair<MatchResult, Int>? {
    val anchor = if (d != null && p != null) (if (d.range.first > p.range.first) d else p) else d ?: p
    val offset = anchor?.let { it.range.first + it.value.length } ?: 0
    val rest = text.substring(offset)
    val t = TIME_RE.find(rest) ?: return null
    return if (explicit(t) || (anchor != null && rest.substring(0, t.range.first).isBlank())) t to offset else null
}

// The timestamp for a day offset and clock: "eow" means 17:00 and rolls a week on once passed; a bare "today" has none.
private fun dayTimeAt(now: Long, dayCount: Int?, hourOf: Int?, minute: Int, eow: Boolean): Long? {
    var days = dayCount
    var hour = hourOf
    if (eow) {
        hour = hour ?: 17
        if (at(now, days ?: 0, hour, minute) <= now) days = (days ?: 0) + 7
    }
    if (hour == null) {
        if (days == 0) return null
        hour = 9
    }
    if (days == null) days = if (at(now, 0, hour, minute) > now) 0 else 1
    return at(now, days, hour, minute)
}

// "tomorrow 9", "fri at 14:30", "this evening", "today", "at 3pm".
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
    return When(stamp, spans.sortedBy { it.first })
}

// Reads a date and time from the text: a relative span first, else a day word, part of day and time.
// "today" without a time gives at = null, which keeps the task in Today.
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
