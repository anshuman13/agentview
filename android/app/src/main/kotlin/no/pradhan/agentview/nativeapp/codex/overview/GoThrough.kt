package no.pradhan.agentview.nativeapp.codex.overview

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.chats.Answer
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.DraftedReply
import no.pradhan.agentview.nativeapp.codex.LocalMeetingTitles
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.NOT_MINE
import no.pradhan.agentview.nativeapp.codex.ReplyOps
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.memory.ClaimAsk
import no.pradhan.agentview.nativeapp.codex.memory.EditClaim
import no.pradhan.agentview.nativeapp.codex.memory.MemoryOps
import no.pradhan.agentview.nativeapp.codex.tasks.sourceLink
import no.pradhan.agentview.nativeapp.net.asked
import no.pradhan.agentview.nativeapp.sessions.askText
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.CloseHeader
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.Rests
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.aboveSnacks
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.noTaps
import no.pradhan.agentview.nativeapp.ui.select

// The route of Go through; any page opens it with nav.push(GO_THROUGH), and back returns to that page.
const val GO_THROUGH = "go"

// The same for the group From people on Tasks: every row it counts.
const val GO_PEOPLE = "go:people"

// The pages, one for each thing that needed you when it opened and one after the last. What was done stays on its page
// while the next slides in, and for a swipe back.
private class Steps(val keys: List<String>, val pager: PagerState, private val scope: CoroutineScope) {
    private var kept by mutableStateOf(emptyMap<String, Need>())
    private var open by mutableStateOf(emptySet<String>())
    var sliding by mutableStateOf(false)
        private set
    val at get() = pager.currentPage
    val count get() = if (at < keys.size) "${at + 1} of ${keys.size}" else ""

    fun show(needs: List<Need>) {
        kept = kept + needs.associateBy { it.key }
        open = needs.mapTo(HashSet()) { it.key }
    }

    fun need(page: Int) = keys.getOrNull(page)?.let { kept[it] }
    fun isOpen(n: Need) = n.key in open

    fun slide(page: Int) {
        if (page !in 0..keys.size) return
        sliding = true
        scope.launch {
            try {
                pager.animateScrollToPage(page)
            } finally {
                sliding = false
            }
        }
    }
}

@Composable
private fun rememberSteps(needs: List<Need>, from: Int): Steps {
    val keys = rememberSaveable { ArrayList(needs.map { it.key }) }
    val pager = rememberPagerState(if (from < keys.size) from else 0) { keys.size + 1 }
    val scope = rememberCoroutineScope()
    val steps = remember(pager, scope) { Steps(keys, pager, scope) }
    steps.show(needs)
    // The next one slides in when the shown one no longer needs you, here or on another device.
    val here = keys.getOrNull(pager.settledPage)
    val waits = needs.any { it.key == here }
    var seen by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(here, waits) {
        if (waits) {
            seen = here
        } else if (here != null && seen == here) {
            seen = null
            steps.slide(steps.at + 1)
        }
    }
    return steps
}

// The tab bar is away while Go through is open.
@Composable
private fun FullScreen(hub: Hub) {
    val hidden by hub.shell.navHidden.collectAsStateWithLifecycle()
    LaunchedEffect(hidden) { if (!hidden) hub.shell.navHidden.value = true }
    DisposableEffect(hub) { onDispose { hub.shell.navHidden.value = false } }
}

// What needs you, one at a time in the thread's order. An action slides the next one in and can be undone, which slides
// back; a swipe goes on without deciding. With only it goes through that list instead, such as what people asked for
// or the memories to approve. from is the page it opens on, after the ones the list before it showed.
@Composable
fun GoThroughPage(
    hub: Hub,
    st: CodexState,
    profile: String?,
    now: Long,
    replies: ReplyOps,
    onOpen: (Row) -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
    only: List<Need>? = null,
    from: Int = 0
) {
    FullScreen(hub)
    val live by hub.store.state.select { it.live }
    val needs = remember(only, live, st.items, profile, now / MINUTE_MS) {
        only ?: homeNeeds(live, st.items, profile, now)
    }
    val steps = rememberSteps(needs, from)
    val ops = rememberNeedOps(hub, steps)
    val shown = steps.need(steps.at)
    Column(modifier.fillMaxSize().noTaps(steps.sliding)) {
        CloseHeader(steps.count, onClose, action = needMenu(hub, shown, ops, onOpen))
        Rests(steps.pager.settledPage) {
            HorizontalPager(steps.pager, Modifier.weight(1f), key = { steps.keys.getOrElse(it) { "end" } }) { page ->
                val n = steps.need(page)
                when {
                    page == steps.keys.size -> TheEnd(page == 0, onClose)
                    n == null -> EmptyState("This one is done", small = false)
                    else -> NeedPage(hub, n, now, replies, steps)
                }
            }
            if (shown != null) {
                // During a swipe the buttons change to the next one's, so they wait until it has settled.
                val bar = Modifier.aboveSnacks(hub.shell.snackFloor).noTaps(steps.pager.isScrollInProgress)
                ButtonRow(bar.padding(vertical = Tokens.sp6)) {
                    NeedButtons(hub, shown, now, ops, steps.isOpen(shown))
                }
            }
        }
    }
}

// What the buttons do. Undo also slides back to the page it was done on.
private class NeedOps(val task: TaskActions, val memory: MemoryOps)

