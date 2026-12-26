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
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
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
import io.github.anshuman13.tilework.Badge
import io.github.anshuman13.tilework.BadgeTone
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonSize
import io.github.anshuman13.tilework.Divider
import io.github.anshuman13.tilework.EmptyState
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import io.github.anshuman13.tilework.plural
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.chatView
import no.pradhan.agentview.nativeapp.app.hub.loadEarlier
import no.pradhan.agentview.nativeapp.app.hub.retryTurn
import no.pradhan.agentview.nativeapp.chat.ChatFinds
import no.pradhan.agentview.nativeapp.chat.ChatLoading
import no.pradhan.agentview.nativeapp.chat.agents.Agent
import no.pradhan.agentview.nativeapp.chat.allwork.openAllWork
import no.pradhan.agentview.nativeapp.chat.build.BUILD_TOOL
import no.pradhan.agentview.nativeapp.chat.build.BuildCard
import no.pradhan.agentview.nativeapp.chat.build.ReviewLine
import no.pradhan.agentview.nativeapp.chat.buildpage.LocalOpenSaid
import no.pradhan.agentview.nativeapp.chat.buildpage.PLAN_READY
import no.pradhan.agentview.nativeapp.chat.buildpage.PlanReady
import no.pradhan.agentview.nativeapp.chat.buildpage.SaidByBuild
import no.pradhan.agentview.nativeapp.chat.buildpage.said
import no.pradhan.agentview.nativeapp.chat.composer.BlockedAsk
import no.pradhan.agentview.nativeapp.chat.find.OpenAtGoTo
import no.pradhan.agentview.nativeapp.chat.old.FoundIn
import no.pradhan.agentview.nativeapp.chat.old.FoundList
import no.pradhan.agentview.nativeapp.chat.old.FoundMessage
import no.pradhan.agentview.nativeapp.chat.old.OpenAtFound
import no.pradhan.agentview.nativeapp.chat.running.waitedCommand
import no.pradhan.agentview.nativeapp.chat.transcript.reply.Reply
import no.pradhan.agentview.nativeapp.chat.transcript.reply.ReplyInfo
import no.pradhan.agentview.nativeapp.chat.work.StepOutputs
import no.pradhan.agentview.nativeapp.chat.work.openSavedOver
import no.pradhan.agentview.nativeapp.codex.memory.LearnedLines
import no.pradhan.agentview.nativeapp.codex.memory.LearnedTurn
import no.pradhan.agentview.nativeapp.codex.memory.rememberLearned
import no.pradhan.agentview.nativeapp.ui.LocalDiagramCard
import no.pradhan.agentview.nativeapp.ui.Markdown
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
    val newId = remember(items, seen) {
        if (view.part) null else newMarker(items, view.ats, seen.first, seen.second)
    }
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
    val listState = rememberSaveable(chatId, saver = LazyListState.Saver) { LazyListState() }
    val loading by hub.loadingEarlier.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val stick = rememberSaveable(chatId) { mutableStateOf(true) }
    // An older part of the chat ends before the newest message.
    val part by rememberUpdatedState(view.part)
    val atBottom by remember {
        derivedStateOf {
            val at = listState.firstVisibleItemIndex == 0 && listState.firstVisibleItemScrollOffset < TOP_SLACK_PX
            at && !part
        }
    }
    ReadOnScroll(hub, listState, atBottom)
    val jump by hub.jumpTurn.collectAsStateWithLifecycle()
    DisposableEffect(atBottom, finding, jump) {
        hub.store.atLatest = atBottom && !finding && jump == null
        onDispose { hub.store.atLatest = false }
    }
    var leftId by remember(chatId) { mutableStateOf<String?>(null) }
    // The newest row of an older part is not the newest of the chat, so what loads after it is not new.
    LaunchedEffect(atBottom, view.part) {
        leftId = if (atBottom) null else leftId ?: rows.firstOrNull()?.id?.takeIf { !view.part }
    }
    val replies = remember(items, leftId) { leftId?.let { newReplies(items, it) } ?: 0 }
    val blank = rows.isEmpty() && earlier > 0
    val nearTop by remember {
        derivedStateOf {
            val info = listState.layoutInfo
            (info.visibleItemsInfo.lastOrNull()?.index ?: 0) >= info.totalItemsCount - TOP_ROWS
        }
    }
    val earlierDue = rememberEarlierDue(hub, chatId, view.replyCount, loading, earlier, settled, nearTop)
    // Nothing to show yet.
    val loads = rows.isEmpty() &&
        !(settled && noEvents == view.events.isEmpty() && !(blank && (loading || earlierDue)))
    val pin = remember(chatId) { mutableStateOf(false) }
    val waits by hub.store.state.select { waitedCommand(it.session) != null }
    val asks by hub.store.state.select { it.pending.isNotEmpty() }
    val connected by hub.connected.collectAsStateWithLifecycle()
    val works = (running || waits) && !view.part
    // Nothing moves while it waits for you or the Mac is out of reach.
    val moves = works && !asks && connected
    LoadLater(hub, chatId, view, listState)
    val open = remember(items, seen, works) { opensAt(items, view.ats, seen.first, works) }
    val lead = (if (failed != null) 1 else 0) + (if (moves) 1 else 0)
    TrackPrompt(listState, list, lead, atBottom, onPrompt)
    FollowNewest(hub, view, list, listState, stick, pin, atBottom, chatId, open, lead)
    NotePlace(hub.places, chatId, list, view.ats, listState, atBottom)
    ReturnToPlace(hub, chatId, PlaceList(list, view.ats, listState, lead), settled) { stick.value = !it }
    JumpToTurn(hub, jump, list, listState, stick, pin, lead)
    val leaveLatest = {
        stick.value = false
        pin.value = false
    }
    OpenAtGoTo(hub, finds, view, FoundList(list, listState, lead), leaveLatest, onOpenSteps)
    OpenAtFound(hub, finds, view, FoundList(list, listState, lead), leaveLatest, onOpenSteps)

    val aloud = rememberReadAloud(hub, chatId)
    val learned = rememberLearned(hub, sessionId ?: chatId, view.events, running)
    val width by hub.transcriptWidth.collectAsStateWithLifecycle()
    BoxWithConstraints(modifier) {
        val side = maxOf(Tokens.listPad, (maxWidth - if (width == "wide") WIDE_MAX else Tokens.pageMax) / 2)
        LazyColumn(
            Modifier.fillMaxSize(),
            state = listState,
            reverseLayout = true,
            // A short chat starts under the header.
            verticalArrangement = Arrangement.Top,
            contentPadding = PaddingValues(horizontal = side, vertical = Tokens.sp8),
        ) {
            if (moves) item(key = "working") { Working(hub, view, cwd) }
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
                            color = palette.err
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
                list,
                newKey,
                RowsAbout(
                    hub, chatId, cwd, running, canFork, fresh, aloud, onOpenAgent, onOpenSteps, learned,
                    finds.found.value, view.days, view.docCards, if (canRewind) view.rewinds else emptyMap(),
                    view.answers, view.openAnswer, view.lastReply,
                    if (works || view.part) emptyList() else view.finished
                )
            )
            if (earlier > 0 && !loads) {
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
                            color = palette.fgMuted
                        )
                    }
                }
            }
            if (rows.isEmpty()) {
                item(key = "empty") {
                    if (loads) {
                        ChatLoading(hub, chatId, settled)
                    } else {
                        EmptyState(
                            "No messages yet",
                            hint = "Your prompts, the agent's steps and replies show up here",
                            icon = "comment-discussion"
                        )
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
                // The newest messages take the place of the older part, and the list goes to their end by itself.
                if (view.part) hub.store.leavePart() else scope.launch { listState.animateScrollToItem(0) }
            }
        }
    }
}

