package no.pradhan.agentview.nativeapp.codex.jobs

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.atHour
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.overview.SyncPaused
import no.pradhan.agentview.nativeapp.codex.tasks.firstLine
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.sessions.metaLine
import java.time.LocalDate

// shared/chat/crons.ts ChatCron: a repeating check or timer an agent set in a chat. chat is the live chat's id.
@Serializable
data class ChatCron(val chat: String, val text: String = "", val repeats: Boolean = false, val next: Long? = null)

// What the In chats rows need of an open chat, so the page is not drawn again for each new line of a working one.
data class OpenChat(val id: String, val title: String, val session: String, val running: Boolean)

fun openChats(live: List<LiveChat>): List<OpenChat> =
    live.mapNotNull { c -> c.sessionId?.let { OpenChat(c.id, c.title, it, c.running) } }

class RoutineNav(val onTask: (Row) -> Unit, val onOpen: (Row) -> Unit, val onChat: (String) -> Unit)

data class ChatTimer(val chat: OpenChat, val cron: ChatCron)

class RoutineGroups(val routines: List<Row>, val inChats: List<ChatTimer>, val folded: List<Row>)

private val ONCE = Regex("^once (\\d{4}-\\d{2}-\\d{2}) (\\d{1,2}):(\\d{2})$", RegexOption.IGNORE_CASE)

internal fun onceAt(schedule: String): Long? = ONCE.find(schedule)?.destructured?.let { (day, hour, minute) ->
    runCatching { atHour(LocalDate.parse(day), hour.toInt(), minute.toInt()) }.getOrNull()
}

// A one-off that will not run again. The hub turns it off after its run; one with no schedule (a Slack command) runs
// only when it is made. A quiet run is not kept, so a passed time counts too.
fun isFinished(j: Row, own: List<Row>, now: Long): Boolean {
    val running = own.firstOrNull()?.str("status") == "running"
    if (isEnabled(j) || j.long("next_run_at") != null || running) return false
    val schedule = j.str("schedule")?.trim().orEmpty()
    return if (schedule.isEmpty()) own.isNotEmpty() else onceAt(schedule)?.let { it <= now } == true
}

private fun endedAt(j: Row, own: List<Row>) =
    own.firstOrNull()?.long("started_at") ?: onceAt(j.str("schedule")?.trim().orEmpty()) ?: 0L

private fun failed(own: List<Row>) = own.firstOrNull()?.str("status") == "error"

// A one-off that failed is not folded for a day, or its failure would pass unseen.
private fun isFolded(j: Row, own: List<Row>, now: Long): Boolean {
    val run = own.firstOrNull()
    if (isFinished(j, own, now)) return !failed(own) || now - (run?.long("finished_at") ?: 0L) > FAILED_JOB_MS
    return !isEnabled(j) && j.long("next_run_at") == null && run?.str("status") != "running"
}

// Routines by name with the failed ones first, the timers of open chats by their next run, and the folded ones: those
// that are off, then the finished one-offs with the newest first.
fun routineGroups(
    jobs: List<Row>,
    runs: Map<Pair<String, String?>, List<Row>>,
    crons: List<ChatCron>,
    chats: List<OpenChat>,
    now: Long
): RoutineGroups {
    val (folded, routines) = jobs.partition { isFolded(it, runs.of(it), now) }
    val (finished, off) = folded.partition { isFinished(it, runs.of(it), now) }
    val byId = chats.associateBy { it.id }
    return RoutineGroups(
        routines.sortedByDescending { jobState(it, runs.of(it), now) == JobState.Failed },
        crons.mapNotNull { c -> byId[c.chat]?.let { ChatTimer(it, c) } }
            .sortedWith(compareBy({ it.cron.next ?: Long.MAX_VALUE }, { it.chat.title.lowercase() })),
        off + finished.sortedByDescending { endedAt(it, runs.of(it)) }
    )
}

// A row's muted line: a state that is not the usual one, and the rest.
data class RoutineLine(val state: JobState?, val text: String)

fun routineLine(j: Row, own: List<Row>, paused: List<SyncPaused>, now: Long): RoutineLine {
    val state = jobState(j, own, now)
    return when {
        state == JobState.Queued ->
            RoutineLine(state, heldUntil(j, paused, now)?.let { "Usage limit until ${clock(it)}" } ?: "Starts soon")
        state == JobState.Failed && !isFolded(j, own, now) -> {
            val why = firstLine(own.first().str("output")).ifEmpty { describeSchedule(j.str("schedule")) }
            RoutineLine(state, metaLine(nextRun(j, now), why))
        }
        isFinished(j, own, now) ->
            RoutineLine(JobState.Failed.takeIf { failed(own) }, finishedLine(j, own, now))
        state == JobState.Failed || state == JobState.Off ->
            RoutineLine(JobState.Off, describeSchedule(j.str("schedule")))
        !hasPrompt(j) && state != JobState.Running ->
            RoutineLine(state, metaLine(describeSchedule(j.str("schedule")), NO_PROMPT))
        else -> RoutineLine(state, metaLine(describeSchedule(j.str("schedule")), unusualNext(j, now)))
    }
}

// The next run, for a schedule that has no short words.
private fun unusualNext(j: Row, now: Long) =
    if (scheduleWords(j.str("schedule")) == null) nextRun(j, now) else null

private fun nextRun(j: Row, now: Long) = j.long("next_run_at")?.let { "Next ${nextText(it, now)}" }

fun timerLine(c: ChatCron, now: Long): String {
    val at = when {
        c.next == null -> null
        c.next <= now -> "Due now"
        else -> "${if (c.repeats) "Next" else "Once"} ${nextText(c.next, now)}"
    }
    return listOfNotNull(at, c.text.ifEmpty { null }).joinToString(" · ")
}

fun finishedLine(j: Row, own: List<Row>, now: Long): String =
    own.firstOrNull()?.let { runTime(it, now) }?.let { "Ran $it" } ?: describeSchedule(j.str("schedule"))
