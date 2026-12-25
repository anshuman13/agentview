package no.pradhan.agentview.nativeapp.chat.running

import no.pradhan.agentview.nativeapp.app.appCounts
import no.pradhan.agentview.nativeapp.app.countChat
import no.pradhan.agentview.nativeapp.chat.agents.Agent
import no.pradhan.agentview.nativeapp.chat.agents.withLiveAgents
import no.pradhan.agentview.nativeapp.net.BackgroundShell
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.sessions.NeedsRow
import no.pradhan.agentview.nativeapp.sessions.needsYou
import no.pradhan.agentview.nativeapp.sessions.waits
import no.pradhan.agentview.nativeapp.ui.plural

data class RunningAgent(val id: String, val step: String, val startedAt: Long)

// What the line above the box says of the work of this chat and of the other chats.
data class RunningWork(
    val agents: List<RunningAgent> = emptyList(),
    // The right part, empty when no other chat needs you or runs.
    val elsewhere: String = "",
    // The other chats behind the right part, as the Chats sheet lists them.
    val others: List<NeedsRow> = emptyList(),
    // A side chat of this chat, or a build it started, waits for you.
    val needsHere: Boolean = false,
    val needsElsewhere: Boolean = false
)

// children: the side chats of the chat and the builds it started, which are not among the other chats.
fun runningWork(
    chat: LiveChat,
    chats: List<LiveChat> = emptyList(),
    children: List<LiveChat> = emptyList(),
    agents: List<Agent> = emptyList()
): RunningWork {
    val mine = children.map { it.id }.toSet() + chat.id
    val others = chats.filter { it.id !in mine }
    val counts = appCounts(others.map(::countChat), "", 0, emptyList(), emptyMap())
    return RunningWork(
        runningAgents(chat, agents),
        elsewhere = when {
            counts.waiting == 1 -> "1 needs you"
            counts.waiting > 1 -> "${counts.waiting} need you"
            counts.running > 0 -> "${plural(counts.running, "chat")} running"
            else -> ""
        },
        others = needsYou(others),
        needsHere = children.any { it.waits },
        needsElsewhere = counts.waiting > 0
    )
}

private fun runningAgents(chat: LiveChat, agents: List<Agent>): List<RunningAgent> {
    val loaded = withLiveAgents(agents, chat.agentList).associateBy { it.id }
    return chat.agentList.map { l ->
        val a = loaded[l.id]
        val step = a?.info?.progress ?: a?.lastStep?.ifEmpty { null } ?: "Working"
        RunningAgent(l.id, step, a?.startedAt ?: l.startedAt)
    }
}

internal fun shellLabel(s: BackgroundShell) = s.label.ifEmpty { s.command.orEmpty() }.ifEmpty { "Shell command" }

// The newest command left running that the chat waits for.
fun waitedCommand(session: SessionInfo?): BackgroundShell? =
    session?.shells?.filter { it.endedAt == null && !it.stays }?.maxByOrNull { it.startedAt }
