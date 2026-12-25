package no.pradhan.agentview.nativeapp.chat.allwork

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.agents.AgentBody
import no.pradhan.agentview.nativeapp.chat.agents.AgentWork
import no.pradhan.agentview.nativeapp.chat.agents.buildAgents
import no.pradhan.agentview.nativeapp.chat.findInChat
import no.pradhan.agentview.nativeapp.chat.findStart
import no.pradhan.agentview.nativeapp.chat.hitBeforeLoaded
import no.pradhan.agentview.nativeapp.chat.old.Found
import no.pradhan.agentview.nativeapp.chat.old.FoundIn
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.chat.transcript.ItemRow
import no.pradhan.agentview.nativeapp.chat.transcript.buildTranscript
import no.pradhan.agentview.nativeapp.chat.transcript.shellText
import no.pradhan.agentview.nativeapp.chat.transcript.shellTokens
import no.pradhan.agentview.nativeapp.chat.work.RestOfOutput
import no.pradhan.agentview.nativeapp.chat.work.StepOutputs
import no.pradhan.agentview.nativeapp.chat.work.Whole
import no.pradhan.agentview.nativeapp.chat.work.outputParts
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.WorkPage
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.Mono
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import no.pradhan.agentview.nativeapp.ui.rememberNow
import no.pradhan.agentview.nativeapp.ui.select

// The page of a row of All work: what a command printed, what an agent was asked, said and did, or an earlier part of
// the chat.
@Composable
internal fun PiecePage(hub: Hub, chat: String, id: String, onBack: () -> Unit) {
    val piece = rememberPiece(hub, chat, id)
    val page = piece.page
    val cwd by hub.store.state.select { it.session?.cwd.orEmpty() }
    // The step of the agent that is open over its page.
    var open by rememberSaveable(id) { mutableStateOf<String?>(null) }
    val step = remember(page, open, cwd) { open?.let { s -> page?.let { stepPage(it.events, s, cwd, it.row.live) } } }
    val back = { if (step != null) open = null else onBack() }
    BackHandler(onBack = back)
    val outputs = StepOutputs(hub.outputs, chat)
    Column(Modifier.fillMaxSize()) {
        PieceHeader(hub, chat, id, step?.page ?: page, outputs, back)
        when {
            step?.page?.command != null -> CommandBody(step.page, step.page.command, outputs)
            step != null -> StepBody(step, outputs)
            page == null && piece.failed ->
                Missing("This piece of work could not be loaded.", piece::retry)
            page == null -> Loading("Loading\u2026", small = false)
            page.command != null -> CommandBody(page, page.command, outputs)
            page.row.kind == "agent" -> AgentPiece(hub, chat, page, piece, cwd) { open = it }
            else -> EarlierPart(hub, chat, page, piece)
        }
    }
}

@Composable
private fun PieceHeader(
    hub: Hub,
    chat: String,
    id: String,
    page: WorkPage?,
    outputs: StepOutputs,
    onBack: () -> Unit
) {
    val row = page?.row ?: hub.allWork.row(chat, id)
    val now by rememberNow(row?.live == true)
    val copy = rememberCopyText()
    PageHeader(row?.title.orEmpty(), onBack, subtitle = row?.let { r -> { Sub(rowSays(r, now)) } }) {
        val whole = page?.takeIf { it.command != null }?.let { wholeText(it, outputs) }
        if (!whole.isNullOrEmpty()) IconBtn("copy", "Copy output", { copy(whole, "Output") })
        if (row?.stop == true) StopButton(hub, row)
    }
}

// All it printed, null while only the first part of it is here.
private fun wholeText(page: WorkPage, outputs: StepOutputs): String? =
    (outputs.of(page.row.id) as? Whole.Here)?.text ?: page.text.takeIf { !page.cut }