// What every row is drawn with. Its fields stay equal while a reply streams, unlike the view, so only the row that
// grows is drawn again.
@Immutable
private data class RowsAbout(
    val hub: Hub,
    val chatId: String,
    val cwd: String,
    val running: Boolean,
    val canFork: Boolean,
    val fresh: FreshReplies,
    val aloud: ReadAloud,
    val onOpenAgent: (String) -> Unit,
    val onOpenSteps: (String) -> Unit,
    val learned: LearnedTurn,
    val found: FoundMessage?,
    val days: Map<String, String>,
    val docCards: Set<String>,
    val rewinds: Map<String, Item.User>,
    val answers: Set<String>,
    val openAnswer: String?,
    val lastReply: String?,
    val finished: List<String>
)

private fun LazyListScope.transcriptRows(list: List<FoldRow>, newKey: String?, about: RowsAbout) {
    itemsIndexed(list, key = { _, r -> r.key }, contentType = { _, r ->
        (r as? FoldRow.Row)?.it?.let {
            it::class
        } ?: r::class
    }) { i, r ->
        Column(Modifier.gap(gapAbove(list.getOrNull(i + 1), r))) {
            about.days[r.key]?.let { DayDivider(it) }
            if (r.key == newKey) NewLine()
            when (r) {
                is FoldRow.Fold -> TaskLines(about.hub, r, about.cwd, about.running && r.last, about.onOpenSteps)
                is FoldRow.Row -> SaidRow(about, r.it)
            }
            if (i == 0) {
                if (about.finished.isNotEmpty()) {
                    FinishedThings(about.finished) { about.hub.openAllWork(about.chatId) }
                }
                LearnedLines(about.hub, about.learned)
            }
        }
    }
}

