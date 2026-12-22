package no.pradhan.agentview.nativeapp.chat.running

import no.pradhan.agentview.nativeapp.app.appCounts
import no.pradhan.agentview.nativeapp.app.countChat
import no.pradhan.agentview.nativeapp.chat.ChatTone
import no.pradhan.agentview.nativeapp.chat.build.BuildRow
import no.pradhan.agentview.nativeapp.chat.build.buildRows
import no.pradhan.agentview.nativeapp.chat.build.openBuilds
import no.pradhan.agentview.nativeapp.chat.build.taskText
import no.pradhan.agentview.nativeapp.chat.chats.OpenChat
import no.pradhan.agentview.nativeapp.chat.chats.openChats
import no.pradhan.agentview.nativeapp.chat.composer.ChecklistItem
import no.pradhan.agentview.nativeapp.chat.composer.checklistDone
import no.pradhan.agentview.nativeapp.chat.composer.visibleChecklist
import no.pradhan.agentview.nativeapp.chat.statusLine
import no.pradhan.agentview.nativeapp.net.BackgroundShell
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SpawnedBuild
import no.pradhan.agentview.nativeapp.ops.Agent
import no.pradhan.agentview.nativeapp.ops.withLiveAgents
import no.pradhan.agentview.nativeapp.sessions.waits
import no.pradhan.agentview.nativeapp.ui.plural

// What the Running line and the Running sheet are made from: the live chat, what is loaded of it and the other chats.
data class RunningFacts(
    val chat: LiveChat,
    val running: Boolean = false,
    val agents: List<Agent> = emptyList(),
    val shells: List<BackgroundShell> = emptyList(),
    val builds: List<SpawnedBuild> = emptyList(),
    val runs: List<ChatRun> = emptyList(),
    val checklist: List<ChecklistItem>? = null,
    val sideSessions: Set<String> = emptySet(),
    val chats: List<LiveChat> = emptyList(),
    val seen: Map<String, Long> = emptyMap()
)

// loaded: its Agent call is in the loaded transcript, so its page can open.
data class RunningAgent(
    val id: String,
    val title: String,
    val step: String,
    val startedAt: Long,
    val loaded: Boolean,
    val stops: Boolean
)

data class RunningBuild(val row: BuildRow, val line: String, val needs: Boolean)

data class SideChat(val id: String, val title: String, val state: String, val tone: ChatTone, val lastActive: Long) {
    val needs get() = tone == ChatTone.Needs
    val open get() = needs || tone == ChatTone.Running
}

// items is empty while the list itself is not loaded; the counts then come from the live chat.
data class ToDo(val items: List<ChecklistItem>, val done: Int, val total: Int)

data class RunningWork(
    val agents: List<RunningAgent> = emptyList(),
    val builds: List<RunningBuild> = emptyList(),
    val sides: List<SideChat> = emptyList(),
    val shells: List<BackgroundShell> = emptyList(),
    val todo: ToDo? = null,
    // The left part of the line, empty when nothing runs in this chat.
    val here: String = "",
    // The right part, empty when no other chat needs you or runs.
    val elsewhere: String = "",
    // The other chats behind the right part, as the Chats sheet lists them.
    val others: List<OpenChat> = emptyList(),
    val needsHere: Boolean = false,
    val needsElsewhere: Boolean = false
) {
    val needsYou get() = needsHere || needsElsewhere
    val isEmpty get() = agents.isEmpty() && builds.isEmpty() && sides.isEmpty() && shells.isEmpty() && todo == null
}

private const val SUBTASK_STARTED = "Started the subtask"

// The sessions this chat's /subtask messages started, from the server's line about each.
fun sideSessions(events: List<ChatEvent>): Set<String> = events
    .filter { it.kind == "system" && it.text.startsWith(SUBTASK_STARTED) }
    .mapNotNullTo(mutableSetOf()) { it.from }

private fun LiveChat.isOneOf(sessions: Set<String>) = sessionId in sessions || firstSession in sessions

