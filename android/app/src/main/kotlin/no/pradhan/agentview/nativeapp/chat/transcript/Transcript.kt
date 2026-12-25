package no.pradhan.agentview.nativeapp.chat.transcript

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.chatView
import no.pradhan.agentview.nativeapp.app.hub.loadEarlier
import no.pradhan.agentview.nativeapp.app.hub.retryTurn
import no.pradhan.agentview.nativeapp.app.hub.rewind
import no.pradhan.agentview.nativeapp.chat.ChatFinds
import no.pradhan.agentview.nativeapp.chat.SeekSubChat
import no.pradhan.agentview.nativeapp.chat.SubChatRows
import no.pradhan.agentview.nativeapp.chat.agents.Agent
import no.pradhan.agentview.nativeapp.chat.build.BUILD_TOOL
import no.pradhan.agentview.nativeapp.chat.build.BuildCard
import no.pradhan.agentview.nativeapp.chat.build.ChangeReview
import no.pradhan.agentview.nativeapp.chat.buildpage.LocalOpenSaid
import no.pradhan.agentview.nativeapp.chat.buildpage.PLAN_READY
import no.pradhan.agentview.nativeapp.chat.buildpage.PlanReady
import no.pradhan.agentview.nativeapp.chat.buildpage.SaidByBuild
import no.pradhan.agentview.nativeapp.chat.buildpage.said
import no.pradhan.agentview.nativeapp.chat.composer.BlockedAsk
import no.pradhan.agentview.nativeapp.chat.foldRows
import no.pradhan.agentview.nativeapp.chat.old.Found
import no.pradhan.agentview.nativeapp.chat.old.FoundIn
import no.pradhan.agentview.nativeapp.chat.old.FoundList
import no.pradhan.agentview.nativeapp.chat.old.OpenAtFound
import no.pradhan.agentview.nativeapp.chat.rememberSubChats
import no.pradhan.agentview.nativeapp.chat.running.waitedCommand
import no.pradhan.agentview.nativeapp.chat.work.StepOutputs
import no.pradhan.agentview.nativeapp.chat.work.openSavedOver
import no.pradhan.agentview.nativeapp.codex.memory.Learned
import no.pradhan.agentview.nativeapp.codex.memory.LearnedLines
import no.pradhan.agentview.nativeapp.codex.memory.rememberLearned
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.Divider
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.LocalDiagramCard
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.workspace.isSketchPath

internal fun Modifier.gap(d: Dp?) = if (d == null) this else padding(top = d)

private const val WIDE_MAX_STEPS = 30
private const val TOP_SLACK_PX = 80
private const val BADGE_MAX = 9

// Older messages load once this many rows from the top come into view.
private const val TOP_ROWS = 4
private val WIDE_MAX = Tokens.sp20 * WIDE_MAX_STEPS