@Composable
private fun rememberNeedOps(hub: Hub, steps: Steps) = remember(hub, steps) {
    val say = { text: String, undo: (() -> Unit)? ->
        val page = steps.at
        val back = undo?.let { run ->
            {
                run()
                steps.slide(page)
            }
        }
        hub.notify(text, back)
    }
    NeedOps(TaskActions(hub.codex, say), MemoryOps(hub.codex, say))
}

private fun taskOf(n: Need?) = when (n) {
    is Need.Ask -> n.row
    is Need.Confirm -> n.row
    else -> null
}

private fun needMenu(hub: Hub, n: Need?, ops: NeedOps, onOpen: (Row) -> Unit): (@Composable () -> Unit)? {
    val task = taskOf(n)
    return when {
        task != null -> { { NeedMenu(task) { onOpen(task) } } }
        n is Need.Claim && !hub.readOnly -> { { EditClaim(n.fact, ops.memory) } }
        else -> null
    }
}

@Composable
private fun TheEnd(none: Boolean, onClose: () -> Unit) = EmptyState(
    if (none) "Nothing needs you" else "That was all",
    small = false,
    action = { Button("Close", onClose) }
)

@Composable
private fun NeedMenu(r: Row, onOpen: () -> Unit) = MoreButton { close ->
    MenuItem("Open task", "checklist", {
        close()
        onOpen()
    })
    SourceChoice(r, close)
}

// The thread or mail a task came from.
@Composable
private fun SourceChoice(r: Row, close: () -> Unit) {
    val uri = LocalUriHandler.current
    val href = safeHref(r.sourceUrl) ?: return
    MenuItem("Open in ${sourceLink(r).label}", "link-external", {
        close()
        uri.openUri(href)
    })
}

@Composable
private fun NeedPage(hub: Hub, n: Need, now: Long, replies: ReplyOps, steps: Steps) = Column(
    Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = Tokens.sp4, bottom = Tokens.sp12),
    verticalArrangement = Arrangement.spacedBy(Tokens.sp8)
) {
    NeedHead(n, now, steps)
    when (n) {
        is Need.Chat -> ChatAsks(hub, n, steps.isOpen(n))
        is Need.Ask -> {
            Message(n.row)
            DraftedReply(hub, n.row, replies, enabled = steps.isOpen(n))
        }
        is Need.Confirm -> Message(n.row)
        is Need.Claim -> ClaimAsk(hub, n.fact)
    }
}

// The question, and who asks and where. TalkBack goes to the next or the one before from here, as a swipe does.
@Composable
private fun NeedHead(n: Need, now: Long, steps: Steps) {
    val turn = { label: String, by: Int ->
        CustomAccessibilityAction(label) {
            steps.slide(steps.at + by)
            true
        }
    }
    Column(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp2)
    ) {
        Text(
            needTitle(n),
            Modifier.semantics {
                heading()
                customActions = listOf(turn("Next", 1), turn("Previous", -1))
            },
            style = Type.title,
            color = av.fg
        )
        // A line that does not fit breaks after a dot, not before it.
        val where = needWhere(n, now, LocalMeetingTitles.current).replace(" · ", "\u00a0· ")
        Text(where, style = Type.meta, color = av.fgMuted)
    }
}

@Composable
private fun Message(r: Row) {
    val text = r.text?.trim().orEmpty()
    if (text.isEmpty() || text == r.title?.trim()) return
    Text(text, Modifier.padding(horizontal = Tokens.listPad), style = Type.body, color = av.fg)
}

// What the chat asks, with its own answers.
@Composable
private fun ChatAsks(hub: Hub, n: Need.Chat, open: Boolean) {
    val c = n.chat
    val asked = remember(c.request) { c.asked }
    if (asked != null && open) {
        Answer(hub, c.id, asked)
    } else {
        Text(
            c.askText().ifEmpty { "Open the chat to go on" },
            Modifier.padding(horizontal = Tokens.listPad),
            style = Type.body,
            color = av.fg
        )
    }
}

// Not mine is the longest word, so it gets more of the row.
private const val NOT_MINE_WEIGHT = 1.4f

@Composable
private fun RowScope.NeedButtons(
    hub: Hub,
    n: Need,
    now: Long,
    ops: NeedOps,
    enabled: Boolean
) = when (n) {
    is Need.Chat -> Button("Open chat", { hub.link.value = DeepLink(chat = n.chat.id) }, Modifier.weight(1f))
    is Need.Ask -> {
        Button("Done", { ops.task.done(n.row) }, Modifier.weight(1f), enabled = enabled)
        Button("Later", { ops.task.putOff(n.row, now) }, Modifier.weight(1f), enabled = enabled)
        Button(
            "Not mine",
            { ops.task.dismiss(n.row, NOT_MINE) },
            Modifier.weight(NOT_MINE_WEIGHT),
            enabled = enabled
        )
    }
    is Need.Confirm -> {
        Button("Not mine", { ops.task.dismiss(n.row, NOT_MINE) }, Modifier.weight(1f), enabled = enabled)
        Button(
            "Add",
            { ops.task.accept(n.row) },
            Modifier.weight(1f),
            variant = ButtonVariant.Filled,
            enabled = enabled
        )
    }
    is Need.Claim -> {
        val act = enabled && !hub.readOnly
        Button("Reject", { ops.memory.reject(n.fact) }, Modifier.weight(1f), enabled = act)
        Button(
            "Approve",
            { ops.memory.approve(n.fact) },
            Modifier.weight(1f),
            variant = ButtonVariant.Filled,
            enabled = act
        )
    }
}
