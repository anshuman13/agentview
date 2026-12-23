package no.pradhan.agentview.nativeapp.codex.thread

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.RingState

// The cards Mordin keeps in the thread: a longer job (JobCard.kt), a proposed routine and a routine's result
// (RoutineCard.kt). What a row holds in each state is in docs/assistant.md, Longer jobs and routines.

enum class RowPress(val label: String) {
    Stop("Stop"),
    Answer("Answer"),
    Again("Try again"),
    MakeTask("Make a task"),
    Open("Open"),
    Session("Start session"),
    Change("Change"),
    Start("Start"),
    OpenRoutine("Open routine")
}

// label is the choice when it answers a job.
data class RowButton(val press: RowPress, val label: String = press.label)

internal fun buttons(vararg presses: RowPress) = presses.map { RowButton(it) }

enum class LineTone { Plain, Wait, Bad }

data class StepLine(val text: String, val ring: RingState, val line: String? = null)

// say is Mordin's sentence over the card. aside is a lesser button beside the title. The last button is the likely one.
data class RowCard(
    val title: String,
    val line: String,
    val tone: LineTone = LineTone.Plain,
    val say: String? = null,
    val steps: List<StepLine> = emptyList(),
    val buttons: List<RowButton> = emptyList(),
    val aside: RowButton? = null
)

// Null for a row that is not one of these cards. reached: the last sync got through.
fun rowCard(row: Row, jobs: List<Row>, reached: Boolean, now: Long): RowCard? = when (row.str("kind")) {
    JOB -> jobCard(row, reached, now)
    ROUTINE -> routineCard(row, jobs, reached, now)
    ROUTINE_RUN -> runCard(row, jobs, reached, now)
    else -> null
}

// The card in the row's step field; null when it is missing or cannot be read.
internal inline fun <reified T> cardIn(row: Row): T? =
    row.str("step")?.let { runCatching { protocolJson.decodeFromString<T>(it) }.getOrNull() }

// What you tapped is not with Mordin yet.
internal fun unsent(row: Row, reached: Boolean): String? = when {
    !row.dirty -> null
    reached -> "Sending…"
    else -> "Not sent. It goes when Mordin answers again."
}

private const val OUTCOME_MAX = 400

// The first paragraph of a result.
internal fun outcomeOf(answer: String?): String? {
    val first = answer?.trim()?.split(Regex("\\n\\s*\\n"), limit = 2)?.first()?.trim().orEmpty()
    if (first.length <= OUTCOME_MAX) return first.ifEmpty { null }
    return first.take(OUTCOME_MAX).substringBeforeLast(' ') + "…"
}

private const val LONG_LABEL = 16

// Mordin writes the choices of a job, so they can be too long to stand side by side.
fun ownLines(buttons: List<RowButton>) = buttons.size > 1 && buttons.any { it.label.length > LONG_LABEL }
