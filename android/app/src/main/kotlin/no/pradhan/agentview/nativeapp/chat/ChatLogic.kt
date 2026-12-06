package no.pradhan.agentview.nativeapp.chat

import no.pradhan.agentview.nativeapp.chat.transcript.firstLine
import no.pradhan.agentview.nativeapp.codex.autopilot.nextRoundText
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.dayLabel
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.jobs.money
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.LiveAgent
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.unbilledText
import no.pradhan.agentview.nativeapp.ops.Agent
import no.pradhan.agentview.nativeapp.ui.agoShort
import no.pradhan.agentview.nativeapp.ui.plural

// The chat header line (web runLogic headerState), checked by shared/fixtures/chat-state.json.
data class StatusLine(val text: String, val tone: ChatTone)
enum class ChatTone { Running, Needs, Failed, Warn, Idle }

fun statusLine(live: LiveChat, session: SessionInfo?): StatusLine = when {
    live.pending > 0 -> StatusLine("Needs you", ChatTone.Needs)
    live.failed -> StatusLine("Failed", ChatTone.Failed)
    live.stalled -> StatusLine("No activity for 10 min", ChatTone.Failed)
    (session?.running ?: live.running) -> StatusLine(runningText(live), ChatTone.Running)
    live.agentList.isNotEmpty() -> StatusLine("Running · ${plural(live.agentList.size, "agent")}", ChatTone.Running)
    live.run?.state == "paused" -> StatusLine(
        live.run.why?.takeIf {
            it.isNotEmpty()
        }?.let { "Paused · $it" } ?: "Paused",
        ChatTone.Warn
    )
    live.run != null -> StatusLine(nextRoundText(live.run.nextAt), ChatTone.Idle)
    else -> StatusLine("Idle", ChatTone.Idle)
}

// The agents chip beside the status line (web runLogic agentChipCount): while agents run, the running count the line
// shows; else every agent in the chat.
fun agentChipCount(all: Int, running: Int) = if (running > 0) running else all

// The chip's word: the count once, so "Agents" when the status line beside it already reads "Running · 2 agents";
// "Run" when the chat has no agents but a run.
fun agentChipLabel(agents: Int, line: String) = when {
    agents == 0 -> "Run"
    line.endsWith("· ${plural(agents, "agent")}") -> "Agents"
    else -> plural(agents, "agent")
}

// The time of the last reply beside "Idle" (web brief/time.ts): under an hour "5m", today "14:20", else "3 Nov 14:20".
fun replyTime(at: Long, now: Long): String = when {
    now - at < HOUR_MS -> agoShort(at, now)
    dayStart(at) == dayStart(now) -> clock(at)
    else -> "${dayLabel(at)} ${clock(at)}"
}

// Running agents whose Agent call is not loaded yet (web AgentsPane unseen).
fun unseenAgents(running: List<LiveAgent>, agents: List<Agent>) = running.filter { r -> agents.none { it.id == r.id } }

// What a screen reader hears when a turn ends (web composerLogic turnEnd), checked by shared/fixtures/turn-end.json.
fun turnEnd(events: List<ChatEvent>, label: String): String {
    for (e in events.asReversed()) {
        if (e.kind == "user") break
        if (e.kind == "assistant" && e.parent == null && e.text.isNotBlank()) return "$label: ${e.text}"
        if (e.kind == "result" && e.isError) return "$label stopped: ${e.text}"
    }
    return "$label finished"
}

// The line under a failed chat's transcript (web failedLine): the turnEnd text cut to its first line, null when the
// turn did not end in an error.
fun failedLine(events: List<ChatEvent>, label: String): String? {
    val end = turnEnd(events, label)
    val prefix = "$label stopped:"
    return if (end.startsWith(prefix)) "$prefix ${firstLine(end.removePrefix(prefix))}".trimEnd() else null
}

// What a running chat is doing: its status, or Working while it has none.
fun runningText(live: LiveChat) = live.status.takeIf { it != "Idle" }.orEmpty().ifBlank { "Working" }

fun costLabel(cost: Double, billing: String = "usd") = unbilledText(billing) ?: if (cost > 0) money(cost) else ""

private const val HOUR_MS = 3_600_000
