package no.pradhan.agentview.nativeapp.chat.work

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.buildFlow
import no.pradhan.agentview.nativeapp.app.hub.setHelpers
import no.pradhan.agentview.nativeapp.app.hub.subChats
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.ui.AvIcon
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
    val from = listOf(run.id, run.specAt, run.progress, run.state, run.why, run.phase, agents, live.pending)
    val (flow) = rememberLoad(live.id, from) { hub.buildFlow(live.id) }
    val (subs) = rememberLoad(live.id, run.progress, run.rounds.lastOrNull()?.n, session) {
        hub.subChats(session, all = true)
    }
    var lanes by remember(live.id, run.id) { mutableStateOf(flow.data) }
    var rounds by remember(live.id, run.id) { mutableStateOf(subs.data) }
    LaunchedEffect(flow.data) { flow.data?.let { lanes = it } }
    LaunchedEffect(subs.data) { subs.data?.let { rounds = it } }
    return remember(lanes, rounds) {
        lanes?.let { Page(it, taskResults(it.tasks, rounds.orEmpty())) }
    } to flow.error
}

// A build's page: what it needs from you, every task being worked on, by whom and on which step, then what is next by
// lane and what is done.
@Composable
internal fun BuildTasks(hub: Hub, facts: BuildFacts, list: LazyListState, modifier: Modifier = Modifier) {
    val (live, run) = facts.live to facts.run
    val (page, error) = rememberPage(hub, live, run)
    val flow = page?.flow
    val tasks = hasTasks(run)
    // The parts you opened or folded yourself, by name.
    var folds by rememberSaveable(live.id) { mutableStateOf(mapOf<String, Boolean>()) }
    val rows = remember(flow, folds, run) {
        flow?.let { pageRows(it, run, folds) }.orEmpty()
    }
    val asks = facts.pending.isNotEmpty() || live.pending > 0
    val top = flowTop(run, asks, rows.any { it is FlowRow.Task && it.task.needs })
    TranscriptUnread(hub, live.id)
    LazyColumn(modifier, list) {
        // Always there, so a card that comes later is in view and not above it.
        item(key = "top") {
            Spacer(Modifier.padding(top = Tokens.sp2))
            if (top != null) BuildTop(hub, facts, top, flow)
        }
        if (page == null && error.isNotEmpty() && tasks) item { EmptyState(error) }
        items(rows, key = ::rowKey) { row ->
            when (row) {
                is FlowRow.Head -> PartHead(row, flow, run.setHelpers) {
                    folds = folds + (row.part.name to it)
                }
                is FlowRow.Lane -> LaneTitle(row.title)
                is FlowRow.Free -> LaneTitle(row.text)
                is FlowRow.Task -> TaskRow(hub, facts, row.task, page?.results?.get(row.task.n))
            }
        }
        if (tasks) item { Helpers(hub, live, run) }
        item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
    }
}

// Nobody reads the transcript here, so it may drop its oldest messages.
@Composable
internal fun TranscriptUnread(hub: Hub, chat: String) = DisposableEffect(chat) {
    hub.store.atLatest = true
    onDispose { hub.store.atLatest = false }
}

private fun pageRows(flow: BuildFlow, run: ChatRun, folds: Map<String, Boolean>) =
    flowRows(flow, folds.mapKeys { (name) -> FlowPart.valueOf(name) }, helpersFree(run, flow), run.state == "done")

private fun rowKey(row: FlowRow): String = when (row) {
    is FlowRow.Head -> "part ${row.part}"
    is FlowRow.Lane -> "lane ${row.name}"
    is FlowRow.Task -> "task ${row.task.n}"
    is FlowRow.Free -> "free"
}

// Next and Done are rows to open, the others headings.
@Composable
private fun PartHead(row: FlowRow.Head, flow: BuildFlow?, helpers: Int?, onFold: (Boolean) -> Unit) = when {
    row.open != null -> FoldRow(row.part.label, "${row.count}", row.open) { onFold(!row.open) }
    row.part == FlowPart.Needs -> NeedsHead()
    row.part == FlowPart.Working -> SectionHeader(flow?.let { workingLabel(it, helpers) }.orEmpty())
    row.part == FlowPart.Done -> SectionHeader(row.part.label)
    else -> SectionHeader("${row.part.label} \u00b7 ${row.count}")
}

@Composable
private fun FoldRow(title: String, value: String, open: Boolean, onToggle: () -> Unit) = Column {
    Hairline()
    ListRow(
        title,
        trailing = {
            Text(value, style = Type.footnote, color = av.fgMuted)
            AvIcon(if (open) "chevron-down" else "chevron-right", null, Tokens.iconSm, tint = av.fgMuted)
        },
        modifier = Modifier.semantics { stateDescription = if (open) "Open" else "Folded" },
        onClick = onToggle
    )
}

// Sends the number once you stop tapping, or when you leave.
@Composable
private fun Helpers(hub: Hub, live: LiveChat, run: ChatRun) {
    if (run.state == "done" || hub.readOnly) return
    var open by rememberSaveable(live.id) { mutableStateOf(false) }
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
    Column {
        FoldRow("Helpers", "Up to ${picked ?: set}", open) { open = !open }
        if (open) {
            HelpersRow(picked ?: set, "At most this many beside the main agent, from the next task") {
                picked = stepHelpers(picked ?: set, it)
            }
        }
    }
}
