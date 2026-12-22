package no.pradhan.agentview.nativeapp.chat.work

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.app.SpecLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.buildFlow
import no.pradhan.agentview.nativeapp.app.hub.setHelpers
import no.pradhan.agentview.nativeapp.app.hub.subChats
import no.pradhan.agentview.nativeapp.chat.composer.PendingList
import no.pradhan.agentview.nativeapp.codex.autopilot.BUILD_APPROVE
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.DotState
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.StatusDot
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.rememberLoad

private const val HELPERS_WAIT_MS = 900L

private class Page(val flow: BuildFlow, val results: Map<Int, TaskResult>)

// The build's lanes; the last ones stay while new ones load, and null means none yet, with the error if it failed.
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

// Which lanes show all their tasks. A spec without headings is one lane, which is open until you fold it.
@Composable
private fun rememberOpenLanes(chat: String, flow: BuildFlow?): Pair<Set<String>, (String) -> Unit> {
    var tapped by rememberSaveable(chat) { mutableStateOf(emptyList<String>()) }
    val single = flow?.lanes?.singleOrNull()?.title
    val open = remember(tapped, single) {
        if (single == null) tapped.toSet() else setOf(single) - tapped.toSet()
    }
    return open to { tapped = if (it in tapped) tapped - it else tapped + it }
}

// A build's page: its lanes, each with the tasks being worked on, by whom and on which step. A tap on a lane shows all
// its tasks, each finished one with its result and commit, and the newest steps of the main agent's.
@Composable
internal fun BuildTasks(hub: Hub, facts: BuildFacts, modifier: Modifier = Modifier) {
    val (live, run) = facts.live to facts.run
    val (page, error) = rememberPage(hub, live, run)
    val flow = page?.flow
    val (open, toggle) = rememberOpenLanes(live.id, flow)
    val rows = remember(flow, open) { flow?.let { flowRows(it, open) }.orEmpty() }
    val needs = needsYou(rows)
    val state = rememberLazyListState()
    if (flow?.lanes?.size == 1) OpenAtNext(live.id, rows, state)
    Column(modifier) {
        TasksHead(hub, live.id, run, flow)
        if (!needs) PausedRow(hub, run)
        if (flow == null && error.isNotEmpty()) EmptyState(error)
        LazyColumn(Modifier.weight(1f), state) {
            flow?.let { testing(it) }
            lanes(rows, toggle) { TaskRow(hub, facts, it, page?.results?.get(it.task.n)) }
            item { Helpers(hub, live, run) }
            item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
        }
        // Without a task to hold it, an answer still has its place.
        if (!needs) PendingList(facts.pending, facts.mode, hub, live.provider)
    }
}

private fun LazyListScope.lanes(
    rows: List<FlowRow>,
    onToggle: (String) -> Unit,
    task: @Composable (FlowRow.Task) -> Unit
) = itemsIndexed(rows) { i, row ->
    if (i > 0 && row is FlowRow.Head) Hairline()
    when (row) {
        is FlowRow.Head -> LaneHead(row.lane, row.open) { onToggle(row.lane.title) }
        is FlowRow.Idle -> ListRow(row.text, muted = true)
        is FlowRow.Task -> task(row)
    }
}

// The page opens at the first task that is not merged.
@Composable
private fun OpenAtNext(chat: String, rows: List<FlowRow>, state: LazyListState) {
    var opened by rememberSaveable(chat) { mutableStateOf(false) }
    LaunchedEffect(rows.isNotEmpty()) {
        if (rows.isEmpty() || opened) return@LaunchedEffect
        opened = true
        val at = rows.indexOfFirst { it is FlowRow.Task && !it.task.merged }
        if (at > 2) state.scrollToItem(at - 1)
    }
}

@Composable
private fun TasksHead(hub: Hub, chat: String, run: ChatRun, flow: BuildFlow?) =
    SectionHeader(
        listOfNotNull(
            flow?.let { "${it.merged} of ${it.total} merged" } ?: "Tasks",
            flow?.agents?.takeIf { it > 0 }?.let { plural(it, "agent") }
        ).joinToString(" \u00b7 ")
    ) {
        Button("Spec", {
            hub.shell.spec.value = SpecLink(run.spec.orEmpty(), chat)
        }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
        Button("Messages", { hub.buildTasks.value = null }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
    }

private fun LazyListScope.testing(flow: BuildFlow) {
    if ((flow.testing + flow.next).isNotEmpty()) item { Testing(flow) }
}

// Testing takes one task at a time, so what is tested now and what is next is one line for the whole build.
@Composable
private fun Testing(flow: BuildFlow) = Text(
    listOfNotNull(
        flow.testing.takeIf { it.isNotEmpty() }?.let { "Testing now: ${it.joinToString()}" },
        flow.next.takeIf { it.isNotEmpty() }?.let { "Next to test: ${it.joinToString()}" }
    ).joinToString("\n"),
    Modifier.fillMaxWidth().padding(start = Tokens.listPad, end = Tokens.listPad, bottom = Tokens.sp4),
    style = Type.footnote
)

@Composable
private fun PausedRow(hub: Hub, run: ChatRun) {
    if (run.state != "paused") return
    val approve = run.why == BUILD_APPROVE
    ListRow(
        if (approve) "The spec waits for you" else "Paused",
        run.why.takeIf { !approve && it.isNotEmpty() },
        leading = { StatusDot(if (approve) DotState.Warn else DotState.Idle) },
        trailing = { ResumeButton(hub, run) }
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