@Composable
fun Transcript(
    hub: Hub,
    view: ChatView,
    earlier: Int,
    settled: Boolean,
    chatId: String,
    cwd: String,
    running: Boolean,
    finding: Boolean,
    onOpenAgent: (String) -> Unit,
    onOpenSteps: (String) -> Unit,
    onPrompt: (Item.User?) -> Unit,
    finds: ChatFinds,
    modifier: Modifier = Modifier,
    failed: String? = null,
    sessionId: String? = null
) {
    val subChats = rememberSubChats(hub, sessionId, chatId)
    SeekSubChat(hub, subChats, finds.sub)
    val items = view.items
    val rows = view.rows
    val noEvents by hub.store.state.select { s -> s.events.all { it.queued } }
    val canRewind by hub.store.state.select { it.session?.capabilities?.rewind ?: true }
    val canFork by hub.store.state.select { it.session?.capabilities?.forkAt ?: true }
    val list = remember(view.items, view.folds) {
        view.foldRows.filter {
            it is FoldRow.Row ||
                (it is FoldRow.Fold && (it.words.text.isNotEmpty() || it.thought.isNotEmpty()))
        }
    }
    val fresh = remember(chatId) { FreshReplies() }
    remember(items) { fresh.update(items) }
    val seen = rememberSeen(hub, chatId)
    val newId = remember(items, seen) { newMarker(items, view.ats, seen.first, seen.second) }
    val newKey = remember(list, newId) {
        newId?.let { id ->
            list.firstOrNull { r ->
                if (r is FoldRow.Fold) {
                    r.hidden.any {
                        it.id == id
                    }
                } else {
                    r.key == id
                }
            }?.key
        }
    }
    val away = remember(view.events.size, seen) { doneWhileAway(view.events, seen.first, seen.second) }
    val listState = rememberSaveable(chatId, saver = LazyListState.Saver) { LazyListState() }
    val loading by hub.loadingEarlier.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val stick = rememberSaveable(chatId) { mutableStateOf(true) }
    val atBottom by remember {
        derivedStateOf { listState.firstVisibleItemIndex == 0 && listState.firstVisibleItemScrollOffset < TOP_SLACK_PX }
    }
    ReadOnScroll(hub, listState, atBottom)
    val jump by hub.jumpTurn.collectAsStateWithLifecycle()
    DisposableEffect(atBottom, finding, jump) {
        hub.store.atLatest = atBottom && !finding && jump == null
        onDispose { hub.store.atLatest = false }
    }
    var leftId by remember(chatId) { mutableStateOf<String?>(null) }
    LaunchedEffect(atBottom) { leftId = if (atBottom) null else leftId ?: rows.firstOrNull()?.id }
    val replies = remember(items, leftId) { leftId?.let { newReplies(items, it) } ?: 0 }
    val blank = rows.isEmpty() && earlier > 0
    val nearTop by remember {
        derivedStateOf {
            val info = listState.layoutInfo
            (info.visibleItemsInfo.lastOrNull()?.index ?: 0) >= info.totalItemsCount - TOP_ROWS
        }
    }
    val earlierDue = rememberEarlierDue(hub, chatId, view.replyCount, loading, earlier, settled, nearTop)
    val open = remember(items, newId, newKey) { if (openAtNew(items, newId) != null) newKey else null }
    val pin = remember(chatId) { mutableStateOf(false) }
    val waits by hub.store.state.select { waitedCommand(it.session) != null }
    val works = running || waits
    val lead = (if (failed != null) 1 else 0) + (if (works) 1 else 0)
    TrackPrompt(listState, list, lead, atBottom, onPrompt)
    FollowNewest(hub, view, list, listState, stick, pin, atBottom, chatId, open, lead)
    NotePlace(hub.places, chatId, list, listState, atBottom)
    ReturnToPlace(hub, chatId, list, listState, settled, lead) { stick.value = false }
    JumpToTurn(hub, jump, list, listState, stick, pin, lead)
    val leaveLatest = {
        stick.value = false
        pin.value = false
    }
    OpenAtFound(hub, finds, view, FoundList(list, listState, lead), leaveLatest, onOpenSteps)
    LaunchedEffect(subChats.hit) {
        val hit = subChats.hit ?: return@LaunchedEffect
        leaveLatest()
        listState.scrollToItem(lead + list.size + (if (earlier > 0) 1 else 0))
        finds.found.value = hit
        subChats.hit = null
    }

    val aloud = rememberReadAloud(hub, chatId)
    val learned = rememberLearned(hub, sessionId ?: chatId, view.events, running)
    val width by hub.transcriptWidth.collectAsStateWithLifecycle()
    BoxWithConstraints(modifier) {
        val side = maxOf(Tokens.listPad, (maxWidth - if (width == "wide") WIDE_MAX else Tokens.pageMax) / 2)
        LazyColumn(
            Modifier.fillMaxSize(),
            state = listState,
            reverseLayout = true,
            contentPadding = PaddingValues(horizontal = side, vertical = Tokens.sp8),
        ) {
            if (works) item(key = "working") { Working(hub, view, cwd) }
            if (failed != null) {
                item(key = "failed") {
                    var retried by remember(chatId, failed) { mutableStateOf(false) }
                    Row(
                        Modifier.padding(top = Tokens.sp4),
                        horizontalArrangement = Arrangement.spacedBy(Tokens.sp6),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            failed,
                            Modifier.weight(1f),
                            style = Type.footnote,
                            color = av.err
                        )
                        if (!retried) {
                            Button("Retry", {
                                retried = true
                                hub.retryTurn(chatId)
                            }, size = ButtonSize.Sm)
                        }
                    }
                }
            }
            transcriptRows(
                hub,
                view,
                list,
                newKey,
                away,
                chatId,
                cwd,
                running,
                canRewind,
                canFork,
                fresh,
                aloud,
                onOpenAgent,
                onOpenSteps,
                learned,
                finds.found.value
            )
            if (earlier > 0) {
                item(key = "earlier") {
                    Box(
                        Modifier.fillMaxWidth().heightIn(min = Tokens.touch).clickable(enabled = !loading) {
                            hub.loadEarlier()
                        },
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            if (loading) "Loading earlier…" else "Show earlier ($earlier hidden)",
                            style = if (loading) Type.footnote else Type.callout,
                            color = av.fgMuted
                        )
                    }
                }
            }
            if (subChats.subs.isNotEmpty()) {
                item(key = "subchats") { SubChatRows(hub, subChats, chatId, cwd, finds.found.value) }
            }
            if (rows.isEmpty()) {
                item(key = "empty") {
                    if (settled && noEvents == view.events.isEmpty() && !(blank && (loading || earlierDue))) {
                        EmptyState(
                            "No messages yet",
                            "Your prompts, the agent's steps and replies show up here",
                            icon = "comment-discussion"
                        )
                    } else {
                        Loading("Loading the chat…")
                    }
                }
            }
        }
        ScrollDayPill(listState, view.dayOf, Modifier.align(Alignment.TopCenter).padding(top = Tokens.sp4))
        if (!atBottom) {
            JumpButton(replies, Modifier.align(Alignment.BottomEnd).padding(end = Tokens.sp4, bottom = Tokens.sp4)) {
                stick.value = true
                pin.value = false
                hub.shell.reading.value = false
                scope.launch { listState.animateScrollToItem(0) }
            }
        }
    }
}