// The counts and groups for the line and the sheet. A build or side chat of this chat counts here, not among the
// others.
fun runningWork(f: RunningFacts): RunningWork {
    val children = f.builds.mapNotNull { it.chatId }.toSet()
    val sides = f.chats.filter { it.id != f.chat.id && it.isOneOf(f.sideSessions) }
    val mine = sides.map { it.id }.toSet() + children + f.chat.id
    val others = f.chats.filter { it.id !in mine }
    val counts = appCounts(others.map { countChat(it, f.seen) }, "", 0, emptyList(), emptyMap())
    val work = RunningWork(
        agents = runningAgents(f),
        builds = openBuilds(f.builds).map { runningBuild(it, f) }.sortedBy { !it.needs },
        sides = sides.map(::sideChat).sortedWith(compareBy({ !it.needs }, { !it.open }, { -it.lastActive })),
        shells = f.shells.filter { it.endedAt == null },
        todo = toDo(f)
    )
    return work.copy(
        here = hereText(work, f.running),
        elsewhere = when {
            counts.waiting == 1 -> "1 needs you"
            counts.waiting > 1 -> "${counts.waiting} need you"
            counts.running > 0 -> "${plural(counts.running, "chat")} running"
            else -> ""
        },
        others = openChats(others, f.seen),
        needsHere = work.builds.any { it.needs } || work.sides.any { it.needs },
        needsElsewhere = counts.waiting > 0
    )
}

private fun hereText(w: RunningWork, running: Boolean): String {
    val counts = listOf(
        w.agents.size to "agent",
        w.builds.size to "build",
        w.sides.count { it.open } to "side chat",
        w.shells.size to "command"
    ).filter { it.first > 0 }.joinToString(", ") { (n, noun) -> plural(n, noun) }
    val todo = w.todo?.takeIf { running }?.let { "To do ${it.done} of ${it.total}" }.orEmpty()
    return counts.ifEmpty { todo }
}

private fun runningAgents(f: RunningFacts): List<RunningAgent> {
    val loaded = withLiveAgents(f.agents, f.chat.agentList).associateBy { it.id }
    return f.chat.agentList.map { l ->
        val a = loaded[l.id]
        RunningAgent(
            l.id,
            (a?.description ?: l.description).ifEmpty { "Sub-agent" },
            a?.info?.progress ?: a?.lastStep?.ifEmpty { null } ?: "Working",
            a?.startedAt ?: l.startedAt,
            loaded = a != null,
            stops = a?.group == null
        )
    }
}

// "Running · Task 3 of 11 · <task>"; without the run's task, its last round. A build whose chat waits on an answer
// needs you before its run says so.
private fun runningBuild(b: SpawnedBuild, f: RunningFacts): RunningBuild {
    val row = buildRows(listOf(b)).single()
    val asks = f.chats.any { it.id == b.chatId && it.waits }
    val task = f.runs.lastOrNull { it.id == b.runId }?.task.orEmpty()
    val status = if (asks && !row.needs) "Needs you" else row.status
    val rest = if (task.isEmpty()) listOf(row.meta) else listOf(taskText(b), task)
    return RunningBuild(row, (listOf(status) + rest).filter { it.isNotEmpty() }.joinToString(" · "), row.needs || asks)
}

private fun sideChat(c: LiveChat): SideChat {
    val status = statusLine(c, null)
    return SideChat(
        c.id,
        c.title.ifBlank { "Side chat" },
        if (status.tone == ChatTone.Idle) "Answered" else status.text,
        status.tone,
        c.lastActive
    )
}

private fun toDo(f: RunningFacts): ToDo? {
    if (f.checklist == null) return f.chat.todos?.let { ToDo(emptyList(), it.done, it.total) }
    return visibleChecklist(f.checklist, f.running)?.let { ToDo(it, checklistDone(it), it.size) }
}

// The newest line a command wrote.
fun lastOutput(shell: BackgroundShell): String =
    shell.output.orEmpty().lineSequence().lastOrNull { it.isNotBlank() }?.trim()?.take(OUTPUT_MAX) ?: "No output yet"

private const val OUTPUT_MAX = 160