@Composable
private fun ColumnScope.CommandBody(page: WorkPage, command: String, outputs: StepOutputs) {
    val text = wholeText(page, outputs) ?: page.text
    val parts = remember(text) { if (text.isBlank()) emptyList() else outputParts(text) }
    val spans = remember(command) { shellTokens(command) }
    // It printed more until it ended.
    val whole = outputs.of(page.row.id)
    LaunchedEffect(page.row.id, page.row.live, whole) { if (!page.row.live) outputs.renew(page.row.id) }
    Box(Modifier.weight(1f).padding(Tokens.listPad)) {
        SelectionContainer {
            LazyColumn(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(Tokens.radiusLg)).background(av.sunken),
                contentPadding = PaddingValues(Tokens.sp6)
            ) {
                item { Text(shellText(spans), Modifier.padding(bottom = Tokens.sp6), style = Mono, color = av.fgMuted) }
                items(parts) { Text(it, style = Mono, color = av.fg) }
                if (parts.isEmpty() && !page.row.live) {
                    item { Text("(no output)", style = Mono, color = av.fgMuted) }
                }
            }
        }
    }
    if (page.cut) {
        val rest = ChatEvent(page.row.id, "tool_result", toolUseId = page.row.id, cut = true)
        val foot = Modifier.padding(horizontal = Tokens.listPad).padding(bottom = Tokens.sp4)
        RestOfOutput(rest, outputs, foot, page = true, runs = page.row.live)
    }
}

@Composable
private fun AgentPiece(
    hub: Hub,
    chat: String,
    page: WorkPage,
    piece: Piece,
    cwd: String,
    onStep: (String) -> Unit
) {
    val steps = remember(page.events) {
        val all = buildAgents(page.events).firstOrNull { it.id == page.row.id }?.item?.steps.orEmpty()
        // Its last words are the report, which stands over the steps.
        val last = all.lastOrNull() as? Item.Assistant
        if (!page.row.live && last != null && last.text == page.report) all.dropLast(1) else all
    }
    val work = AgentWork(page.row.id, page.prompt, page.report, steps, page.row.live)
    val openAgent = { agent: String -> hub.openPiece(chat, agent) }
    AgentBody(hub, work, chat, openAgent, earlier = { Earlier(page, piece) }) { item ->
        val uses = usesOf(item)
        if (uses.isEmpty()) {
            ItemRow(hub, item, chat, cwd, !page.row.live, openAgent, readOnly = true)
        } else {
            StepLines(uses, cwd) { if (item is Item.Agent) openAgent(it.id) else onStep(it.id) }
        }
    }
}

@Composable
private fun Earlier(page: WorkPage, piece: Piece) {
    val scope = rememberCoroutineScope()
    if (page.earlier == 0) return
    val label = if (piece.loadingEarlier) "Loading earlier\u2026" else "Show earlier (${page.earlier} hidden)"
    MoreRow(label, { scope.launch { piece.more() } }, start = Tokens.listPad)
}

// The transcript of the chat from before a /clear, opened at what a search found in it.
@Composable
private fun EarlierPart(hub: Hub, chat: String, page: WorkPage, piece: Piece) {
    val items = remember(page.events) {
        buildTranscript(page.events).filter { it !is Item.Blocked && it !is Item.Review }
    }
    val list = rememberLazyListState()
    val found = rememberFound(hub, page, piece)
    val open = { agent: String -> hub.openPiece(chat, agent) }
    LaunchedEffect(found) {
        val at = items.indexOfFirst { it.id == found?.id }
        if (at >= 0) list.scrollToItem(at + 1)
    }
    LazyColumn(Modifier.fillMaxSize(), list, contentPadding = PaddingValues(bottom = Tokens.sp16)) {
        item { Earlier(page, piece) }
        items(items, key = { it.id }) { item ->
            Box(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)) {
                FoundIn(found, item.id) {
                    ItemRow(hub, item, chat, "", true, open, readOnly = true, session = page.row.id)
                }
            }
        }
    }
}

// What the search that opened this part looked for. Older pages load until it is there.
@Composable
private fun rememberFound(hub: Hub, page: WorkPage, piece: Piece): Found? {
    val find = hub.findRequest.collectAsStateWithLifecycle().value?.takeIf { it.sub == page.row.id }
    var found by remember(page.row.id) { mutableStateOf<Found?>(null) }
    LaunchedEffect(find, page.events) {
        if (find == null) return@LaunchedEffect
        if (page.earlier > 0 && hitBeforeLoaded(page.events, find.query, find.at)) return@LaunchedEffect piece.more()
        val hits = findInChat(page.events, find.query, find.at)
        found = hits.getOrNull(findStart(page.events, hits, find.at))?.let { Found(it, find.query) }
        hub.findRequest.value = null
    }
    return found
}
