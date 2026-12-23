package no.pradhan.agentview.nativeapp.codex.thread

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.chat.composer.IMAGE_MARK
import no.pradhan.agentview.nativeapp.codex.AskMode
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.askMode
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.plural

// A longer job: one card with its steps, its question to you and its result.

@Serializable
data class JobStep(val text: String = "", val done: Boolean = false)

@Serializable
data class JobAsk(val text: String = "", val choices: List<String> = emptyList())

@Serializable
data class JobSession(val title: String = "", val prompt: String = "")

@Serializable
data class JobData(
    val title: String? = null,
    val steps: List<JobStep> = emptyList(),
    val now: String? = null,
    val ask: JobAsk? = null,
    val session: JobSession? = null,
    @SerialName("started_at") val startedAt: Long? = null,
    @SerialName("ended_at") val endedAt: Long? = null
)

private const val TITLE_MAX = 60
private const val MAX_CHOICES = 2
private const val NOT_FINISHED = "Mordin could not finish this."

fun jobData(row: Row): JobData = cardIn<JobData>(row) ?: JobData()

fun jobTitle(row: Row, data: JobData = jobData(row)): String =
    data.title?.ifBlank { null } ?: row.text?.take(TITLE_MAX)?.trim()?.ifEmpty { null } ?: "Job"

internal fun jobCard(row: Row, reached: Boolean, now: Long): RowCard {
    val data = jobData(row)
    val card = RowCard(jobTitle(row, data), "")
    return when (row.str("state")) {
        "asked" -> card.copy(
            line = unsent(row, reached) ?: "Starts soon",
            steps = stepLines(data, running = false),
            buttons = buttons(RowPress.Stop)
        )
        "answering" -> card.copy(
            line = progress(data, now),
            steps = stepLines(data, running = true),
            buttons = buttons(RowPress.Stop)
        )
        WAITING -> card.copy(
            line = "Waiting for you",
            tone = LineTone.Wait,
            say = data.ask?.text,
            buttons = data.ask?.choices.orEmpty().take(MAX_CHOICES).map { RowButton(RowPress.Answer, it) },
            aside = RowButton(RowPress.Stop)
        )
        "done" -> doneCard(card, row, data, now)
        "failed" -> card.copy(
            line = "Failed: ${failure(row, now, NOT_FINISHED)}",
            tone = LineTone.Bad,
            buttons = buttons(RowPress.Again)
        )
        "stopped" -> card.copy(line = unsent(row, reached) ?: "Stopped", buttons = buttons(RowPress.Again))
        else -> card
    }
}

// "Started 11:20 · 2 of 3 done".
private fun progress(data: JobData, now: Long): String = listOfNotNull(
    data.startedAt?.let { "Started ${timeOf(it, now)}" } ?: "Started",
    if (data.steps.isEmpty()) null else "${data.steps.count { it.done }} of ${data.steps.size} done"
).joinToString(" · ")

private fun timeOf(at: Long, now: Long) = if (sameDay(at, now)) clock(at) else dayLine(at, now)

// What it looks at right now stands under the first step that is not done, or on its own when there is none.
private fun stepLines(data: JobData, running: Boolean): List<StepLine> {
    val at = if (running) data.steps.indexOfFirst { !it.done } else -1
    val lines = data.steps.mapIndexed { i, s ->
        when {
            s.done -> StepLine(s.text, RingState.Done)
            i == at -> StepLine(s.text, RingState.Working, data.now)
            else -> StepLine(s.text, RingState.Task)
        }
    }
    val alone = data.now?.takeIf { running && at < 0 } ?: return lines
    return lines + StepLine(alone, RingState.Working)
}

// Work on code did not run: it is only offered as a session.
private fun doneCard(card: RowCard, row: Row, data: JobData, now: Long): RowCard {
    val say = outcomeOf(row.str("answer"))
    if (data.session != null && data.startedAt == null) {
        return card.copy(line = "A session on your Mac", say = say, buttons = buttons(RowPress.Session))
    }
    val line = listOfNotNull(
        data.steps.size.takeIf { it > 0 }?.let { plural(it, "step") },
        data.endedAt?.let { timeOf(it, now) },
        data.session?.let { "with a session to start" }
    ).joinToString(" · ").ifEmpty { "Done" }
    val made = row.str("item_id") != null
    return card.copy(
        line = line,
        say = say,
        buttons = if (made) buttons(RowPress.Open) else buttons(RowPress.MakeTask, RowPress.Open)
    )
}

// The job whose question the box answers: the one that asked last.
fun waitingJob(rows: List<Row>, profile: String?): Row? = rows
    .filter { !it.deleted && it.str("kind") == JOB && it.str("state") == WAITING }
    .filter { (profile == null || it.profile == profile) && jobData(it).ask != null }
    .maxByOrNull { it.times["state"] ?: it.updatedAt }

// Typed text is the answer until the chip is tapped. Only a chat can look at a photo.
fun answersJob(text: String, picked: AskMode?, job: Row?) =
    job != null && picked == null && !IMAGE_MARK.containsMatchIn(text)

// A tap on the chip. While a job waits it goes round: the answer, what the text reads as, the other one.
fun nextPick(text: String, picked: AskMode?, job: Row?): AskMode? {
    val reads = askMode(text, null)
    return when {
        job == null -> askMode(text, picked).other
        picked == null -> reads
        picked == reads -> reads.other
        else -> null
    }
}
