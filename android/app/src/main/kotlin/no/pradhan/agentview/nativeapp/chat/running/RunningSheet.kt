package no.pradhan.agentview.nativeapp.chat.running

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.post
import no.pradhan.agentview.nativeapp.app.hub.stopTask
import no.pradhan.agentview.nativeapp.chat.ChatPanels
import no.pradhan.agentview.nativeapp.chat.ChatTone
import no.pradhan.agentview.nativeapp.chat.composer.ChecklistItem
import no.pradhan.agentview.nativeapp.chat.sheetHeight
import no.pradhan.agentview.nativeapp.codex.autopilot.RunActions
import no.pradhan.agentview.nativeapp.codex.autopilot.RunRows
import no.pradhan.agentview.nativeapp.codex.autopilot.activeRun
import no.pradhan.agentview.nativeapp.codex.autopilot.loopNow
import no.pradhan.agentview.nativeapp.codex.autopilot.openChatOf
import no.pradhan.agentview.nativeapp.codex.autopilot.runLine
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.runCmd
import no.pradhan.agentview.nativeapp.ops.Agent
import no.pradhan.agentview.nativeapp.ops.AgentBody
import no.pradhan.agentview.nativeapp.ops.AgentList
import no.pradhan.agentview.nativeapp.ops.agentMeta
import no.pradhan.agentview.nativeapp.ops.elapsed
import no.pradhan.agentview.nativeapp.ops.withLiveAgents
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.DotState
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.RowLabel
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.StatusDot
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.agoShort
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.keepScrollInside
import no.pradhan.agentview.nativeapp.ui.rememberNow
import no.pradhan.agentview.nativeapp.ui.select

// The work of this chat, what needs you first. An open agent swaps the content, so Back returns to the list without
// closing the sheet.
@Composable
internal fun RunningSheet(
    hub: Hub,
    live: LiveChat,
    session: SessionInfo?,
    loaded: List<Agent>,
    work: RunningWork,
    panels: ChatPanels,
    onOpenAgent: (String) -> Unit
) {
    val agents = remember(loaded, live.agentList) { withLiveAgents(loaded, live.agentList) }
    val run by hub.store.state.select(live.id) { activeRun(it.runs, live.id) }
    val shown = panels.shownAgent(agents)
    val canStop = session?.capabilities?.stopTask ?: true
    Sheet(
        onDismiss = { panels.closeRunning() },
        title = shown?.description ?: "Running in this chat",
        padded = false,
        onBack = shown?.let { { panels.agent = null } },
        action = { SheetAction(hub, shown, run, canStop) },
    ) {
        if (shown == null) {
            RunningList(hub, live, work, run, agents, panels, canStop)
        } else {
            ShownAgent(hub, shown, session?.cwd ?: live.cwd, live.id) { id ->
                if (agents.any { it.id == id }) {
                    panels.agent = id
                } else {
                    panels.closeRunning()
                    onOpenAgent(id)
                }
            }
        }
    }
}

@Composable
private fun SheetAction(hub: Hub, shown: Agent?, run: ChatRun?, canStop: Boolean) {
    if (shown == null) {
        run?.let { RunActions(hub, it) }
    } else if (shown.status == "running" && shown.group == null && canStop) {
        StopButton(hub, shown.id, "this agent")
    }
}

@Composable
private fun ShownAgent(hub: Hub, agent: Agent, cwd: String, chat: String, onOpen: (String) -> Unit) {
    val now by rememberNow(agent.status == "running")
    Column {
        Text(
            agentMeta(agent, now),
            Modifier.fillMaxWidth().padding(start = Tokens.listPad, end = Tokens.listPad, bottom = Tokens.sp4),
            style = Type.footnote,
            color = av.fgMuted,
        )
        Box(Modifier.height(sheetHeight()).keepScrollInside()) { AgentBody(hub, agent, cwd, chat, onOpen) }
    }
}

@Composable
private fun RunningList(
    hub: Hub,
    live: LiveChat,
    work: RunningWork,
    run: ChatRun?,
    agents: List<Agent>,
    panels: ChatPanels,
    canStop: Boolean
) {
    val clock = rememberNow(!work.isEmpty)
    val now = { clock.value }
    val scope = rememberCoroutineScope()
    val build = @Composable { b: RunningBuild ->
        BuildRow(hub, b, {
            panels.closeRunning()
            panels.openFile(it, null, live.id, live.sessionId)
        }) {
            panels.closeRunning()
            scope.launch { hub.openChatOf(b.row.chatId.orEmpty(), b.row.sessionId) }
        }
    }
    val side = @Composable { s: SideChat ->
        SideRow(s, now) {
            panels.closeRunning()
            hub.open(s.id)
        }
    }
    val earlier = remember(agents, live.agentList) { agents.filter { a -> live.agentList.none { it.id == a.id } } }
    if (run == null && work.isEmpty && earlier.isEmpty()) EmptyState("Nothing is running", icon = "check")
    NeedsYou(work, build, side)
    run?.let { ThisRun(hub, it, live) }
    if (work.agents.isNotEmpty()) {
        val stops = work.agents.filter { canStop && it.stops }
        SectionHeader("Agents", work.agents.size.toString()) {
            if (stops.size > 1) StopAll(hub, stops)
        }
        Group { Rows(work.agents) { a -> AgentRow(hub, a, now, canStop) { panels.agent = a.id } } }
    }
    Section("Builds", work.builds.filter { !it.needs }) { build(it) }
    Section("Side chats", work.sides.filter { !it.needs }) { side(it) }
    Section("Commands", work.shells) { CommandRow(hub, it, now) }
    work.todo?.let { ToDoList(it) }
    EarlierAgents(earlier, run == null && work.isEmpty, now) { panels.agent = it }
}