@Composable
private fun SaidRow(about: RowsAbout, it: Item) {
    val running = about.running
    val born = remember(it.id) { about.fresh.take(it.id) }
    val answer = it.id in about.answers
    FoundIn(about.found, it.id) {
        ItemRow(
            about.hub,
            it,
            about.chatId,
            about.cwd,
            !running,
            about.onOpenAgent,
            if (running) null else about.rewinds[it.id],
            card = it.id in about.docCards,
            answer = answer && (!running || it.id != about.openAnswer),
            fork = about.canFork && !running && answer,
            fresh = born,
            last = it.id == about.lastReply,
            aloud = about.aloud
        )
    }
}

@Composable
private fun DayDivider(label: String) =
    Box(Modifier.fillMaxWidth().padding(bottom = Tokens.sp8), contentAlignment = Alignment.Center) {
        Text(label, style = Type.label, color = palette.fgMuted)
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
            palette.raised
        ).border(
            Tokens.hairline,
            palette.border,
            RoundedCornerShape(Tokens.radiusPill)
        ).padding(horizontal = Tokens.sp6, vertical = Tokens.sp2),
        style = Type.label,
        color = palette.fg,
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

// Where the unread part starts.
@Composable
private fun NewLine() {
    Row(
        Modifier.fillMaxWidth().padding(vertical = Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        Divider(Modifier.weight(1f), color = palette.border, thickness = Tokens.hairline)
        Text("New", style = Type.label, color = palette.fgMuted, fontWeight = FontWeight.SemiBold)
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
            ).clip(shape).background(palette.raised).border(BorderStroke(Tokens.hairline, palette.borderCard), shape)
                .semantics { contentDescription = label }.clickable(onClick = onClick),
            contentAlignment = Alignment.Center,
        ) { TileworkIcon("arrow-down", null, Tokens.icon, tint = palette.fg) }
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
        is Item.System -> if (it.starts) DayDivider(it.text) else SystemRow(hub, it)
        is Item.Stopped -> StoppedLine()
        is Item.Step -> StepItem(hub, it, cwd, settled, session ?: chat, foldOpen(hub.chatView(chat), "step"))
        is Item.File -> FileItem(hub, it, cwd, card)
        is Item.Agent -> AgentRow(hub, it, chat, cwd, onOpenAgent)
        is Item.Blocked -> BlockedAsk(it.ev, hub)
        is Item.Review -> ReviewLine(it.ev, hub)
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
    val outputs = StepOutputs(hub.outputs, session)
    val denied = remember(it, cwd) { deniedWords(it.use, it.result, cwd) }
    if (denied != null) return DeniedRow(it, denied, outputs)
    val answers = remember(it) { answersOf(it.use, it.result) }
    if (answers.isNotEmpty()) return YourAnswers(answers)
    when (it.use.name) {
        ALARM_TOOL -> AlarmCard(it, !settled)
        BUILD_TOOL -> BuildCard(hub, it)
        OPEN_TOOL -> OpenFileCard(hub, it, cwd)
        else -> StepRow(it, cwd, settled, outputs, startOpen)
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
        color = if (it.error) palette.err else palette.fgMuted
    )
}

fun Modifier.leftBar(color: androidx.compose.ui.graphics.Color, width: Dp = Tokens.strokeBold): Modifier =
    drawBehind { drawRect(color, size = androidx.compose.ui.geometry.Size(width.toPx(), size.height)) }