private fun LazyListScope.transcriptRows(hub: Hub, view: ChatView, list: List<FoldRow>, newKey: String?, away: List<String>, chatId: String, cwd: String, running: Boolean, canRewind: Boolean, canFork: Boolean, fresh: FreshReplies, aloud: ReadAloud, onOpenAgent: (String) -> Unit, onOpenSteps: (String) -> Unit, learned: List<Learned>, found: Found?) {
    // Fields that keep their identity while a reply streams, so the rows do not capture the view, which does not.
    val days = view.days
    val docCards = view.docCards
    val rewinds = view.rewinds
    val answers = view.answers
    val openAnswer = view.openAnswer
    val lastReply = view.lastReply
    itemsIndexed(list, key = { _, r -> r.key }, contentType = { _, r ->
        (r as? FoldRow.Row)?.it?.let {
            it::class
        } ?: r::class
    }) { i, r ->
        Column(Modifier.gap(gapAbove(list.getOrNull(i + 1), r))) {
            val it = (r as? FoldRow.Row)?.it
            it?.let { row -> days[row.id]?.let { DayDivider(it) } }
            if (r.key == newKey) NewLine(away)
            when {
                r is FoldRow.Fold -> TaskLines(hub, r, cwd, running && r.last, onOpenSteps)
                it == null -> {}
                else -> {
                    val born = remember(it.id) { fresh.take(it.id) }
                    FoundIn(found, it.id) {
                        ItemRow(
                            hub,
                            it,
                            chatId,
                            cwd,
                            !running,
                            onOpenAgent,
                            if (!running && canRewind) rewinds[it.id] else null,
                            card = it.id in docCards,
                            answer = it.id in answers && (!running || it.id != openAnswer),
                            fork = canFork && !running && it.id in answers,
                            fresh = born,
                            last = it.id == lastReply,
                            aloud = aloud
                        )
                    }
                }
            }
            if (i == 0) LearnedLines(hub, learned)
        }
    }
}

