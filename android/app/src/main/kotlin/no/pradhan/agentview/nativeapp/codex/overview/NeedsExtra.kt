package no.pradhan.agentview.nativeapp.codex.overview

import no.pradhan.agentview.nativeapp.codex.DAYS_PER_WEEK
import no.pradhan.agentview.nativeapp.codex.HOUR_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.atHour
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.dayEnd
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.tasks.SLOT_MS
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.tasks.split
import no.pradhan.agentview.nativeapp.codex.tasks.toSlot
import java.time.Instant

// shared/tasks/plan.ts atRisk and web/src/hub/summary/needsYou.ts: the two sources of the Needs you list the tasks
// and asks do not cover.
typealias Span = Pair<Long, Long>

internal val EST_RE = Regex(
    "~\\s*(?:(\\d+)\\s*h(?:\\s*(\\d+)\\s*m?)?|(\\d+)\\s*m(?:ins?)?)\\b",
    RegexOption.IGNORE_CASE
)
private const val MIN_GAP_MS = 15 * 60_000L
private const val DEFAULT_MIN = 30L
private const val MINUTES_PER_HOUR = 60
private const val MINUTE_MS_D = 60_000.0

// The regex group of a minutes-only estimate ("~30m", "45 min") in EST_RE and DUR_RE.
private const val MINUTES_GROUP = 3

// Minutes from "~30m", "~1h" or "~1h30m" in a title, or null.
fun estimateMinutes(title: String?): Long? {
    val m = title?.let { EST_RE.find(it) } ?: return null
    val g = m.groupValues
    val n = if (g[MINUTES_GROUP].isNotEmpty()) {
        g[MINUTES_GROUP].toLong()
    } else {
        g[1].toLong() * MINUTES_PER_HOUR + (g[2].toLongOrNull() ?: 0)
    }
    return n.takeIf { it > 0 }
}

fun taskMinutes(title: String?) = estimateMinutes(title) ?: DEFAULT_MIN

private const val U_MIN = "m|mins?|minutes?"
private val DUR_RE = Regex(
    "(?<![\\p{L}\\d.,])~?\\s*(?:(\\d+(?:[.,]\\d+)?)\\s*(?:h|hrs?|hours?)(?:\\s*(\\d+)\\s*(?:$U_MIN))?|" +
        "(\\d+(?:[.,]\\d+)?)\\s*(?:$U_MIN))(?![\\p{L}\\d])",
    RegexOption.IGNORE_CASE
)
private val BEFORE_DUR_RE = Regex("\\b(?:in|every|for|about)\\s*$", RegexOption.IGNORE_CASE)
private val AFTER_DUR_RE = Regex("^\\s*(?:from now|later|ago)\\b", RegexOption.IGNORE_CASE)
private const val HALF = 0.5

// shared/tasks/plan.ts takeEstimate: moves a typed duration like "30m" or "1.5h" out of a title. Only the last token
// counts.
fun takeEstimate(title: String): Pair<String, Long?> {
    val m = DUR_RE.findAll(title).lastOrNull() ?: return title to null
    fun num(i: Int) = m.groups[i]!!.value.replace(',', '.').toDouble()
    val minutes = Math.floor(
        (
            if (m.groups[MINUTES_GROUP] != null) {
                num(MINUTES_GROUP)
            } else {
                num(1) * MINUTES_PER_HOUR + (m.groups[2]?.value?.toLong() ?: 0L)
            }
            ) + HALF
    ).toLong()
    val before = title.substring(0, m.range.first)
    val after = title.substring(m.range.last + 1)
    if (minutes <= 0 || BEFORE_DUR_RE.containsMatchIn(before) || AFTER_DUR_RE.containsMatchIn(after)) {
        return title to null
    }
    val rest = "$before $after".replace(Regex("\\s+"), " ").trim()
    return if (rest.isNotEmpty() && estimateMinutes(rest) == null) rest to minutes else title to null
}

