package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.chat.agents.AgentBody
import no.pradhan.agentview.nativeapp.chat.agents.agentWork
import no.pradhan.agentview.nativeapp.chat.running.doingNow
import no.pradhan.agentview.nativeapp.chat.sheetHeight
import no.pradhan.agentview.nativeapp.chat.transcript.ChatView
import no.pradhan.agentview.nativeapp.chat.transcript.FoldRow
import no.pradhan.agentview.nativeapp.chat.transcript.FoldSheet
import no.pradhan.agentview.nativeapp.chat.transcript.ItemRow
import no.pradhan.agentview.nativeapp.chat.transcript.StepsOf
import no.pradhan.agentview.nativeapp.chat.transcript.TaskLines
import no.pradhan.agentview.nativeapp.chat.transcript.WorkDots
import no.pradhan.agentview.nativeapp.chat.transcript.foldOf
import no.pradhan.agentview.nativeapp.chat.transcript.gap
import no.pradhan.agentview.nativeapp.chat.transcript.gapAbove
import no.pradhan.agentview.nativeapp.chat.work.StepOutputs
import no.pradhan.agentview.nativeapp.chat.work.rememberMinutes
import no.pradhan.agentview.nativeapp.net.BuildActs
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipRow
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FailedState
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.keepScrollInside
import no.pradhan.agentview.nativeapp.ui.select

// The chat of a task's or step's agent: what it did, newest at the foot, with how it stands under it. An older try is
// picked above.
@Composable
internal fun AgentChat(page: BuildPage, build: EngineBuild, n: Int, modifier: Modifier = Modifier) {
    val work = remember(build, n) { workOf(build, n) } ?: return EmptyState("The task is gone")
    val last = work.tries.lastOrNull()?.n ?: 0
    // Without a pick the last one, also when a new one starts.
    var picked by rememberSaveable(build.id, n) { mutableStateOf<Int?>(null) }
    val tryN = picked?.takeIf { p -> work.tries.any { it.n == p } } ?: last
    Column(modifier) {
        if (work.tries.size > 1) {
            ChipRow {
                work.tries.forEach { t ->
                    Chip("Try ${t.n}", { picked = t.n.takeIf { it != last } }, on = t.n == tryN)
                }
            }
        }
        TaskTranscript(page, build, work, tryN, Modifier.weight(1f).fillMaxWidth())
    }
}

// Words for the agent of a task that is not done. A question is answered in its card.
@Composable
internal fun AgentBar(page: BuildPage, build: EngineBuild, n: Int) {
    val work = remember(build, n) { workOf(build, n) }
    if (work == null || !canWrite(build, work)) return TalkBar(page)
    WriteBar(page, "task:${build.id}:$n", MESSAGE_AGENT) { text, done ->
        page.tellBuild(BuildActs.message(n, text)) { sent ->
            if (sent) page.hub.notify("Sent to task $n")
            done(sent)
        }
    }
}

internal const val MESSAGE_AGENT = "Message this agent"

// The steps or the helper opened over the transcript, by id.
private class TaskOver(steps: MutableState<String?>, agent: MutableState<String?>) {
    var steps by steps
    var agent by agent
}

@Composable
private fun TaskTranscript(
    page: BuildPage,
    build: EngineBuild,
    work: Work,
    tryN: Int,
    modifier: Modifier = Modifier
) {
    val feed = rememberTaskFeed(page, build.id, work, tryN)
    val cwd by page.hub.store.state.select { it.session?.cwd.orEmpty() }
    val steps = rememberSaveable(feed) { mutableStateOf<String?>(null) }
    val agent = rememberSaveable(feed) { mutableStateOf<String?>(null) }
    val over = remember(steps, agent) { TaskOver(steps, agent) }
    val view = feed.view
    val newest = tryN == work.tries.last().n
    val live = work.live && newest
    LazyColumn(
        modifier,
        reverseLayout = true,
        contentPadding = PaddingValues(horizontal = Tokens.listPad, vertical = Tokens.sp8)
    ) {
        if (newest) {
            item(key = "stand") {
                val doing = remember(view, work, cwd) {
                    view?.let { doingNow(it.events, work.tries.last().start, cwd)?.text }
                }
                TaskStand(page, build, work, doing ?: "Working")
            }
        }
        if (view == null) {
            item(key = "none") { NoTranscript(feed) }
        } else {
            transcript(page, view, live, cwd, over, feed.session)
            item(key = "earlier") { Earlier(feed) }
            if (view.rows.isEmpty()) item(key = "empty") { EmptyState("Nothing yet", "The agent just started") }
        }
    }
    if (view != null) TaskSheets(page, view, live, cwd, over, feed.session)
}

