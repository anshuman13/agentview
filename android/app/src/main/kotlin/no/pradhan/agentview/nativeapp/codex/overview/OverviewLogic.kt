package no.pradhan.agentview.nativeapp.codex.overview

import no.pradhan.agentview.nativeapp.codex.MORNING
import no.pradhan.agentview.nativeapp.codex.hourOf
import no.pradhan.agentview.nativeapp.codex.minuteOf
import no.pradhan.agentview.nativeapp.codex.overdue
import no.pradhan.agentview.nativeapp.codex.tasks.tagList

// Overview rules shared with web shared/workspace/overview.ts, over plain rows; tested from shared/fixtures.
data class PlainRow(
    val key: String,
    val at: Long?,
    val endsAt: Long? = null,
    val status: String? = null,
    val rank: Long? = null
)

data class UpNextPick(val meeting: String?, val task: String?, val lead: String?)

private const val SOON = 60 * 60_000L

// True when a due time has a time of day; 09:00 sharp is how a date-only due is stored.
fun hasTime(at: Long?) = at != null && !(hourOf(at) == MORNING && minuteOf(at) == 0)

// Up next: the next meeting today that has not ended leads when it is live or starts within 60 minutes; otherwise the
// first open task due today with a time at or after now leads and the meeting follows. With no timed task left, the
// first undated open task in input order takes the task's place. Date-only and overdue tasks never show.
fun upNext(meetings: List<PlainRow>, tasks: List<PlainRow>, now: Long): UpNextPick {
    val open = tasks.filter { (it.status ?: "open") == "open" }
    val meeting = meetings.filter { it.at != null && (it.endsAt ?: it.at) > now }.minByOrNull { it.at!! }
    val timed = open.filter { hasTime(it.at) && it.at!! >= now }.minByOrNull { it.at!! }
    val task = timed ?: open.firstOrNull { it.at == null }
    val lead = when {
        meeting != null && (meeting.at!! - now <= SOON || task == null) -> "meeting"
        timed != null -> "task"
        task != null -> "undated"
        else -> null
    }
    return UpNextPick(meeting?.key, task?.key, lead)
}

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

// shared/workspace/overview.ts needsPreview: just-ended meetings first, then the other needs in rank order, then the
// reply queue.
data class NeedsPick(val keys: List<String>, val total: Int)

const val NEEDS_SHOWN = 3

// Compact phones show 2 needs so Today's header stays in the first screen on a full day.
private const val NARROW_DP = 600

fun needsCap(widthDp: Int): Int = if (widthDp < NARROW_DP) 2 else NEEDS_SHOWN

fun needsPreview(needs: List<Pair<String, String>>, queue: List<String>, cap: Int = NEEDS_SHOWN): NeedsPick {
    val keys = needs.filter {
        it.second == "justEnded"
    }.map { it.first } + needs.filter { it.second != "justEnded" }.map { it.first } + queue
    return NeedsPick(keys.take(cap), keys.size)
}

// shared/workspace/overview.ts upNextRows: the need rows up to cap, "N more" for the rest, then the meeting and task in
// lead order; count is the Needs you total.
data class UpNextRow(val kind: String, val key: String? = null, val count: Int = 0)

fun upNextRows(
    needs: List<Pair<String, String>>,
    queue: List<String>,
    pick: UpNextPick,
    cap: Int = NEEDS_SHOWN
): Pair<List<UpNextRow>, Int> {
    val p = needsPreview(needs, queue, cap)
    val rows = p.keys.map { UpNextRow("need", it) }.toMutableList()
    if (p.total > p.keys.size) rows += UpNextRow("more", count = p.total - p.keys.size)
    val meeting = listOfNotNull(pick.meeting?.let { UpNextRow("meeting") })
    val task = listOfNotNull(pick.task?.let { UpNextRow("task") })
    rows += if (pick.lead == "task" || pick.lead == "undated") task + meeting else meeting + task
    return rows to p.total
}

// shared/workspace/overview.ts needAction: the one safe action a Needs you preview row shows inline; other kinds and
// asks (null) have none.
fun needAction(
    kind: String?
): String? = when (kind) { "failedJob" -> "runAgain"
    "justEnded" -> "followUp"
    "dm" -> "dismiss"
    else -> null }

// shared/workspace/overview.ts askAction: an Up next ask gets an inline Send only when it is Slack, has a ready draft
// and is not needs-you.
fun askAction(source: String?, draft: String?, tags: String?): String? =
    if (source == "slack" && !draft.isNullOrBlank() && "needs-you" !in tagList(tags)) "send" else null