fun withEstimate(title: String): String {
    val (rest, minutes) = takeEstimate(title)
    return if (minutes == null) title else "$rest ~${minutesText(minutes)}"
}

private fun freeGaps(busy: List<Span>, from: Long, to: Long): List<Span> {
    val out = ArrayList<Span>()
    var at = from
    for ((a, b) in busy.sortedBy { it.first }) {
        if (b <= at) continue
        if (a > at) out.add(at to minOf(a, to))
        at = maxOf(at, b)
        if (at >= to) break
    }
    if (at < to) out.add(at to to)
    return out.filter { it.second - it.first >= MIN_GAP_MS }
}

private fun hourAt(t: Long, plusDays: Int, hour: Int) = atHour(
    Instant.ofEpochMilli(t).atZone(codexZone).toLocalDate().plusDays(plusDays.toLong()),
    hour
)

fun workGaps(busy: List<Span>, now: Long, startHour: Int, endHour: Int) =
    freeGaps(busy, maxOf(now, hourAt(now, 0, startHour)), hourAt(now, 0, endHour))

internal const val ALL_DAY_MS = 20 * HOUR_MS
private const val WORK_START_HOUR = 8

// DayOfWeek.value of Friday, the last workday.
private const val FRIDAY = 5

// Meetings with a start and an end after it, under 20 hours long; all-day events drop out.
fun timedMeetings(meetings: List<Row>, profile: String?) =
    meetings.filter {
        !it.deleted && matchesProfile(profile, it) && it.startsAt != null && it.endsAt != null &&
            it.endsAt!! > it.startsAt!! && it.endsAt!! - it.startsAt!! < ALL_DAY_MS
    }

// shared/tasks/plan.ts afterNextMeeting: the end of the meeting running now (or the next one today), extended
// through meetings starting
// before it ends, rounded up to 5 minutes; null when none is left or the result is at the end of work hours or later.
fun afterNextMeeting(busy: List<Span>, now: Long, endHour: Int = 17): Long? {
    val sorted = busy.sortedBy { it.first }
    val first = sorted.firstOrNull {
        it.first <= now && now < it.second
    } ?: sorted.firstOrNull { it.first > now } ?: return null
    var end = first.second
    for ((a, b) in sorted) if (a > first.first && a <= end) end = maxOf(end, b)
    val at = toSlot(end)
    return at.takeIf { it < hourAt(now, 0, endHour) }
}

// shared/tasks/plan.ts nextFreeSlot: the start of the first work gap with 15 minutes left after now + 5 minutes,
// rounded up to 5 minutes.
fun nextFreeSlot(busy: List<Span>, now: Long, endHour: Int = 17): Long? {
    for ((a, b) in workGaps(busy, now, WORK_START_HOUR, endHour)) {
        val start = toSlot(maxOf(a, now + SLOT_MS))
        if (b - start >= MIN_GAP_MS) return start
    }
    return null
}

// The task sheet's Snooze targets from today's timed meetings of the task's profile, as in web TaskMoreMenu.
fun freeTimes(meetings: List<Row>, profile: String?, now: Long): List<Pair<String, Long>> {
    val busy = timedMeetings(
        meetings,
        profile
    ).filter { it.startsAt!! in dayStart(now) until dayEnd(now) }.map { it.startsAt!! to it.endsAt!! }
    return listOf(
        "After next meeting" to afterNextMeeting(busy, now),
        "Next free slot" to nextFreeSlot(busy, now)
    ).mapNotNull { (label, at) -> at?.let { label to it } }
}

// Work gaps for each remaining workday from now through Friday, and the days left after today; null on Saturday and
// Sunday.
private fun weekGaps(busy: List<Span>, now: Long, startHour: Int, endHour: Int): Pair<Int, List<Span>>? {
    val dow = Instant.ofEpochMilli(now).atZone(codexZone).dayOfWeek.value % DAYS_PER_WEEK
    val days = FRIDAY - dow
    if (dow == 0 || days < 0) return null
    return days to (0..days).flatMap { workGaps(busy, maxOf(now, hourAt(now, it, 0)), startHour, endHour) }
}