@Composable
private fun NoTranscript(feed: TaskFeed) {
    val scope = rememberCoroutineScope()
    val again: () -> Unit = { scope.launch { feed.refresh() } }
    if (feed.error.isEmpty()) {
        Loading("Loading the transcript")
    } else {
        FailedState("Could not load the transcript", again, details = feed.error, small = true)
    }
}

@Composable
private fun Earlier(feed: TaskFeed) {
    if (feed.earlier == 0) return
    val scope = rememberCoroutineScope()
    val label = if (feed.loadingEarlier) "Loading earlier\u2026" else "Show earlier (${feed.earlier} hidden)"
    MoreRow(label, { if (!feed.loadingEarlier) scope.launch { feed.more() } }, start = Tokens.gapXs)
}

@Composable
private fun TaskSheets(
    page: BuildPage,
    view: ChatView,
    live: Boolean,
    cwd: String,
    over: TaskOver,
    session: String?
) {
    over.steps?.let { id ->
        val fold = remember(view, id) { foldOf(view.folds, id) }
        val turn = StepsOf(live && fold?.last == true, cwd, StepOutputs(page.hub.outputs, session), view.agents) {
            over.steps = null
            over.agent = it
        }
        FoldSheet(page.hub, fold, turn) { over.steps = null }
    }
    over.agent?.let { id -> AgentSheet(page, view, id, { over.agent = it }) { over.agent = null } }
}

private fun LazyListScope.transcript(
    page: BuildPage,
    view: ChatView,
    live: Boolean,
    cwd: String,
    over: TaskOver,
    session: String?
) {
    val rows = view.foldRows.filter { it !is FoldRow.Fold || it.words.text.isNotEmpty() || it.thought.isNotEmpty() }
    itemsIndexed(rows, key = { _, r -> r.key }) { i, r ->
        Column(Modifier.fillMaxWidth().gap(gapAbove(rows.getOrNull(i + 1), r))) {
            when (r) {
                is FoldRow.Fold -> TaskLines(page.hub, r, cwd, live && r.last, { over.steps = it })
                is FoldRow.Row -> ItemRow(
                    page.hub,
                    r.it,
                    page.chat,
                    cwd,
                    !live,
                    { over.agent = it },
                    card = r.it.id in view.docCards,
                    readOnly = true,
                    session = session
                )
            }
        }
    }
}

// A helper of the task's agent: its report, prompt and steps.
@Composable
private fun AgentSheet(
    page: BuildPage,
    view: ChatView,
    id: String,
    onOpen: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val agent = view.agents.firstOrNull { it.id == id } ?: return
    Sheet(onDismiss, agent.description, padded = false) {
        Box(Modifier.fillMaxWidth().heightIn(max = sheetHeight()).keepScrollInside()) {
            AgentBody(page.hub, agentWork(agent), page.chat, onOpen)
        }
    }
}

// What a task asks, waits for or gave, and Start over.
@Composable
private fun TaskStand(page: BuildPage, build: EngineBuild, work: Work, doing: String) {
    var sure by rememberSaveable(build.id, work.n) { mutableStateOf(false) }
    val asks = rememberAsks(page, build).filter { it.n == work.n }
    Column(
        Modifier.fillMaxWidth().padding(top = Tokens.sp8),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        if (work.live && work.state == "building") Working(doing, work.tries.last().start) else Stands(work)
        work.notes.forEach { Text(it, style = Type.body, color = av.fg) }
        work.works?.let { Text("Works now: $it", style = Type.meta, color = av.metaFg) }
        if (work.commits.isNotEmpty()) Text(commitLine(work.commits), style = Type.meta, color = av.metaFg)
        if (asks.isEmpty()) work.needs?.let { Text(it.text, style = Type.body, color = av.fg) }
        QuestionPanel(page, build, asks, inset = false)
        if (canStartOver(build, work)) Button("Start over", { sure = true }, enabled = !page.hub.readOnly)
    }
    if (sure) {
        ConfirmDialog(
            "Start task ${work.n} over?",
            "Its agent stops, and a new one begins the task again.",
            "Start over",
            { page.tellBuild(BuildActs.startOver(work.n)) }
        ) { sure = false }
    }
}

@Composable
private fun Stands(work: Work) = Text(
    taskWord(work.state),
    style = Type.callout,
    color = if (work.state == "blocked") av.needsYou else av.fgMuted
)

@Composable
private fun Working(doing: String, since: Long) = Row(
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    WorkDots()
    val time = rememberMinutes(since, null)
    val text = if (time.isEmpty()) doing else "$doing \u00b7 $time"
    Text(text, style = Type.meta, color = av.metaFg)
}
