package no.pradhan.agentview.nativeapp.chat.running

import no.pradhan.agentview.nativeapp.app.appCounts
import no.pradhan.agentview.nativeapp.app.countChat
import no.pradhan.agentview.nativeapp.chat.ChatTone
import no.pradhan.agentview.nativeapp.chat.agents.Agent
import no.pradhan.agentview.nativeapp.chat.agents.withLiveAgents
import no.pradhan.agentview.nativeapp.chat.build.BuildRow
import no.pradhan.agentview.nativeapp.chat.build.buildRows
import no.pradhan.agentview.nativeapp.chat.build.openBuilds
import no.pradhan.agentview.nativeapp.chat.build.taskText
import no.pradhan.agentview.nativeapp.chat.composer.ChecklistItem
import no.pradhan.agentview.nativeapp.chat.composer.checklistDone
import no.pradhan.agentview.nativeapp.chat.composer.visibleChecklist
import no.pradhan.agentview.nativeapp.chat.statusLine
import no.pradhan.agentview.nativeapp.chat.work.plainTitle
import no.pradhan.agentview.nativeapp.codex.autopilot.activeRun
import no.pradhan.agentview.nativeapp.net.BackgroundShell
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.SpawnedBuild
import no.pradhan.agentview.nativeapp.sessions.ChatState
import no.pradhan.agentview.nativeapp.sessions.NeedsRow
import no.pradhan.agentview.nativeapp.sessions.needsState
import no.pradhan.agentview.nativeapp.sessions.needsYou
import no.pradhan.agentview.nativeapp.sessions.waits
import no.pradhan.agentview.nativeapp.ui.plural