// Free work minutes from now through Friday, 0 on the weekend.
fun weekFreeMinutes(busy: List<Span>, now: Long, startHour: Int = 8, endHour: Int = 17): Long =
    weekGaps(busy, now, startHour, endHour)?.let { (_, gaps) ->
        Math.round(gaps.sumOf { (a, b) -> b - a } / MINUTE_MS_D)
    } ?: 0L

// Tasks due by the end of this week's Friday whose estimates, summed in due order, exceed the free work time before
// their due time; overdue tasks count as due at 17:00 today. short is the missing minutes. Empty on Saturday and
// Sunday.
fun atRisk(
    tasks: List<Pair<Row, Long>>,
    busy: List<Span>,
    now: Long,
    startHour: Int = 8,
    endHour: Int = 17
): List<Pair<Row, Long>> {
    val (days, gaps) = weekGaps(busy, now, startHour, endHour) ?: return emptyList()
    fun freeBy(t: Long) = Math.round(gaps.sumOf { (a, b) -> maxOf(0L, minOf(b, t) - a) } / MINUTE_MS_D)
    val close = hourAt(now, 0, endHour)
    val horizon = hourAt(now, days + 1, 0)
    val due = tasks.filter {
        it.second < horizon
    }.map { it to if (it.second < now) maxOf(close, now) else it.second }.sortedBy { it.second }
    val out = ArrayList<Pair<Row, Long>>()
    var need = 0L
    for ((task, by) in due) {
        need += taskMinutes(shownTitle(task.first))
        val short = need - freeBy(by)
        if (short > 0) out.add(task.first to short)
    }
    return out
}

class Bullet(val title: String, val url: String?, val why: String) { val key get() = url ?: title }

private val BULLET = Regex("^[-*]\\s+(.*)$")
private val BULLET_HEAD = Regex("^(?:\\[([^\\]]+)]\\(((?:[^()]|\\([^()]*\\))+)\\)|\\*\\*([^*]+)\\*\\*)\\s*:?\\s*(.*)$")
private val HEADING = Regex("^#{1,6}\\s|^\\*\\*[^*]+\\*\\*:?\\s*$")

// BULLET_HEAD groups: the bold title and the text after the title.
private const val BOLD_GROUP = 3
private const val REST_GROUP = 4

// Top-level bullets under the brief's "Needs you" heading: the linked or bold title and the first sentence after it.
fun briefBullets(text: String): List<Bullet> {
    val out = ArrayList<Bullet>()
    var inside = false
    for (line in text.split('\n')) {
        if (line.isBlank()) continue
        val bullet = BULLET.find(line)
        if (bullet == null) {
            if (line[0].isWhitespace()) continue
            if (Regex("needs you", RegexOption.IGNORE_CASE).containsMatchIn(line)) {
                inside = true
            } else if (HEADING.containsMatchIn(line)) inside = false
            continue
        }
        if (!inside) continue
        val body = bullet.groupValues[1]
        val m = BULLET_HEAD.find(body)
        val title = if (m != null) m.groupValues[1].ifEmpty { m.groupValues[BOLD_GROUP] } else body.split(':')[0]
        val rest = if (m != null) m.groupValues[REST_GROUP] else body.drop(title.length + 1)
        val url = safeHref(m?.groupValues?.get(2))
        out.add(Bullet(title.trim(), url, rest.trim().split(Regex("(?<=[.!?])\\s"))[0]))
    }
    return out
}

fun minutesText(n: Long) = if (n >= MINUTES_PER_HOUR) {
    "${n / MINUTES_PER_HOUR}h${if (n % MINUTES_PER_HOUR != 0L) {
        (n % MINUTES_PER_HOUR).toString().padStart(
            2,
            '0'
        )
    } else {
        ""
    }}"
} else {
    "${n}m"
}
