package no.pradhan.agentview.nativeapp.chat

import no.pradhan.agentview.nativeapp.chat.later.laterRow
import no.pradhan.agentview.nativeapp.chat.transcript.firstLine
import no.pradhan.agentview.nativeapp.codex.autopilot.nextRoundText
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.ui.plural

// The chat header line (web runLogic headerState), checked by shared/fixtures/chat-state.json.
data class StatusLine(val text: String, val tone: ChatTone)
enum class ChatTone { Running, Needs, Failed, Warn, Idle }

internal val IDLE = StatusLine("Idle", ChatTone.Idle)

fun statusLine(live: LiveChat, session: SessionInfo?): StatusLine = asksLine(live) ?: turnLine(live, session)

private fun asksLine(live: LiveChat): StatusLine? = when {
    live.pending > 0 -> StatusLine("Needs you", ChatTone.Needs)
    live.later != null -> StatusLine(laterRow(live.later, System.currentTimeMillis()), ChatTone.Idle)
    else -> null
}

private fun turnLine(live: LiveChat, session: SessionInfo?): StatusLine = when {
    live.failed -> StatusLine("Failed", ChatTone.Failed)
    live.stalled -> StatusLine("No activity for 10 min", ChatTone.Failed)
    session?.compacting == true -> StatusLine("Compacting", ChatTone.Running)
    (session?.running ?: live.running) -> StatusLine("Working", ChatTone.Running)
    live.agentList.isNotEmpty() -> StatusLine("Running · ${plural(live.agentList.size, "agent")}", ChatTone.Running)
    live.commands > 0 -> StatusLine("Running · ${plural(live.commands, "command")}", ChatTone.Running)
    live.run?.state == "paused" -> StatusLine(
        live.run.why?.takeIf {
            it.isNotEmpty()
        }?.let { "Paused · $it" } ?: "Paused",
        ChatTone.Warn
    )
    live.run != null -> StatusLine(nextRoundText(live.run.nextAt), ChatTone.Idle)
    else -> IDLE
}

// How long a turn has worked, in whole minutes, "" in its first one.
fun workedMinutes(ms: Long): String {
    val m = (ms / MINUTE_MS).toInt()
    return when {
        m < 1 -> ""
        m < MINUTES_PER_HOUR -> " ${m}m"
        else -> " ${m / MINUTES_PER_HOUR}h ${m % MINUTES_PER_HOUR}m"
    }
}

// What a screen reader hears when a turn ends (web composerLogic turnEnd), checked by shared/fixtures/turn-end.json.
fun turnEnd(events: List<ChatEvent>, label: String): String {
    for (e in events.asReversed()) {
        if (e.kind == "user") break
        if (e.kind == "assistant" && e.parent == null && e.text.isNotBlank()) return e.text
        if (e.kind == "result" && e.isError) return stopped(e.text, label)
    }
    return "Finished"
}

// A text that names the agent itself stands alone.
private fun stopped(text: String, label: String) =
    if (text.trimStart().startsWith(label)) text else "The agent stopped: $text"

// The line under a failed chat's transcript: the turnEnd text cut to its first line, null when the turn did not end in
// an error.
fun failedLine(events: List<ChatEvent>, label: String): String? {
    val last = events.asReversed().takeWhile { it.kind != "user" }.firstOrNull {
        (it.kind == "assistant" && it.parent == null && it.text.isNotBlank()) || (it.kind == "result" && it.isError)
    }
    return last?.takeIf { it.kind == "result" }?.let { stopped(firstLine(it.text), label).trimEnd() }
}

fun runningText(live: LiveChat) = live.status.takeIf { it != "Idle" }.orEmpty().ifBlank { "Working" }

private const val MINUTE_MS = 60_000L
private const val MINUTES_PER_HOUR = 60
