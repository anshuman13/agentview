package no.pradhan.agentview.nativeapp.chat.work

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.buildFlow
import no.pradhan.agentview.nativeapp.app.hub.setHelpers
import no.pradhan.agentview.nativeapp.app.hub.showDesign
import no.pradhan.agentview.nativeapp.app.hub.subChats
import no.pradhan.agentview.nativeapp.chat.composer.PendingList
import no.pradhan.agentview.nativeapp.codex.autopilot.SHOW_DESIGN
import no.pradhan.agentview.nativeapp.codex.autopilot.asksDesign
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberLoad

private const val HELPERS_WAIT_MS = 900L

private class Page(val flow: BuildFlow, val results: Map<Int, TaskResult>)

// The build's tasks; the last ones stay while new ones load, and null means none yet, with the error if it failed.
@Composable
private fun rememberPage(hub: Hub, live: LiveChat, run: ChatRun): Pair<Page?, String> {
    val session = live.sessionId ?: run.sessionId
    // Everything the server makes the lanes from.
    val agents = live.agentList.map { it.id }
    val from = listOf(run.specAt, run.progress, run.state, run.why, run.phase, agents, live.pending)
    val (flow) = rememberLoad(live.id, from) { hub.buildFlow(live.id) }
    val (subs) = rememberLoad(live.id, run.progress, run.rounds.lastOrNull()?.n, session) {
        hub.subChats(session, all = true)
    }
    var lanes by remember(live.id) { mutableStateOf(flow.data) }
    var rounds by remember(live.id) { mutableStateOf(subs.data) }
    LaunchedEffect(flow.data) { flow.data?.let { lanes = it } }
    LaunchedEffect(subs.data) { subs.data?.let { rounds = it } }
    return remember(lanes, rounds) {
        lanes?.let { Page(it, taskResults(it.tasks, rounds.orEmpty())) }
    } to flow.error
}

// A build's page: every task being worked on, by whom and on which step, then what is next by lane and what is done.
@Composable
internal fun BuildTasks(hub: Hub, facts: BuildFacts, modifier: Modifier = Modifier) {
    val (live, run) = facts.live to facts.run
    val (page, error) = rememberPage(hub, live, run)
    val flow = page?.flow
    // The parts you opened or folded yourself, by name.
    var folds by rememberSaveable(live.id) { mutableStateOf(mapOf<String, Boolean>()) }
    val rows = remember(flow, folds) {
        flow?.let { flowRows(it, folds.mapKeys { (name) -> FlowPart.valueOf(name) }) }.orEmpty()
    }
    val needs = rows.any { it is FlowRow.Task && it.task.needs }
    Column(modifier) {
        TasksHead(hub, live.id, run, flow)
        if (!needs && facts.pending.isEmpty()) StateRow(hub, run)
        if (flow == null && error.isNotEmpty()) EmptyState(error)
        LazyColumn(Modifier.weight(1f)) {
            items(rows, key = ::rowKey) { row ->
                when (row) {
                    is FlowRow.Head -> PartHead(row) { folds = folds + (row.part.name to it) }
                    is FlowRow.Lane -> LaneTitle(row.title)
                    is FlowRow.Task -> TaskRow(hub, facts, row.task, page?.results?.get(row.task.n))
                }
            }
            item { Helpers(hub, live, run) }
            item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
        }
        // Without a task to hold it, an answer still has its place.
        if (!needs) PendingList(facts.pending, facts.mode, hub, live.provider)
    }
}

private fun rowKey(row: FlowRow): String = when (row) {
    is FlowRow.Head -> "part ${row.part}"
    is FlowRow.Lane -> "lane ${row.name}"
    is FlowRow.Task -> "task ${row.task.n}"
}

@Composable
private fun PartHead(row: FlowRow.Head, onFold: (Boolean) -> Unit) = SectionHeader(
    "${row.part.label} \u00b7 ${row.count}",
    open = row.open,
    onToggle = row.open?.let { { onFold(!it) } },
    color = if (row.part == FlowPart.Needs) av.accent else av.fgMuted
)

@Composable
private fun TasksHead(hub: Hub, chat: String, run: ChatRun, flow: BuildFlow?) = Row(
    Modifier.fillMaxWidth().padding(start = Tokens.listPad, end = Tokens.sp2, top = Tokens.sp2),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically
) {
    Text("Build", style = Type.headline)
    val time = rememberMinutes(run.startedAt, run.endedAt)
    Text(
        listOfNotNull(flow?.let { "${it.merged} of ${it.total}" }, time.ifEmpty { null }).joinToString(" \u00b7 "),
        Modifier.weight(1f),
        style = Type.footnote,
        color = av.fgMuted
    )
    Button("Spec", { hub.openSpec(run, chat) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
    Button("Messages", { hub.buildTasks.value = null }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
}

// Why nothing goes on, with the one action that changes it.
@Composable
private fun StateRow(hub: Hub, run: ChatRun) {
    if (asksDesign(run)) {
        ListRow(run.why, trailing = {
            Button(
                SHOW_DESIGN,
                { hub.showDesign(run.chatId) },
                variant = ButtonVariant.Filled,
                size = ButtonSize.Sm
            )
        })
        return
    }
    val state = remember(run.state, run.why) { buildState(run) } ?: return
    ListRow(
        state.title,
        state.meta,
        trailing = state.action?.let { label ->
            {
                // A wait that ends by itself asks nothing of you, so its button is quiet.
                val variant = if (state.waits) ButtonVariant.Gray else ButtonVariant.Filled
                ResumeButton(hub, run, label, variant)
            }
        }
    )
}

// Sends the number once you stop tapping, or when you leave.
@Composable
private fun Helpers(hub: Hub, live: LiveChat, run: ChatRun) {
    if (run.state == "done" || hub.readOnly) return
    val set = run.setHelpers ?: BUILD_HELPERS
    var picked by remember(live.id, run.setHelpers) { mutableStateOf<Int?>(null) }
    var sent by remember(live.id, run.setHelpers) { mutableStateOf(set) }
    val send = {
        picked?.takeIf { it != sent }?.let {
            sent = it
            hub.setHelpers(live, it)
        }
        Unit
    }
    val latest by rememberUpdatedState(send)
    var waits by remember(live.id) { mutableStateOf(false) }
    LaunchedEffect(picked) {
        if (picked == null) return@LaunchedEffect
        waits = true
        delay(HELPERS_WAIT_MS)
        waits = false
        latest()
    }
    DisposableEffect(live.id) { onDispose { if (waits) latest() } }
    Hairline()
    HelpersRow(picked ?: set, "At most this many beside the main agent, from the next task") {
        picked = stepHelpers(picked ?: set, it)
    }
}
