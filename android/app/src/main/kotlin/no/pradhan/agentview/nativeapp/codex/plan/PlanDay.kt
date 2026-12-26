package no.pradhan.agentview.nativeapp.codex.plan

import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.MORNING
import no.pradhan.agentview.nativeapp.codex.atHour
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.dayEnd
import no.pradhan.agentview.nativeapp.codex.dayPlus
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.hourOf
import no.pradhan.agentview.nativeapp.codex.minuteOf
import no.pradhan.agentview.nativeapp.codex.tasks.dayName
import no.pradhan.agentview.nativeapp.codex.tasks.estimateOf
import no.pradhan.agentview.nativeapp.ui.plural
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate

// The rules of Plan your day: which task of today gets which time between the meetings, what is asked about and what is
// too long. The desktop has the same in hub/home/plan.rs; both run shared/fixtures/plan-day.json.

const val HOUR_MIN = 60
private const val MIN_GAP = 15 * MINUTE_MS
private const val SLOT = 5 * MINUTE_MS

// What a set time takes when nobody said how long.
const val DEFAULT_MIN = 30
private const val START_HOUR = 8
private const val END_HOUR = 17

// How many days ahead a long task looks for room.
private const val LOOK_AHEAD = 14L
val ASKED = listOf("~15m", "~30m", "~1h", "~2h").mapNotNull(::estimateOf)

// A free or busy time, from and to.
typealias Span = Pair<Long, Long>

// A task to plan: the time it has on that day already, and its length in minutes.
data class Job(val key: String, val at: Long?, val min: Int?)

// What was said on the page: who is not for this day, and which long ones get an hour.
data class Said(val out: Set<String> = emptySet(), val hours: Set<String> = emptySet())

data class Slot(val key: String, val at: Long, val min: Int?)

// asks is the task whose length is asked for, long are those that find no room with their length, free is the longest
// time left in minutes, and full why nothing fits at all.
data class Plan(
    val slots: List<Slot> = emptyList(),
    val asks: String? = null,
    val long: List<Pair<String, Int>> = emptyList(),
    val free: Int = 0,
    val full: String? = null
)

private fun freeGaps(busy: List<Span>, window: Span): List<Span> {
    val out = ArrayList<Span>()
    var at = window.first
    for ((a, b) in busy.sortedBy { it.first }) {
        if (a > at) out.add(at to minOf(a, window.second))
        // A typed 09:00 is saved a second later.
        at = maxOf(at, b - b % MINUTE_MS)
        if (at >= window.second) break
    }
    out.add(at to window.second)
    return out.filter { it.second - it.first >= MIN_GAP }
}

private fun dateOf(t: Long): LocalDate = Instant.ofEpochMilli(t).atZone(codexZone).toLocalDate()

private fun working(day: Long): Span = dateOf(day).let { atHour(it, START_HOUR) to atHour(it, END_HOUR) }

// Where a task starts in a gap. One at 09:00 sharp would only have its day.
private fun startOf(gap: Span): Long {
    val at = Math.floorDiv(gap.first + SLOT - 1, SLOT) * SLOT
    return if (hourOf(at) == MORNING && minuteOf(at) == 0) at + SLOT else at
}

private fun holds(gap: Span, min: Int) = startOf(gap) + min * MINUTE_MS <= gap.second

// The start in the first gap that is long enough, which is shorter afterwards.
private fun take(gaps: MutableList<Span>, min: Int): Long? {
    val i = gaps.indexOfFirst { holds(it, min) }.takeIf { it >= 0 } ?: return null
    val at = startOf(gaps[i])
    gaps[i] = at + min * MINUTE_MS to gaps[i].second
    return at
}

private fun ends(at: Long, min: Int?) = at + (min ?: DEFAULT_MIN) * MINUTE_MS

// The tasks in their order around busy. Who is taken out moves nobody else, but the time goes to one that was too long.
fun planOf(jobs: List<Job>, said: Said, busy: List<Span>, day: Long, now: Long): Plan {
    val window = maxOf(now, working(day).first) to working(day).second
    val asked = jobs.map { if (it.key in said.hours) it.copy(min = HOUR_MIN) else it }
    val (fixed, open) = asked.partition { it.at != null && ends(it.at, it.min) > now }
    val set = fixed.filter { it.key !in said.out }.map { Slot(it.key, it.at!!, it.min) }
    val gaps = { slots: List<Slot> -> freeGaps(busy + slots.map { it.at to ends(it.at, it.min) }, window) }
    val left = open.filter { it.key !in said.out }
    if (set.isEmpty() && left.isNotEmpty() && gaps(set).isEmpty()) {
        return Plan(full = fullWords(window.second - window.first < MIN_GAP, day, now))
    }
    // Those that get an hour come after the others.
    val whole = place(open.filter { it.key !in said.hours }, gaps(set)).filter { it.key !in said.out }
    val placed = whole.mapTo(HashSet()) { it.key }
    val rest = left.filter { it.key !in placed }.sortedBy { it.key in said.hours }
    val slots = set + whole + place(rest, gaps(set + whole))
    val named = slots.mapTo(HashSet()) { it.key }
    val lengths = jobs.associate { it.key to it.min }
    return Plan(
        slots.sortedBy { it.at },
        left.firstOrNull { it.min == null }?.key,
        rest.filter { it.key !in named }.mapNotNull { j -> lengths[j.key]?.let { j.key to it } },
        gaps(slots).maxOfOrNull { ((it.second - startOf(it)) / MINUTE_MS).toInt() } ?: 0
    )
}