@Composable
private fun <T> Section(label: String, rows: List<T>, row: @Composable (T) -> Unit) {
    if (rows.isEmpty()) return
    SectionHeader(label, rows.size.toString())
    Group { Rows(rows, row) }
}

@Composable
private fun <T> Rows(rows: List<T>, row: @Composable (T) -> Unit) = rows.forEachIndexed { i, r ->
    if (i > 0) Hairline(lead = true)
    row(r)
}

@Composable
private fun NeedsYou(
    work: RunningWork,
    build: @Composable (RunningBuild) -> Unit,
    side: @Composable (SideChat) -> Unit
) {
    val builds = work.builds.filter { it.needs }
    val sides = work.sides.filter { it.needs }
    if (builds.isEmpty() && sides.isEmpty()) return
    SectionHeader("Needs you", (builds.size + sides.size).toString(), color = av.warn)
    Group {
        Rows(builds, build)
        if (builds.isNotEmpty() && sides.isNotEmpty()) Hairline(lead = true)
        Rows(sides, side)
    }
}

@Composable
private fun ThisRun(hub: Hub, run: ChatRun, live: LiveChat) {
    val line = listOfNotNull(runLine(run), loopNow(run, live.now).next?.let { "next $it" }).joinToString(" \u00b7 ")
    Text(
        line,
        Modifier.fillMaxWidth().padding(start = Tokens.listPad, end = Tokens.listPad, bottom = Tokens.sp4),
        style = Type.footnote,
        color = av.fgMuted
    )
    RunRows(hub, run, live)
}

@Composable
private fun AgentRow(hub: Hub, a: RunningAgent, now: () -> Long, canStop: Boolean, onOpen: () -> Unit) = ListRow(
    a.title,
    a.step,
    leading = { StatusDot(DotState.Running) },
    trailing = {
        RowLabel(elapsed(now() - a.startedAt))
        if (canStop && a.stops) StopButton(hub, a.id, a.title)
    },
    onClick = onOpen.takeIf { a.loaded }
)

@Composable
private fun StopAll(hub: Hub, agents: List<RunningAgent>) = Button(
    "Stop all",
    { agents.forEach { hub.stopTask(it.id) } },
    variant = ButtonVariant.Plain,
    size = ButtonSize.Sm,
    enabled = !hub.readOnly
)

@Composable
internal fun StopButton(hub: Hub, id: String, what: String) =
    IconBtn("debug-stop", "Stop $what", { hub.stopTask(id) }, enabled = !hub.readOnly)

@Composable
private fun BuildRow(hub: Hub, b: RunningBuild, onSpec: (String) -> Unit, onOpen: () -> Unit) {
    // Gone once tapped, until the build's state changes.
    var sent by remember(b.row.status) { mutableStateOf(false) }
    val resume = b.row.resume?.takeIf { !sent }
    val spec = b.row.spec
    ListRow(
        b.row.title,
        b.line,
        leading = { AvIcon("tools", null, Tokens.icon) },
        below = if (resume == null && spec == null) {
            null
        } else {
            {
                resume?.let { r ->
                    Button(r.label, {
                        hub.post(runCmd(r.run, "resume"), r.chat)
                        sent = true
                    }, variant = ButtonVariant.Filled, size = ButtonSize.Sm)
                }
                spec?.let { Button("Open spec", { onSpec(it) }, size = ButtonSize.Sm) }
            }
        },
        onClick = onOpen
    )
}

@Composable
private fun SideRow(s: SideChat, now: () -> Long, onOpen: () -> Unit) = ListRow(
    s.title,
    s.state,
    leading = {
        StatusDot(
            when (s.tone) {
                ChatTone.Needs, ChatTone.Warn -> DotState.Warn
                ChatTone.Failed -> DotState.Bad
                ChatTone.Running -> DotState.Running
                ChatTone.Idle -> DotState.Ok
            }
        )
    },
    trailing = { RowLabel(agoShort(s.lastActive, now())) },
    onClick = onOpen
)

@Composable
private fun ToDoList(todo: ToDo) {
    SectionHeader("To do", "${todo.done} of ${todo.total}")
    if (todo.items.isEmpty()) return
    Group { Rows(todo.items) { ToDoRow(it) } }
}

@Composable
private fun ToDoRow(t: ChecklistItem) {
    val done = t.status == "completed"
    val doing = t.status == "in_progress"
    ListRow(
        if (doing) t.activeForm.ifEmpty { t.content } else t.content,
        if (doing) "In progress" else null,
        leading = {
            AvIcon(if (done) "check" else "circle-large", if (done) "Done" else "To do", Tokens.icon)
        },
        strike = done,
        compact = true
    )
}

@Composable
private fun EarlierAgents(agents: List<Agent>, alone: Boolean, now: () -> Long, onOpen: (String) -> Unit) {
    if (agents.isEmpty()) return
    var picked by remember { mutableStateOf<Boolean?>(null) }
    val open = picked ?: alone
    SectionHeader("Earlier agents", agents.size.toString(), open = open, onToggle = { picked = !open })
    if (open) AgentList(agents, now, onOpen)
}