// What the Running line and the Running sheet are made from: the live chat, what is loaded of it and the other chats.
data class RunningFacts(
    val chat: LiveChat,
    val running: Boolean = false,
    val agents: List<Agent> = emptyList(),
    val builds: List<SpawnedBuild> = emptyList(),
    val runs: List<ChatRun> = emptyList(),
    val checklist: List<ChecklistItem>? = null,
    val sides: List<LiveChat> = emptyList(),
    val chats: List<LiveChat> = emptyList(),
    val shells: List<BackgroundShell> = emptyList()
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

// A command left running in the background, with the last line it wrote.
data class RunningCommand(val id: String, val title: String, val line: String, val startedAt: Long)

data class RunningBuild(val row: BuildRow, val line: String, val needs: Boolean)

data class SideChat(
    val id: String,
    val title: String,
    val state: String,
    val tone: ChatTone,
    val lastActive: Long,
    // Answered since you last looked.
    val unread: Boolean = false
) {
    val needs get() = tone == ChatTone.Needs
    val open get() = needs || unread || tone == ChatTone.Running
}

// items is empty while the list itself is not loaded; the counts then come from the live chat.
data class ToDo(val items: List<ChecklistItem>, val done: Int, val total: Int)

data class RunningWork(
    val agents: List<RunningAgent> = emptyList(),
    // Those on a task of this chat's own build. Its tasks show them, so the line does not count them.
    val helpers: List<RunningAgent> = emptyList(),
    val builds: List<RunningBuild> = emptyList(),
    val sides: List<SideChat> = emptyList(),
    val commands: List<RunningCommand> = emptyList(),
    val todo: ToDo? = null,
    // The left part of the line, empty when nothing runs in this chat.
    val here: String = "",
    // The right part, empty when no other chat needs you or runs.
    val elsewhere: String = "",
    // The other chats behind the right part, as the Chats sheet lists them.
    val others: List<NeedsRow> = emptyList(),
    val needsHere: Boolean = false,
    val needsElsewhere: Boolean = false
) {
    val needsYou get() = needsHere || needsElsewhere
    val allAgents get() = agents + helpers
    val isEmpty get() =
        allAgents.isEmpty() && builds.isEmpty() && sides.isEmpty() && commands.isEmpty() && todo == null
}

// The counts and groups for the line and the sheet. A build or side chat of this chat counts here, not among the
// others.
fun runningWork(f: RunningFacts): RunningWork {
    val children = f.builds.mapNotNull { it.chatId }.toSet()
    val mine = f.sides.map { it.id }.toSet() + children + f.chat.id
    val others = f.chats.filter { it.id !in mine }
    val ownBuild = activeRun(f.runs, f.chat.id)?.kind == "build"
    val (helpers, agents) = runningAgents(f).partition { ownBuild && ON_TASK.containsMatchIn(it.title) }
    val counts = appCounts(others.map(::countChat), "", 0, emptyList(), emptyMap())
    val work = RunningWork(
        agents = agents,
        helpers = helpers,
        builds = openBuilds(f.builds).map { runningBuild(it, f) }.sortedBy { !it.needs },
        sides = f.sides.map(::sideChat)
            .sortedWith(compareBy({ !it.needs }, { !it.open }, { -it.lastActive })),
        commands = f.shells.filter { it.endedAt == null }.map(::runningCommand),
        todo = toDo(f)
    )
    return work.copy(
        here = hereText(if (ownBuild) work.copy(todo = null) else work, f),
        elsewhere = when {
            counts.waiting == 1 -> "1 needs you"
            counts.waiting > 1 -> "${counts.waiting} need you"
            counts.running > 0 -> "${plural(counts.running, "chat")} running"
            else -> ""
        },
        others = needsYou(others),
        needsHere = work.builds.any { it.needs } || work.sides.any { it.needs },
        needsElsewhere = counts.waiting > 0
    )
}

// shared/build/flow.ts helperTask: "Task 7: Header" is what a build calls the helper on it.
private val ON_TASK = Regex("""^Task \d+\b""", RegexOption.IGNORE_CASE)

// A build that is all that runs says its task; anything else is counted.
private fun hereText(w: RunningWork, f: RunningFacts): String {
    val counts = listOf(
        w.agents.size to "agent",
        w.builds.size to "build",
        w.sides.count { it.open } to "side chat",
        w.commands.size to "command"
    ).filter { it.first > 0 }.joinToString(", ") { (n, noun) -> plural(n, noun) }
    val todo = w.todo?.takeIf { f.running }?.let { "To do ${it.done} of ${it.total}" }.orEmpty()
    val task = openBuilds(f.builds).singleOrNull()?.let(::taskText).orEmpty()
    return if (counts == "1 build" && task.isNotEmpty()) "Build: ${task.lowercase()}" else counts.ifEmpty { todo }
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
    val task = f.runs.lastOrNull { it.id == b.runId }?.task?.let(::plainTitle).orEmpty()
    val status = if (asks && !row.needs) "Needs you" else row.status
    val rest = if (task.isEmpty()) listOf(row.meta) else listOf(taskText(b), task)
    return RunningBuild(row, (listOf(status) + rest).filter { it.isNotEmpty() }.joinToString(" · "), row.needs || asks)
}

private fun runningCommand(s: BackgroundShell) = RunningCommand(
    s.toolUseId,
    shellLabel(s),
    s.output.orEmpty().lines().map { it.trim() }.lastOrNull { it.isNotEmpty() }?.take(OUTPUT_MAX) ?: "No output yet",
    s.startedAt
)

internal fun shellLabel(s: BackgroundShell) = s.label.ifEmpty { s.command.orEmpty() }.ifEmpty { "Shell command" }

// The newest command left running that the chat waits for.
fun waitedCommand(session: SessionInfo?): BackgroundShell? =
    session?.shells?.filter { it.endedAt == null && !it.stays }?.maxByOrNull { it.startedAt }

private const val OUTPUT_MAX = 160

private fun sideChat(c: LiveChat): SideChat {
    val status = statusLine(c, null)
    return SideChat(
        c.id,
        c.title.ifBlank { "Side chat" },
        if (status.tone == ChatTone.Idle && c.later == null) "Answered" else status.text,
        status.tone,
        c.lastActive,
        c.needsState() == ChatState.Done
    )
}

private fun toDo(f: RunningFacts): ToDo? {
    if (f.checklist == null) return f.chat.todos?.let { ToDo(emptyList(), it.done, it.total) }
    return visibleChecklist(f.checklist, f.running)?.let { ToDo(it, checklistDone(it), it.size) }
}