private fun place(jobs: List<Job>, free: List<Span>): List<Slot> {
    val gaps = free.toMutableList()
    return jobs.mapNotNull { j -> j.min?.let { min -> take(gaps, min)?.let { Slot(j.key, it, min) } } }
}

private val WEEKEND = setOf(DayOfWeek.SATURDAY, DayOfWeek.SUNDAY)

// The first day after day with room for it: when it starts and the free time it is in.
fun fitOf(min: Int, work: Boolean, day: Long, busy: (Long) -> List<Span>): Pair<Long, Span>? =
    (1..LOOK_AHEAD).map { dayPlus(day, it) }.filter { !work || dateOf(it).dayOfWeek !in WEEKEND }
        .firstNotNullOfOrNull { d -> freeGaps(busy(d), working(d)).firstOrNull { holds(it, min) } }
        ?.let { startOf(it) to it }

// "1 hour 30 min".
fun shortLength(min: Int): String {
    val hours = plural(min / HOUR_MIN, "hour").takeIf { min >= HOUR_MIN }
    val rest = "${min % HOUR_MIN} min".takeIf { min % HOUR_MIN > 0 || min == 0 }
    return listOfNotNull(hours, rest).joinToString(" ")
}

private fun fullWords(over: Boolean, day: Long, now: Long): String {
    val ends = clock(working(day).second)
    val which = if (day >= dayEnd(now)) "tomorrow" else "the day"
    return if (over) {
        "The working day ends at $ends, so nothing fits today any more."
    } else {
        "Your meetings fill $which until $ends. Nothing fits between them."
    }
}

fun longRow(min: Int, free: Int): String {
    val left = if (free == 0) "no time is free" else "the longest free time is ${shortLength(free)}"
    return "Takes ${shortLength(min)}, and $left"
}

// Where there is room for a long one, and the button that moves it there.
fun fitWords(at: Long, gap: Span, now: Long): Pair<String, String> {
    val name = dayName(at, now).let { if (it == "Tomorrow") it.lowercase() else it }
    return "$name ${clock(gap.first)} to ${clock(gap.second)}" to "Move it to $name"
}

enum class On(val word: String, val title: String, val intro: String) {
    Today(
        "today",
        "Plan your day",
        "Mekk put your tasks between today’s meetings. Take out what is not for today."
    ),
    Tomorrow("tomorrow", "Plan tomorrow", "Mekk put your tasks between tomorrow’s meetings.");

    fun day(now: Long) = if (this == Today) dayStart(now) else dayEnd(now)

    fun longWords(min: Int, free: Int): String {
        val left = if (free == 0) "no time is free $word" else "the longest free time $word is ${shortLength(free)}"
        return "It takes ${shortLength(min)}, and $left."
    }

    // The button that saves: gone are those that are not for today, which it names when nothing else is left.
    fun put(n: Int, gone: Int): String = if (n == 0 && gone > 0) {
        Tomorrow.put(gone, 0)
    } else {
        "Put ${plural(n, "task")} in ${if (this == Today) "my day" else "tomorrow"}"
    }

    // What was saved: moved are those that are not for today.
    fun done(n: Int, moved: Int): String = when {
        this == Tomorrow -> "${plural(n, "task")} ${isOr(n)} in tomorrow"
        n == 0 -> Tomorrow.done(moved, 0)
        else -> {
            val rest = if (moved == 0) "" else ", and $moved ${isOr(moved)} for tomorrow"
            "${plural(n, "task")} ${if (n == 1) "has" else "have"} a time now$rest"
        }
    }

    private fun isOr(n: Int) = if (n == 1) "is" else "are"
}

fun notSavedWords(names: List<String>) =
    "${names.singleOrNull() ?: "${names.size} tasks"} could not be saved."

// All of today without a task. meetings are by start.
fun noTasksWords(meetings: List<Long>, now: Long): String {
    val today = meetings.filter { it >= dayStart(now) && it < dayEnd(now) }
    val next = today.firstOrNull { it > now } ?: return "No tasks for today."
    val which = if (today.first() <= now) "next" else "first"
    return "No tasks for today. The $which meeting is at ${clock(next)}."
}
