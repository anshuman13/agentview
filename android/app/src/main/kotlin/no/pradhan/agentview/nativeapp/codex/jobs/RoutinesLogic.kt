package no.pradhan.agentview.nativeapp.codex.jobs

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.atHour
import no.pradhan.agentview.nativeapp.net.LiveChat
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

class RoutineGroups(val routines: List<Row>, val inChats: List<ChatTimer>, val finished: List<Row>)

private val ONCE = Regex("^once (\\d{4}-\\d{2}-\\d{2}) (\\d{1,2}):(\\d{2})$", RegexOption.IGNORE_CASE)

private fun onceAt(schedule: String): Long? = ONCE.find(schedule)?.destructured?.let { (day, hour, minute) ->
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

// Routines by name, the timers of open chats by their next run, and the finished one-offs with the newest first.
fun routineGroups(
    jobs: List<Row>,
    runs: Map<Pair<String, String?>, List<Row>>,
    crons: List<ChatCron>,
    chats: List<OpenChat>,
    now: Long
): RoutineGroups {
    val (finished, routines) = jobs.partition { isFinished(it, runs.of(it), now) }
    val byId = chats.associateBy { it.id }
    return RoutineGroups(
        routines,
        crons.mapNotNull { c -> byId[c.chat]?.let { ChatTimer(it, c) } }
            .sortedWith(compareBy({ it.cron.next ?: Long.MAX_VALUE }, { it.chat.title.lowercase() })),
        finished.sortedByDescending { endedAt(it, runs.of(it)) }
    )
}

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
