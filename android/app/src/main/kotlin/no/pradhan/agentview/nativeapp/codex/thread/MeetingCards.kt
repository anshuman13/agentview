package no.pradhan.agentview.nativeapp.codex.thread

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.dueLabel
import no.pradhan.agentview.nativeapp.codex.meetings.MState
import no.pradhan.agentview.nativeapp.codex.meetings.jsonList
import no.pradhan.agentview.nativeapp.codex.meetings.meetingState
import no.pradhan.agentview.nativeapp.codex.meetings.seriesOf
import no.pradhan.agentview.nativeapp.codex.meetings.waitsOf
import no.pradhan.agentview.nativeapp.codex.overview.actionsOf
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.tasks.taskTitle
import no.pradhan.agentview.nativeapp.codex.tasks.waitsOnOther
import no.pradhan.agentview.nativeapp.codex.uniqueEvents
import no.pradhan.agentview.nativeapp.ui.RingState

// What Mordin says about a meeting before it starts and once its summary is ready.

fun decisionsOf(m: Row) = jsonList(m.str("decisions")).map { it.trim() }.filter { it.isNotEmpty() }

// What was decided last time, and what you still owe someone who attends.
fun beforeLines(m: Row, rows: CardRows, now: Long): List<StepLine> {
    val last = seriesOf(rows.meetings, m).firstOrNull()?.let(::decisionsOf)?.firstOrNull()
    val owed = waitsOf(m, rows.meetings, rows.items, rows.briefs, now).fromYou.firstOrNull { it.who != null }
    return listOfNotNull(
        last?.let { StepLine("Last time: $it", RingState.Done) },
        owed?.let { StepLine("You still owe ${it.who}: ${it.what}", RingState.NeedsYou) }
    )
}

private fun readyAt(m: Row) = m.times["summary"] ?: m.endsAt ?: m.startsAt ?: 0L

private fun isReady(m: Row, now: Long) =
    meetingState(m, now) == MState.Done && !m.str("summary").isNullOrBlank() && now - readyAt(m) < DAY_MS

private fun isMine(r: Row) = (r.status == "suggested" || r.status == "open") && !waitsOnOther(r)

// The meetings whose summary came in the last day, the first that ended first. said: the ones you are done with.
fun afterCards(rows: CardRows, profile: String?, now: Long, said: Set<String>): List<Card.After> {
    val ended = rows.meetings.filter {
        !it.deleted && matchesProfile(profile, it) && (it.endsAt ?: it.startsAt ?: Long.MAX_VALUE) <= now
    }
    // The actions of a meeting on both calendars belong to work.
    return uniqueEvents(ended.sortedBy { it.profile != WORK })
        .filter { it.key !in said && isReady(it, now) }
        .sortedBy { it.endsAt ?: it.startsAt }
        .map { m -> Card.After(m, actionsOf(rows.items, m).filter(::isMine)) }
        .filter { it.actions.isNotEmpty() || decisionsOf(it.row).isNotEmpty() }
}

fun actionStep(r: Row, now: Long) = StepLine(
    taskTitle(r),
    RingState.Task,
    if (r.status == "open") "Already in your tasks" else r.at?.let { dueLabel(it, now) } ?: "No date"
)

// picked is null until Choose is tapped.
fun afterButtons(toAdd: Int, picked: Set<String>? = null): List<Press> = when {
    picked != null -> listOf(Press.Cancel, if (picked.isEmpty()) Press.AddNone else Press.Add)
    toAdd == 0 -> listOf(Press.Ok)
    toAdd == 1 -> listOf(Press.NotMine, Press.Add)
    else -> listOf(Press.Choose, if (toAdd == 2) Press.AddBoth else Press.AddAll)
}

// The actions of a meeting you added last. meeting and tasks are row keys.
@Serializable
data class Added(val meeting: String, val tasks: List<String>, val at: Long)

// It keeps its place over the next card that day, until something newer is said.
fun addedShown(added: Added?, last: Message?, now: Long): Added? =
    added?.takeIf { sameDay(it.at, now) && (last == null || last.at <= it.at) }

// The ones Undo takes back: a task you did or deleted since stays as it is.
fun undoable(added: Added, items: List<Row>) =
    items.filter { it.key in added.tasks && it.status == "open" && !it.deleted }
