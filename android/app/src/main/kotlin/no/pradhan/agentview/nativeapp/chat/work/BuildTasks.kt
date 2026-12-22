package no.pradhan.agentview.nativeapp.chat.work

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.SpecLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.readFile
import no.pradhan.agentview.nativeapp.app.hub.runControl
import no.pradhan.agentview.nativeapp.app.hub.subChats
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.chat.transcript.ItemRow
import no.pradhan.agentview.nativeapp.codex.autopilot.BUILD_APPROVE
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.DotState
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.StatusDot
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.workspace.specTasks

private const val STEPS_SHOWN = 6

// The build's tasks; the last ones stay while a new round loads, and null means none yet, with the error if it failed.
@Composable
private fun rememberTasks(hub: Hub, live: LiveChat, run: ChatRun, working: Boolean): Pair<List<BuildTask>?, String> {
    val spec = run.spec.orEmpty()
    val session = live.sessionId ?: run.sessionId
    val (load) = rememberLoad(live.id, spec, run.progress, run.rounds.lastOrNull()?.n, session) {
        specTasks(hub.readFile(spec, live.id).content) to hub.subChats(session, all = true)
    }
    var shown by remember(live.id) { mutableStateOf(load.data) }
    LaunchedEffect(load.data) { load.data?.let { shown = it } }
    return remember(shown, working) { shown?.let { (tasks, subs) -> buildTasks(tasks, subs, working) } } to load.error
}

// A build's page: its tasks as a checklist with each finished one's result and commit, and the newest steps under the
// one being worked on.
@Composable
internal fun BuildTasks(
    hub: Hub,
    live: LiveChat,
    run: ChatRun,
    items: List<Item>,
    working: Boolean,
    onOpenAgent: (String) -> Unit,
    modifier: Modifier = Modifier
) {
    val (tasks, error) = rememberTasks(hub, live, run, working)
    val state = rememberLazyListState()
    OpenAtNext(live.id, tasks, state)
    val steps = remember(items) { items.takeLastWhile { it !is Item.User }.takeLast(STEPS_SHOWN) }
    Column(modifier) {
        TasksHead(hub, live.id, run, tasks)
        if (run.state == "paused") PausedRow(hub, run)
        if (tasks == null && error.isNotEmpty()) EmptyState(error)
        LazyColumn(Modifier.weight(1f), state) {
            itemsIndexed(tasks.orEmpty()) { i, t ->
                if (i > 0) Hairline(lead = true)
                TaskRow(t)
                if (t.state == TaskState.Doing) Steps(hub, steps, live, onOpenAgent)
            }
            item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
        }
    }
}

// The page opens at the first task that is not done.
@Composable
private fun OpenAtNext(chat: String, tasks: List<BuildTask>?, state: LazyListState) {
    var opened by rememberSaveable(chat) { mutableStateOf(false) }
    LaunchedEffect(tasks != null) {
        if (tasks == null || opened) return@LaunchedEffect
        opened = true
        val at = tasks.indexOfFirst { it.state != TaskState.Done }
        if (at > 2) state.scrollToItem(at - 2)
    }
}

@Composable
private fun TasksHead(hub: Hub, chat: String, run: ChatRun, tasks: List<BuildTask>?) =
    SectionHeader("Tasks", tasks?.let { list -> "${list.count { it.state == TaskState.Done }} of ${list.size}" }) {
        Button("Spec", {
            hub.shell.spec.value = SpecLink(run.spec.orEmpty(), chat)
        }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
        Button("Messages", { hub.buildTasks.value = null }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
    }

@Composable
private fun PausedRow(hub: Hub, run: ChatRun) = ListRow(
    if (run.why == BUILD_APPROVE) "The spec waits for you" else "Paused",
    run.why.takeIf { it != BUILD_APPROVE && it.isNotEmpty() },
    leading = { StatusDot(DotState.Warn) },
    trailing = {
        Button(
            if (run.why == BUILD_APPROVE) "Build all" else "Resume",
            { hub.runControl(run, "resume") },
            variant = ButtonVariant.Filled,
            size = ButtonSize.Sm
        )
    }
)

@Composable
private fun TaskRow(t: BuildTask) = ListRow(
    t.text,
    listOf(t.result, t.commit).filter { it.isNotEmpty() }.joinToString("\n").ifEmpty { null },
    leading = {
        when (t.state) {
            TaskState.Done -> AvIcon("check", "Done", Tokens.icon, tint = av.fgMuted)
            TaskState.Doing -> StatusDot(DotState.Running)
            TaskState.Waiting -> AvIcon("circle-large", "Waiting", Tokens.icon, tint = av.fgMuted)
        }
    },
    muted = t.state == TaskState.Waiting
)

@Composable
private fun Steps(hub: Hub, steps: List<Item>, live: LiveChat, onOpenAgent: (String) -> Unit) =
    Column(
        Modifier.fillMaxWidth().padding(
            start = Tokens.listPad + Tokens.leadWidth,
            end = Tokens.listPad,
            bottom = Tokens.sp4
        )
    ) {
        steps.forEach {
            ItemRow(hub, it, live.id, live.cwd, settled = false, onOpenAgent = onOpenAgent, readOnly = true)
        }
    }
