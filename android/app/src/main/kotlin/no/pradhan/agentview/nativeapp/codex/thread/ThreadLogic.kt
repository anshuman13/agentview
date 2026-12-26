package no.pradhan.agentview.nativeapp.codex.thread

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNull
import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.SYNCED_FIELDS
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.edited
import no.pradhan.agentview.nativeapp.codex.overview.briefsByDay
import no.pradhan.agentview.nativeapp.codex.told.TELL
import no.pradhan.agentview.nativeapp.net.protocolJson
import java.util.UUID

// The rules of the thread with Mordin: which rows show in what order, and what each one says or offers. The fields and
// who writes them are in docs/assistant.md, Thread.

const val THREAD_PAGE = 50
const val SYNC_EVERY_MS = 30_000L
private const val SYNC_ASKING_MS = 2_000L

private const val THREAD = "thread"
private const val QUESTION = "question"
private const val TASK = "task"
internal const val JOB = "job"
internal const val ROUTINE = "routine"
internal const val ROUTINE_RUN = "routine_run"

private const val ASKED = "asked"
private const val ANSWERING = "answering"
private const val STOPPED = "stopped"
internal const val WAITING = "waiting"
internal const val PROPOSED = "proposed"

val STOP = mapOf<String, Any?>("state" to STOPPED)
val ASK_AGAIN = mapOf<String, Any?>("state" to ASKED)

private fun threadRow(id: String, profile: String, now: Long, values: Map<String, Any?>): Row {
    val fields = SYNCED_FIELDS.getValue(THREAD).associateWith { JsonNull }
    return edited(Row(THREAD, id, profile, updatedAt = now, f = fields), values + ("at" to now), now)
}

fun newQuestion(text: String, profile: String, now: Long, id: String = UUID.randomUUID().toString()) =
    threadRow(id, profile, now, mapOf("kind" to QUESTION, "text" to text) + ASK_AGAIN)

// The card has the time of its task, so any later edit of the task shows as one.
// typed is what was in the box.
fun newTaskCard(task: Row, typed: String? = null) =
    threadRow(task.id, task.profile, task.updatedAt, mapOf("kind" to TASK, "item_id" to task.id, "text" to typed))

// One message of the thread: a question with its answer, the card of a task, a job or a routine, or Mordin's greeting
// with the day's morning briefs, of which row is the first. opensDay: the first one of its day.
data class Message(
    val row: Row,
    val task: Row? = null,
    val opensDay: Boolean = false,
    val briefs: List<Row> = emptyList()
) {
    val key get() = row.key
    val at get() = row.at ?: row.long("to_at") ?: row.updatedAt

    // A task that was moved takes its card along.
    val profile get() = (task ?: row).profile
}

private fun messageOf(row: Row, tasks: Map<String, Row>): Message? = when (row.str("kind")) {
    QUESTION, JOB, ROUTINE, ROUTINE_RUN, TELL -> Message(row)
    TASK -> tasks[row.str("item_id")]?.let { Message(row, it) }
    else -> null
}

// The messages of one profile, or of both, the oldest first. A day with a morning brief opens with it. A card whose
// task is gone goes too, and a kind this app does not know is left out.
fun threadOf(
    rows: List<Row>,
    items: List<Row>,
    profile: String?,
    briefs: List<Row> = emptyList()
): List<Message> {
    val tasks = items.filterNot { it.deleted }.associateBy { it.id }
    val greetings = briefsByDay(briefs, profile).values.map { Message(it.first(), briefs = it) }
    val said = rows.filterNot { it.deleted }.mapNotNull { messageOf(it, tasks) }
        .filter { profile == null || it.profile == profile }
    val shown = (greetings + said)
        .sortedWith(compareBy({ dayStart(it.at) }, { it.briefs.isEmpty() }, { it.at }, { it.key }))
    return shown.mapIndexed { i, m -> m.copy(opensDay = i == 0 || !sameDay(shown[i - 1].at, m.at)) }
}

// How many messages show once the reader is near the oldest of them.
fun moreMessages(shown: Int, total: Int) = if (shown < total) shown + THREAD_PAGE else shown

// What stands under a question.
sealed interface Reply {
    data class Working(val step: String) : Reply

    data object NotSent : Reply

    data class Answer(val text: String) : Reply

    data class Failed(val why: String) : Reply

    data object Stopped : Reply
}

private const val THINKING = "Thinking…"

// reached: the last sync got through to the hub.
fun replyOf(row: Row, reached: Boolean, now: Long): Reply = when (row.str("state")) {
    ASKED -> when {
        !row.dirty -> Reply.Working(THINKING)
        reached -> Reply.Working("Sending…")
        else -> Reply.NotSent
    }
    ANSWERING -> Reply.Working(row.str("step") ?: THINKING)
    STOPPED -> Reply.Stopped
    "done" -> Reply.Answer(row.str("answer").orEmpty())
    else -> Reply.Failed(failure(row, now))
}

private fun isRunning(row: Row, vararg kinds: String) =
    !row.deleted && row.str("kind") in kinds && (row.str("state") == ASKED || row.str("state") == ANSWERING)

// A job runs beside the questions, so it holds none back.
private fun isOpen(row: Row) = isRunning(row, QUESTION)

// It has its answer, or will get none.
fun isSettled(row: Row) = !isOpen(row)

fun syncEvery(rows: List<Row>) = if (rows.any { isRunning(it, QUESTION, JOB) }) SYNC_ASKING_MS else SYNC_EVERY_MS

// The question Stop ends: the one being answered, else the first that waits. One that is not sent does not run.
fun runningQuestion(rows: List<Row>, profile: String?, reached: Boolean): Row? = rows
    .filter { isOpen(it) && (profile == null || it.profile == profile) && (reached || !it.dirty) }
    .minWithOrNull(compareBy({ it.str("state") != ANSWERING }, { it.at }))

// Until the task is changed, done or a day old. A field's time is when it was last written.
fun canUndo(m: Message, now: Long): Boolean {
    val task = m.task ?: return false
    return task.status == "open" && now - m.at < DAY_MS && task.times.values.all { it <= m.at }
}

@Serializable
data class Source(val type: String, val id: String? = null, val title: String = "", val url: String? = null)

fun sourcesOf(row: Row): List<Source> = row.str("sources")?.let {
    runCatching { protocolJson.decodeFromString<List<Source>>(it) }.getOrNull()
}.orEmpty()
