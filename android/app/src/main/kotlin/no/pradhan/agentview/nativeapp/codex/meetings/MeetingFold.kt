package no.pradhan.agentview.nativeapp.codex.meetings

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.dayStart

// Checked by shared/fixtures/meeting-fold.json.
class FoldFacts(val series: Boolean, val notes: Boolean, val recorded: Boolean, val actions: Boolean, val live: Boolean)

sealed interface FoldEntry<M> {
    class One<M>(val m: M) : FoldEntry<M>
    class Fold<M>(val rows: List<M>) : FoldEntry<M>
}

fun isRoutine(f: FoldFacts) = f.series && !f.notes && !f.recorded && !f.actions && !f.live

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

// A recorded meeting never folds as routine.
fun hasRecording(m: Row) = (m.long("recorded_ms") ?: 0L) > 0L || !m.str("summary").isNullOrBlank()

fun hasNotes(m: Row) = !m.str("notes").isNullOrBlank()

fun foldFactsOf(m: Row, items: List<Row>, series: Set<String>, now: Long): FoldFacts {
    val c = actionCount(items, m)
    val actions = c.total + c.review + c.unassigned > 0
    return FoldFacts(m.key in series, hasNotes(m), hasRecording(m), actions, isLive(m, now))
}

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