@Composable
private fun DayDivider(label: String) {
    Row(
        Modifier.fillMaxWidth().padding(bottom = Tokens.sp8),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        Divider(Modifier.weight(1f), color = av.border, thickness = Tokens.hairline)
        Text(label, style = Type.label, color = av.fgMuted, fontWeight = FontWeight.SemiBold)
        Divider(Modifier.weight(1f), color = av.border, thickness = Tokens.hairline)
    }
}

@Composable
private fun ScrollDayPill(listState: LazyListState, dayOf: Map<String, String>, modifier: Modifier) {
    val pill by remember(dayOf) {
        derivedStateOf {
            if (listState.isScrollInProgress) {
                listState.layoutInfo.visibleItemsInfo.lastOrNull()?.key?.let {
                    dayOf[it]
                }
            } else {
                null
            }
        }
    }
    pill?.let { DayPill(it, modifier) }
}

@Composable
private fun DayPill(label: String, modifier: Modifier) {
    Text(
        label,
        modifier.clip(
            RoundedCornerShape(Tokens.radiusPill)
        ).background(
            av.raised
        ).border(
            Tokens.hairline,
            av.border,
            RoundedCornerShape(Tokens.radiusPill)
        ).padding(horizontal = Tokens.sp6, vertical = Tokens.sp2),
        style = Type.label,
        color = av.fg,
        fontWeight = FontWeight.SemiBold,
    )
}

// When the chat was last seen and when it was opened. The app going out of sight counts as leaving the chat.
@Composable
private fun rememberSeen(hub: Hub, chatId: String): Pair<Long, Long> {
    var seen by remember(chatId) { mutableStateOf(hub.leftAt(chatId) to System.currentTimeMillis()) }
    var left by remember(chatId) { mutableStateOf(false) }
    LifecycleStartEffect(chatId) {
        if (left) seen = hub.leftAt(chatId) to System.currentTimeMillis()
        onStopOrDispose {
            left = true
            hub.leftChat(chatId)
        }
    }
    return seen
}

// Where the unread part starts, with what was finished meanwhile; a tap lists it.
@Composable
private fun NewLine(done: List<String>) {
    var open by rememberSaveable { mutableStateOf(false) }
    if (done.isEmpty()) {
        NewRule("New")
        return
    }
    Column(Modifier.fillMaxWidth().clickable(onClickLabel = if (open) "Hide" else "Show") { open = !open }) {
        NewRule(plural(done.size, "thing") + " done", Modifier.heightIn(min = Tokens.touch), open)
        if (open) {
            Column(Modifier.padding(bottom = Tokens.sp8), verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
                done.forEach { line ->
                    Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
                        AvIcon("check", null, Tokens.iconSm, tint = av.fgMuted)
                        Text(line, Modifier.weight(1f), style = Type.footnote, color = av.fg)
                    }
                }
            }
        }
    }
}

