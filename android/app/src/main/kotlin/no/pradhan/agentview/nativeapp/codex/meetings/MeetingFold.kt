package no.pradhan.agentview.nativeapp.codex.meetings

import no.pradhan.agentview.nativeapp.codex.DAYS_PER_WEEK
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.dayEnd
import no.pradhan.agentview.nativeapp.codex.dayPlus
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.liveRows
import no.pradhan.agentview.nativeapp.codex.uniqueEvents

// shared/tasks/meetingFold.ts, tied by shared/fixtures/meeting-fold.json.
class FoldFacts(val series: Boolean, val notes: Boolean, val recorded: Boolean, val actions: Boolean, val live: Boolean)

sealed interface FoldEntry<M> {
    class One<M>(val m: M) : FoldEntry<M>
    class Fold<M>(val rows: List<M>) : FoldEntry<M>
}

// A routine meeting is a recurring one with nothing to look at: no notes, no recording, no actions, not running.
fun isRoutine(f: FoldFacts) = f.series && !f.notes && !f.recorded && !f.actions && !f.live

// One day's meetings in time order; two or more routine ones fold into one entry where the first of them sat.
fun <M> foldMeetings(rows: List<M>, facts: (M) -> FoldFacts): List<FoldEntry<M>> {
    val routine = rows.filter { isRoutine(facts(it)) }
    if (routine.size < 2) return rows.map { FoldEntry.One(it) }
    return rows.mapNotNull { m ->
        when {
            m === routine[0] -> FoldEntry.Fold(routine)
            routine.any { it === m } -> null
            else -> FoldEntry.One(m)
        }
    }
}

fun foldLabel(n: Int) = "$n routine meetings"

// A recorded meeting: its row shows the dot, and it never folds as routine.
fun hasRecording(m: Row) = (m.long("recorded_ms") ?: 0L) > 0L || !m.str("summary").isNullOrBlank()

fun hasNotes(m: Row) = !m.str("notes").isNullOrBlank()

fun foldFactsOf(m: Row, items: List<Row>, series: Set<String>, now: Long): FoldFacts {
    val c = actionCount(items, m)
    val actions = c.total + c.review + c.unassigned > 0
    return FoldFacts(m.key in series, hasNotes(m), hasRecording(m), actions, isLive(m, now))
}

class MeetingDays(val today: List<Row>, val week: List<Row>, val earlier: List<Row>)

// web meetingDays: today's meetings and the next 7 days in time order, and every day before today newest first.
fun meetingDays(meetings: List<Row>, now: Long): MeetingDays {
    val today = dayStart(now)
    val tomorrow = dayEnd(now)
    val end = dayPlus(today, DAYS_PER_WEEK.toLong() + 1)
    val dated = uniqueEvents(liveRows(meetings).filter { it.startsAt != null }.sortedBy { it.startsAt })
    // A meeting still running from before midnight counts for today.
    val before = { m: Row -> m.startsAt!! < today && (m.endsAt ?: m.startsAt!!) <= now }
    return MeetingDays(
        dated.filter { !before(it) && it.startsAt!! < tomorrow },
        dated.filter { it.startsAt!! in tomorrow until end },
        groupMeetings(dated.filter(before), now).flatMap { it.rows }
    )
}

// One list's meetings folded day by day: each day's routine meetings become one entry.
fun foldByDay(rows: List<Row>, facts: (Row) -> FoldFacts): List<FoldEntry<Row>> {
    val days = ArrayList<MutableList<Row>>()
    for (m in rows) {
        val last = days.lastOrNull()
        if (last != null && dayStart(last[0].startsAt!!) == dayStart(m.startsAt!!)) {
            last.add(m)
        } else {
            days.add(mutableListOf(m))
        }
    }
    return days.flatMap { foldMeetings(it, facts) }
}
