package no.pradhan.agentview.nativeapp.codex.overview

import no.pradhan.agentview.nativeapp.codex.HOUR_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.atHour
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.dayEnd
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import java.time.Instant

// The free time between today's meetings, for the task sheet's Snooze.
typealias Span = Pair<Long, Long>

private const val SLOT_MS = 5 * 60_000L

private fun toSlot(t: Long) = (t + SLOT_MS - 1) / SLOT_MS * SLOT_MS

private const val MIN_GAP_MS = 15 * 60_000L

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

fun timedMeetings(meetings: List<Row>, profile: String?) =
    meetings.filter {
        !it.deleted && matchesProfile(profile, it) && it.startsAt != null && it.endsAt != null &&
            it.endsAt!! > it.startsAt!! && it.endsAt!! - it.startsAt!! < ALL_DAY_MS
    }

// The end of the meeting running now (or the next one today), extended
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

// The start of the first work gap with 15 minutes left after now + 5 minutes,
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
