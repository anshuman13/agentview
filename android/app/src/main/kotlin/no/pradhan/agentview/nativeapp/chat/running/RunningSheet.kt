package no.pradhan.agentview.nativeapp.chat.running

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.SpecLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.post
import no.pradhan.agentview.nativeapp.app.hub.runControl
import no.pradhan.agentview.nativeapp.app.hub.showDesign
import no.pradhan.agentview.nativeapp.app.hub.stopTask
import no.pradhan.agentview.nativeapp.chat.ChatPanels
import no.pradhan.agentview.nativeapp.chat.ChatTone
import no.pradhan.agentview.nativeapp.chat.composer.ChecklistItem
import no.pradhan.agentview.nativeapp.chat.design.designRun
import no.pradhan.agentview.nativeapp.chat.work.buildRun
import no.pradhan.agentview.nativeapp.chat.work.openSavedOver
import no.pradhan.agentview.nativeapp.chat.work.openWork
import no.pradhan.agentview.nativeapp.codex.autopilot.BUILD_APPROVE
import no.pradhan.agentview.nativeapp.codex.autopilot.RunActions
import no.pradhan.agentview.nativeapp.codex.autopilot.RunRows
import no.pradhan.agentview.nativeapp.codex.autopilot.SHOW_DESIGN
import no.pradhan.agentview.nativeapp.codex.autopilot.activeRun
import no.pradhan.agentview.nativeapp.codex.autopilot.asksDesign
import no.pradhan.agentview.nativeapp.codex.autopilot.hasDesign
import no.pradhan.agentview.nativeapp.codex.autopilot.loopNow
import no.pradhan.agentview.nativeapp.codex.autopilot.runLine
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.runCmd
import no.pradhan.agentview.nativeapp.ops.Agent
import no.pradhan.agentview.nativeapp.ops.AgentList
import no.pradhan.agentview.nativeapp.ops.elapsed
import no.pradhan.agentview.nativeapp.ops.withLiveAgents
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chevron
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
    val canStop = session?.capabilities?.stopTask ?: true
    Sheet(
        onDismiss = { panels.running = false },
        title = "Running in this chat",
        padded = false,
        action = { run?.let { RunActions(hub, it) } },
    ) {
        RunningList(hub, live, work, agents, canStop, { panels.running = false }, onOpenAgent)
    }
}

@Composable
private fun RunningList(
    hub: Hub,
    live: LiveChat,
    work: RunningWork,
    agents: List<Agent>,
    canStop: Boolean,
    close: () -> Unit,
    onOpenAgent: (String) -> Unit
) {
    val run by hub.store.state.select(live.id) { activeRun(it.runs, live.id) }
    val build = rememberBuildPages(hub, live, close)
    val openAgent = { id: String ->
        close()
        onOpenAgent(id)
    }
    val clock = rememberNow(!work.isEmpty)
    val now = { clock.value }
    val scope = rememberCoroutineScope()
    val buildRow = @Composable { b: RunningBuild ->
        BuildRow(hub, b, {
            close()
            hub.shell.spec.value = SpecLink(it, b.row.chatId.orEmpty())
        }) {
            close()
            b.row.chatId?.let { openWork(hub, it) }
                ?: scope.launch { hub.openSavedOver(b.row.sessionId) }
        }
    }
    val side = @Composable { s: SideChat ->
        SideRow(s, now) {
            close()
            openWork(hub, s.id)
        }
    }
    val earlier = remember(agents, live.agentList) { agents.filter { a -> live.agentList.none { it.id == a.id } } }
    val idle = run == null && work.isEmpty
    if (idle && build.isEmpty() && earlier.isEmpty()) EmptyState("Nothing is running", icon = "check")
    NeedsYou(work, buildRow, side)
    run?.let {
        ThisRun(hub, it, live)
        GoesOn(hub, it, close)
    }
    if (build.isNotEmpty()) Group { Rows(build) { PageRow(it) } }
    if (work.agents.isNotEmpty()) {
        val stops = work.agents.filter { canStop && it.stops }
        SectionHeader("Agents", work.agents.size.toString()) {
            if (stops.size > 1) StopAll(hub, stops)
        }
        Group { Rows(work.agents) { a -> AgentRow(hub, a, now, canStop) { openAgent(a.id) } } }
    }
    Section("Builds", work.builds.filter { !it.needs }) { buildRow(it) }
    Section("Side chats", work.sides.filter { !it.needs }) { side(it) }
    Section("Commands", work.shells) { CommandRow(hub, it, now) }
    work.todo?.let { ToDoList(it) }
    EarlierAgents(earlier, idle, now, openAgent)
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
    SectionHeader("Needs you", (builds.size + sides.size).toString(), color = av.needsYou)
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

// The one thing a paused build needs from you. What a build with a design asks is answered on the design's page.
@Composable
private fun GoesOn(hub: Hub, run: ChatRun, close: () -> Unit) {
    if (run.kind != "build" || run.state != "paused") return
    val asks = asksDesign(run)
    val label = when {
        asks -> SHOW_DESIGN
        run.why == BUILD_APPROVE -> "Build all"
        else -> "Resume"
    }
    Button(
        label,
        {
            close()
            if (asks) hub.showDesign(run.chatId) else hub.runControl(run, "resume")
        },
        Modifier.padding(start = Tokens.listPad, end = Tokens.listPad, bottom = Tokens.sp4),
        variant = ButtonVariant.Filled,
        enabled = asks || !hub.readOnly
    )
}

private class BuildPage(val label: String, val icon: String, val open: () -> Unit)

// The pages of the build in this chat, also when it is done: its tasks, its spec and its design.
@Composable
private fun rememberBuildPages(hub: Hub, live: LiveChat, close: () -> Unit): List<BuildPage> {
    val run by hub.store.state.select(live.id) { buildRun(it.runs, live.id) }
    val design by hub.store.state.select(live.id) { st -> designRun(st.runs, live.id)?.let(::hasDesign) == true }
    val page = { label: String, icon: String, open: () -> Unit ->
        BuildPage(label, icon) {
            close()
            open()
        }
    }
    val spec = run?.spec
    return listOfNotNull(
        page("Tasks", "checklist") { hub.buildTasks.value = live.id }.takeIf { run != null && run?.phase != "spec" },
        spec?.let { page("Spec", "file") { hub.shell.spec.value = SpecLink(it, live.id) } },
        page("Design", "paintcan") { hub.showDesign(live.id) }.takeIf { design }
    )
}

@Composable
private fun PageRow(p: BuildPage) = ListRow(
    p.label,
    leading = { AvIcon(p.icon, null, Tokens.icon) },
    trailing = { Chevron() },
    onClick = p.open
)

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
    val asks = asksDesign(hub, b.row.resume?.run)
    ListRow(
        b.row.title,
        b.line,
        leading = { AvIcon("tools", null, Tokens.icon) },
        below = if (resume == null && spec == null) {
            null
        } else {
            {
                resume?.let { r ->
                    Button(if (asks) SHOW_DESIGN else r.label, {
                        if (asks) {
                            hub.showDesign(r.chat)
                        } else {
                            hub.post(runCmd(r.run, "resume"), r.chat)
                            sent = true
                        }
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
