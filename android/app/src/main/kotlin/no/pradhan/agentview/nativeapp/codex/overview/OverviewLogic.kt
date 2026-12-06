package no.pradhan.agentview.nativeapp.codex.overview

import no.pradhan.agentview.nativeapp.codex.MORNING
import no.pradhan.agentview.nativeapp.codex.hourOf
import no.pradhan.agentview.nativeapp.codex.minuteOf

// Overview rules shared with web shared/workspace/overview.ts, over plain rows; tested from shared/fixtures.
data class PlainRow(
    val key: String,
    val at: Long?,
    val endsAt: Long? = null,
    val status: String? = null,
    val rank: Long? = null
)

data class UpNextPick(val meeting: String?, val task: String?, val lead: String?)

// True when a due time has a time of day; 09:00 sharp is how a date-only due is stored.
fun hasTime(at: Long?) = at != null && !(hourOf(at) == MORNING && minuteOf(at) == 0)

// One Overview Today entry: kind late, meeting or task with key; fold with keys; more, undated or unassigned with
// count.
data class TodayEntry(
    val kind: String,
    val key: String? = null,
    val keys: List<String> = emptyList(),
    val count: Int = 0
)

const val TODAY_SHOWN = 7
const val OVERDUE_FOLD = 3

// Meetings not yet ended and timed tasks, in time order.
private fun timedRows(meetings: List<PlainRow>, tasks: List<PlainRow>, skip: String?, now: Long): List<TodayEntry> {
    val shown = meetings.filter { it.at != null && it.key != skip && (it.endsAt ?: it.at) > now }
        .map { Triple("meeting", it.key, it.at!!) }
    val timed = tasks.filter { hasTime(it.at) }.map { Triple("task", it.key, it.at!!) }
    return (shown + timed).sortedBy { it.third }.map { TodayEntry(it.first, it.second) }
}

// Home Today: the unopened morning brief first, then overdue (three or more fold into one row), then today's
// meetings not yet ended and open timed tasks in time order, then open date-only tasks in input order, minus what
// pick names. Past 7 rows the last is "N more in Tasks"; undated tasks and recent unassigned meeting actions are
// only counted, in that order.
fun todayRows(
    overdue: List<PlainRow>,
    meetings: List<PlainRow>,
    tasks: List<PlainRow>,
    pick: UpNextPick,
    now: Long,
    unassigned: Int = 0,
    brief: Boolean = false
): List<TodayEntry> {
    val open = { r: PlainRow -> (r.status ?: "open") == "open" }
    val late = overdue.filter(open)
    val head = if (late.size >= OVERDUE_FOLD) {
        listOf(
            TodayEntry("fold", keys = late.map { it.key })
        )
    } else {
        late.map { TodayEntry("late", it.key) }
    }
    val rest = timedRows(meetings, tasks.filter { open(it) && it.key != pick.task }, pick.meeting, now)
    val dateOnly = tasks.filter { open(it) && it.at != null && !hasTime(it.at) && it.key != pick.task }
        .map { TodayEntry("task", it.key) }
    val rows = (if (brief) listOf(TodayEntry("brief")) else emptyList()) + head + rest + dateOnly
    val out = rows.take(TODAY_SHOWN).toMutableList()
    if (rows.size > TODAY_SHOWN) out += TodayEntry("more", count = rows.size - TODAY_SHOWN)
    val undated = tasks.count { open(it) && it.at == null }
    if (undated > 0) out += TodayEntry("undated", count = undated)
    if (unassigned > 0) out += TodayEntry("unassigned", count = unassigned)
    return out
}