@Composable
private fun NewRule(label: String, modifier: Modifier = Modifier, open: Boolean? = null) {
    Row(
        modifier.fillMaxWidth().padding(vertical = Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        Divider(Modifier.weight(1f), color = av.err, thickness = Tokens.hairline)
        Text(label, style = Type.label, color = av.err, fontWeight = FontWeight.SemiBold)
        if (open != null) {
            AvIcon(if (open) "chevron-up" else "chevron-down", null, Tokens.iconSm, tint = av.err)
        }
    }
}

@Composable
private fun JumpButton(replies: Int, modifier: Modifier, onClick: () -> Unit) {
    val label = if (replies > 0) {
        "Jump to latest · ${plural(replies, "new reply", "new replies")}"
    } else {
        "Jump to latest"
    }
    Box(modifier) {
        val shape = RoundedCornerShape(Tokens.radiusPill)
        Box(
            Modifier.size(
                Tokens.touch
            ).shadow(
                Tokens.elev2,
                shape
            ).clip(shape).background(av.raised).border(BorderStroke(Tokens.hairline, av.borderCard), shape)
                .semantics { contentDescription = label }.clickable(onClick = onClick),
            contentAlignment = Alignment.Center,
        ) { AvIcon("arrow-down", null, Tokens.icon, tint = av.fg) }
        if (replies > 0) {
            Badge(
                if (replies > BADGE_MAX) "$BADGE_MAX+" else "$replies",
                BadgeTone.Quiet,
                Modifier.align(Alignment.TopEnd)
            )
        }
    }
}

@Composable
internal fun ItemRow(
    hub: Hub,
    it: Item,
    chat: String,
    cwd: String,
    settled: Boolean,
    onOpenAgent: (String) -> Unit,
    rewind: Item.User? = null,
    card: Boolean = false,
    answer: Boolean = false,
    readOnly: Boolean = false,
    fresh: Boolean = false,
    fork: Boolean = false,
    last: Boolean = false,
    aloud: ReadAloud? = null,
    // The one the steps are of, when that is not the chat.
    session: String? = null
) {
    when (it) {
        is Item.User -> UserRow(hub, it, chat, readOnly)
        is Item.Assistant -> AssistantRow(
            hub,
            chat,
            ReplyInfo(it, answer, rewind, fork, aloud),
            answer || rewind != null,
            last,
            fresh
        )
        is Item.System -> SystemRow(hub, it)
        is Item.Stopped -> StoppedLine()
        is Item.Step -> StepItem(hub, it, cwd, settled, session ?: chat, foldOpen(hub.chatView(chat), "step"))
        is Item.File -> FileItem(hub, it, cwd, card)
        is Item.Agent -> AgentRow(hub, it, chat, cwd, onOpenAgent)
        is Item.Blocked -> BlockedAsk(it.ev, hub)
        is Item.Review -> ChangeReview(it.ev, hub)
    }
}

@Composable
private fun AssistantRow(hub: Hub, chat: String, reply: ReplyInfo, ended: Boolean, last: Boolean, fresh: Boolean) {
    val it = reply.item
    var diagram by remember { mutableStateOf<String?>(null) }
    val text = @Composable {
        CompositionLocalProvider(LocalDiagramCard provides { src -> DiagramCard(src) { diagram = src } }) {
            Markdown(it.text, Modifier.fillMaxWidth(), it.streaming, reading = true, fresh = fresh)
        }
    }
    if (!it.streaming && ended) Reply(hub, chat, reply, last, text) else text()
    diagram?.let { src -> DiagramViewer(hub, src) { diagram = null } }
}

@Composable
private fun StepItem(hub: Hub, it: Item.Step, cwd: String, settled: Boolean, session: String, startOpen: Boolean) {
    when (it.use.name) {
        ALARM_TOOL -> AlarmCard(it, !settled)
        BUILD_TOOL -> BuildCard(hub, it)
        OPEN_TOOL -> OpenFileCard(hub, it, cwd)
        else -> StepRow(it, cwd, settled, StepOutputs(hub.outputs, session), startOpen)
    }
}

@Composable
private fun FileItem(hub: Hub, it: Item.File, cwd: String, card: Boolean) {
    if (it.error == null && card && isDocFile(it.path)) {
        DocCard(hub, it, cwd)
    } else if (it.error == null && isSketchPath(it.path)) {
        val written = it.uses.first().name == "Write"
        SketchCard(hub, it.path, if (written) "Sketch written" else "Sketch edited \u00B7 +${it.add} -${it.del}")
    } else {
        FileCard(hub, it, cwd)
    }
}

@Composable
private fun SystemRow(hub: Hub, it: Item.System) {
    val open = LocalOpenSaid.current
    val said by hub.store.state.select(it) { st -> said(it.id, it.text, st.runs) }
    val line = said
    if (open != null && line != null) {
        return if (line.about == PLAN_READY) PlanReady(line, open) else SaidByBuild(line) { open.open(line) }
    }
    val scope = rememberCoroutineScope()
    val from = it.from
    Text(
        it.text,
        if (from == null) Modifier else Modifier.clickable { scope.launch { hub.openSavedOver(from) } },
        style = Type.footnote,
        color = if (it.error) av.err else av.fgMuted
    )
}

fun Modifier.leftBar(color: androidx.compose.ui.graphics.Color, width: Dp = Tokens.strokeBold): Modifier =
    drawBehind { drawRect(color, size = androidx.compose.ui.geometry.Size(width.toPx(), size.height)) }
