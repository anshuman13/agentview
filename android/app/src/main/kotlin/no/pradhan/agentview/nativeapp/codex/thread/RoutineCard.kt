package no.pradhan.agentview.nativeapp.codex.thread

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.jobs.RoutineForm
import no.pradhan.agentview.nativeapp.codex.jobs.describeSchedule
import no.pradhan.agentview.nativeapp.codex.jobs.proposedForm
import no.pradhan.agentview.nativeapp.codex.tasks.firstLine

// A routine Mordin proposes, which is saved only when you start it, and what a routine found.

@Serializable
data class RoutineCard(
    val name: String = "",
    val prompt: String = "",
    val schedule: String = "",
    @SerialName("when") val time: String? = null,
    val quiet: Int = 0,
    val tells: String = ""
)

// Null when the proposal cannot be read or would make a routine that never runs.
fun routineData(row: Row): RoutineCard? =
    cardIn<RoutineCard>(row)?.takeIf { it.prompt.isNotBlank() && it.schedule.isNotBlank() }

// The form filled in with the proposal. It has no tools, so none is ticked, Chrome neither.
fun formOf(row: Row): RoutineForm? =
    routineData(row)?.let { proposedForm(it.name, it.prompt, it.schedule, it.quiet == 1) }

fun routineOf(row: Row, jobs: List<Row>): Row? =
    row.str("item_id")?.let { id -> jobs.firstOrNull { !it.deleted && it.profile == row.profile && it.id == id } }

internal fun canStart(row: Row) = row.str("state") == PROPOSED || row.str("state") == "stopped"

internal fun routineCard(row: Row, jobs: List<Row>, reached: Boolean, now: Long): RowCard {
    val data = routineData(row)
    val saved = routineOf(row, jobs)
    val open = if (saved != null) buttons(RowPress.OpenRoutine) else emptyList()
    // Changed in its form, it has another name and time than was proposed.
    val name = saved?.str("name")?.ifBlank { null } ?: data?.name?.ifBlank { null } ?: "Routine"
    val card = RowCard(name, "")
    val about = data?.let(::aboutRoutine).orEmpty()
    return when {
        row.str("state") == "failed" ->
            card.copy(line = "Failed: ${failure(row, now, "Mordin could not save it.")}", tone = LineTone.Bad)
        row.str("state") == "started" -> {
            val time = saved?.let { describeSchedule(it.str("schedule")) } ?: about
            card.copy(line = unsent(row, reached) ?: joined("Started", time), buttons = open)
        }
        data == null -> card.copy(line = "This proposal could not be read. Ask for it again.", tone = LineTone.Bad)
        canStart(row) -> card.copy(line = about, buttons = buttons(RowPress.Change, RowPress.Start))
        else -> card.copy(line = about)
    }
}

// "Every Monday 09:00 · tells you only when it finds something".
private fun aboutRoutine(data: RoutineCard) =
    joined(data.time ?: describeSchedule(data.schedule), data.tells.replaceFirstChar { it.lowercase() })

private fun joined(vararg parts: String) = parts.filter { it.isNotBlank() }.joinToString(" · ")

internal fun runCard(row: Row, jobs: List<Row>, reached: Boolean, now: Long): RowCard {
    val saved = routineOf(row, jobs)
    val open = if (saved != null) buttons(RowPress.OpenRoutine) else emptyList()
    val again = if (saved != null) buttons(RowPress.OpenRoutine, RowPress.Again) else emptyList()
    val card = RowCard(row.text?.ifBlank { null } ?: "Routine", dayLine(row.at ?: row.updatedAt, now))
    val answer = row.str("answer")
    return when (row.str("state")) {
        "done" -> {
            val say = outcomeOf(answer)
            val more = say != null && say != answer?.trim()
            card.copy(say = say, buttons = if (more) open + buttons(RowPress.Open) else open)
        }
        "failed" -> {
            // The error can be the whole output of the run, which its page has.
            val why = firstLine(row.str("error")).ifEmpty { "it gave no reason." }
            card.copy(line = "Failed: $why", tone = LineTone.Bad, buttons = again)
        }
        "asked", "answering" -> card.copy(line = unsent(row, reached) ?: "Running again…", buttons = open)
        "stopped" -> card.copy(line = "Stopped", buttons = again)
        else -> card.copy(buttons = open)
    }
}
