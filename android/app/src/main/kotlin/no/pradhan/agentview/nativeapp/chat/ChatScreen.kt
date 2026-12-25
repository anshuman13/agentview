package no.pradhan.agentview.nativeapp.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.closeChat
import no.pradhan.agentview.nativeapp.app.hub.closeTranscript
import no.pradhan.agentview.nativeapp.app.hub.gitStatus
import no.pradhan.agentview.nativeapp.app.hub.pulls
import no.pradhan.agentview.nativeapp.app.hub.showTranscript
import no.pradhan.agentview.nativeapp.app.sketchLink
import no.pradhan.agentview.nativeapp.chat.allwork.openPiece
import no.pradhan.agentview.nativeapp.chat.buildpage.BuildPage
import no.pradhan.agentview.nativeapp.chat.buildpage.LocalOpenSaid
import no.pradhan.agentview.nativeapp.chat.buildpage.PageChat
import no.pradhan.agentview.nativeapp.chat.buildpage.PageView
import no.pradhan.agentview.nativeapp.chat.buildpage.SaidPage
import no.pradhan.agentview.nativeapp.chat.buildpage.TalkView
import no.pradhan.agentview.nativeapp.chat.buildpage.rememberBuildPage
import no.pradhan.agentview.nativeapp.chat.buildpage.rememberCarded
import no.pradhan.agentview.nativeapp.chat.chats.ChatsSheet
import no.pradhan.agentview.nativeapp.chat.chats.rememberChatStep
import no.pradhan.agentview.nativeapp.chat.composer.ChatActions
import no.pradhan.agentview.nativeapp.chat.composer.ComposerSheets
import no.pradhan.agentview.nativeapp.chat.composer.Picker
import no.pradhan.agentview.nativeapp.chat.find.ChatFind
import no.pradhan.agentview.nativeapp.chat.find.FindPage
import no.pradhan.agentview.nativeapp.chat.old.Found
import no.pradhan.agentview.nativeapp.chat.running.JobSheet
import no.pradhan.agentview.nativeapp.chat.running.rememberRunningWork
import no.pradhan.agentview.nativeapp.chat.transcript.ChatView
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.chat.transcript.StepsPage
import no.pradhan.agentview.nativeapp.chat.transcript.relPath
import no.pradhan.agentview.nativeapp.chat.work.AskSideSheet
import no.pradhan.agentview.nativeapp.chat.work.BuildHead
import no.pradhan.agentview.nativeapp.chat.work.Over
import no.pradhan.agentview.nativeapp.chat.work.TranscriptUnread
import no.pradhan.agentview.nativeapp.chat.work.openAside
import no.pradhan.agentview.nativeapp.chat.work.rememberBuildHead
import no.pradhan.agentview.nativeapp.chat.work.rememberParent
import no.pradhan.agentview.nativeapp.codex.autopilot.activeRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.ops.PullRequest
import no.pradhan.agentview.nativeapp.ops.PullsScreen
import no.pradhan.agentview.nativeapp.ops.branchPr
import no.pradhan.agentview.nativeapp.sessions.rowId
import no.pradhan.agentview.nativeapp.sessions.rowsById
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FilePath
import no.pradhan.agentview.nativeapp.ui.LocalOpenFile
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.workspace.ChangesPager
import no.pradhan.agentview.nativeapp.workspace.isSketchPath

class ChatPanels {
    var job by mutableStateOf(false)
    var chats by mutableStateOf(false)
    var memory by mutableStateOf(false)
    var tools by mutableStateOf(false)
    var find by mutableStateOf(false)

    // The prompt of the turn being read, once it is scrolled out of view.
    var prompt by mutableStateOf<Item.User?>(null)
    var file by mutableStateOf<FilePath?>(null)
    var dialog by mutableStateOf<String?>(null)

    var askSide by mutableStateOf(false)

    // The words of Find and what they found.
    internal val look = ChatFind()

    // What a search found here, while its line stands out.
    internal val found = mutableStateOf<Found?>(null)

    // The fold whose steps show over the chat.
    var steps by mutableStateOf<String?>(null)
    internal var composerSheet by mutableStateOf<Picker?>(null)

    // The bar goes, and the word stands out no longer.
    fun leaveFind() {
        look.at = null
        found.value = null
    }

    fun openFile(
        path: String,
        line: Int?,
        chat: String,
        session: String? = null
    ) { file = FilePath(path, line, chat, session) }

    companion object {
        // What is still there on the way back from a page the chat opened, such as a sketch.
        val Saver = listSaver<ChatPanels, Any?>({ listOf(it.steps, it.find) }) { saved ->
            ChatPanels().apply {
                steps = saved[0] as String?
                find = saved[1] as Boolean
            }
        }
    }
}

// Opens a path the chat names: a sketch on the Sketches page, any other file in the File sheet.
internal fun pathOpener(hub: Hub, panels: ChatPanels, live: LiveChat): (String, Int?) -> Unit = { path, line ->
    if (isSketchPath(path)) {
        hub.link.value = sketchLink(path)
    } else {
        panels.openFile(path, line, live.id, live.sessionId)
    }
}

// What the header shows beyond the chat itself.
internal class HeaderFacts(
    val pr: PullRequest?,
    val onReview: (() -> Unit)?,
    val onPr: (Int) -> Unit,
    // A swipe on the title: true for the next open chat, false for the previous one.
    val onStep: (Boolean) -> Boolean,
    // The chat this build or side chat stands over, and what it is.
    val over: Over? = null,
    val what: String = "",
    // The chat's newest build.
    val build: BuildHead? = null,
    val onParent: () -> Unit = {},
    val onSibling: (String) -> Unit = {}
)

fun fileChat(f: FilePath, live: List<LiveChat>, fallback: String): String =
    f.session?.let { s -> live.firstOrNull { it.sessionId == s }?.id } ?: f.chat ?: fallback

@Composable
fun ChatScreen(hub: Hub, onBack: (() -> Unit)? = null) {
    val store = hub.store.state
    val shownId by store.select { it.shownId }
    val session by store.select { it.session }
    val job by store.select { st -> activeRun(st.runs, st.shownId)?.takeIf { it.kind == "job" } }
    val settled by store.select { it.settled }
    val hasEvents by store.select { it.events.isNotEmpty() }
    val feed by hub.transcript.view.collectAsStateWithLifecycle()
    val view = if (feed.chat == shownId) feed else ChatView.EMPTY
    val connected by hub.connected.collectAsStateWithLifecycle()
    val live = rememberShownChat(hub, hasEvents)
    if (live == null) {
        Column(Modifier.fillMaxSize()) {
            PageHeader("Chat", onBack)
            EmptyState("No chat open", "Open a chat from Sessions")
        }
        return
    }
    val panels = rememberSaveable(live.id, saver = ChatPanels.Saver) { ChatPanels() }
    val ws by hub.workspace.collectAsStateWithLifecycle()
    val root = remember(ws.saved, live.sessionId) { rowsById(ws.saved).rowId(live.sessionId) }
    val asked = hub.findRequest.collectAsStateWithLifecycle().value?.takeIf {
        it.sessionId == live.sessionId || it.sessionId == root
    }
    val request = asked?.takeIf { settled && view.events.isNotEmpty() }
    val subFind = request?.takeIf { it.sub != null && it.sub != live.sessionId }
    val findRequest = request?.takeIf { subFind == null }
    LaunchedEffect(subFind) { subFind?.sub?.let { hub.openPiece(live.id, it) } }
    val running = session?.running ?: live.running
    val cwd = session?.cwd ?: live.cwd
    val edits = remember(view.changed, cwd) { view.changed.map { relPath(it, cwd) }.filter { !it.startsWith("/") } }
    val changed = remember(edits) { edits.distinct() }
    var review by rememberSaveable(live.id) { mutableStateOf<Int?>(null) }
    var reviewed by rememberSaveable(live.id) { mutableStateOf(listOf<String>()) }
    // "path\tedits": a reverted file stays hidden until the agent edits it again.
    var reverted by rememberSaveable(live.id) { mutableStateOf(listOf<String>()) }
    val left = remember(changed, reverted) { changed.filter { p -> "$p\t${edits.count { it == p }}" !in reverted } }
    review?.let { start ->
        ChangesPager(
            hub,
            left,
            start,
            reviewed.toSet(),
            { reviewed = reviewed + it },
            { p -> reverted = reverted + "$p\t${edits.count { it == p }}" },
            onBack = { review = null }
        )
        return
    }
    val (prLoad) = rememberLoad(live.id, cwd, live.pr) { branchPr(hub.pulls(false), hub.gitStatus().branch, live.pr) }
    var prOpen by rememberSaveable(live.id) { mutableStateOf<Int?>(null) }
    prOpen?.let {
        PullsScreen(hub, onBack = { prOpen = null }, initial = it)
        return
    }

    // While an older part shows, what the chat does now is not in it.
    val newest by hub.newest.view.collectAsStateWithLifecycle()
    val work = rememberRunningWork(hub, live, if (view.part && newest.chat == shownId) newest else view)
    val parent = rememberParent(hub, live, onBack)
    val build = rememberBuildHead(hub, live.id, panels, finding = panels.find || asked != null)
    val page = rememberBuildPage(hub, live.id, session?.plan, build?.run)
    val facts = HeaderFacts(
        prLoad.data,
        onReview = if (left.isEmpty()) null else ({ review = 0 }),
        onPr = { prOpen = it },
        onStep = rememberChatStep(hub, live.id, work.others),
        over = parent?.over,
        what = if (build == null) "side chat" else "build",
        onParent = { parent?.back?.invoke() },
        build = build,
        onSibling = { hub.openAside(it) }
    )
    val finds = ChatFinds(findRequest, panels.found) {
        panels.look.missed = true
        panels.find = true
    }
    val talk = ChatTalk(live, session, panels, view, work, finds, { hub.openPiece(live.id, it) }, build)
    val typed = remember(live.id) { TypedHere() }
    if (page != null) {
        val title = live.title.ifBlank { UNTITLED }
        val saved = (live.sessionId ?: session?.sessionId) != null
        TalkPage(hub, page, PageChat(title, cwd, saved, panels, facts), talk, typed.now, onBack)
    } else {
        val typing = session != null && keyboardOpen()
        SideEffect { typed.now = typing }
        Column(Modifier.fillMaxSize()) {
            ChatHeader(
                hub,
                live,
                session,
                panels,
                cwd,
                facts,
                onBack
            )
            if (!connected && hasEvents) OfflineLine()
            Conversation(hub, talk, withChats = onBack != null)
        }
    }
    if (panels.find) FindPage(hub, live.id, live.provider, panels.look) { panels.find = false }
    panels.steps?.let { id ->
        CompositionLocalProvider(LocalOpenFile provides pathOpener(hub, panels, live)) {
            StepsPage(hub, id, cwd, panels.found.value, talk.onOpenAgent) { panels.steps = null }
        }
    }
    job?.takeIf { panels.job }?.let { JobSheet(hub, it, live) { panels.job = false } }
    if (panels.askSide) AskSideSheet(hub, live.id) { panels.askSide = false }
    if (panels.chats) ChatsSheet(hub, work.others, cwd) { panels.chats = false }
    val leave = { onBack?.invoke() ?: Unit }
    val sessionId = live.sessionId ?: session?.sessionId
    val actions = ChatActions(
        live.title.ifBlank { UNTITLED },
        onRename = if (sessionId == null) null else ({ panels.dialog = "rename" }),
        onJob = if (job == null) null else ({ panels.job = true }),
        onTools = { panels.tools = true },
        onClose = {
            if (running || live.pending > 0) {
                panels.dialog = "close"
            } else {
                hub.closeChat(live.id)
                leave()
            }
        }
    )
    ComposerSheets(hub, session, panels.composerSheet, actions) { panels.composerSheet = it }
    ChatSheets(hub, live, session, panels, cwd, leave)
}

// Whether the keyboard was open in the chat before it got its page.
private class TypedHere(var now: Boolean = false)

// The build's page, or the conversation in its place. typing: you were writing when the chat got its page.
@Composable
private fun TalkPage(
    hub: Hub,
    page: BuildPage,
    chat: PageChat,
    talk: ChatTalk,
    typing: Boolean,
    onBack: (() -> Unit)?
) {
    val id = page.chat
    val history by hub.history.collectAsStateWithLifecycle()
    val connected by hub.connected.collectAsStateWithLifecycle()
    val talking = history.top.transcript
    // A plan that arrives while you type does not take the box away.
    LaunchedEffect(id) { if (typing) hub.showTranscript(id) }
    LaunchedEffect(id, talking) {
        if (talking) return@LaunchedEffect
        // What the conversation told the chat's header.
        hub.shell.reading.value = false
        talk.panels.prompt = null
    }
    // Where you were on the page stays while you talk.
    val kept = rememberSaveableStateHolder()
    if (!talking) {
        TranscriptUnread(hub, id)
        return kept.SaveableStateProvider("page") {
            PageView(page, chat, onBack) {
                if (!connected) OfflineLine("Offline. This may be out of date.")
                ChatAsks(hub, talk, rememberCarded(page))
            }
        }
    }
    TalkInPlace(hub, page, chat, talk, withChats = onBack != null)
}

@Composable
private fun TalkInPlace(hub: Hub, page: BuildPage, chat: PageChat, talk: ChatTalk, withChats: Boolean) {
    val connected by hub.connected.collectAsStateWithLifecycle()
    val close = {
        talk.panels.find = false
        hub.closeTranscript(page.chat)
    }
    val slug = page.plan?.slug
    val said = remember(page, slug) {
        SaidPage(slug) {
            close()
            page.show(it)
        }
    }
    TalkView(page, chat, close) {
        if (!connected) OfflineLine()
        CompositionLocalProvider(LocalOpenSaid provides said) { Conversation(hub, talk, withChats) }
    }
}

// The one row under the header.
@Composable
private fun OfflineLine(text: String = "Offline. Showing the saved transcript.") = Text(
    text,
    Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
    style = Type.footnote,
    color = av.fgMuted
)

@Composable
private fun rememberShownChat(hub: Hub, hasEvents: Boolean): LiveChat? {
    val shown by hub.store.state.select { st -> st.live.firstOrNull { it.id == st.shownId } }
    val shownId by hub.store.state.select { it.shownId }
    val connected by hub.connected.collectAsStateWithLifecycle()
    val cached = shownId.isNotEmpty() && hasEvents
    return shown ?: if (cached && !connected) LiveChat(shownId, remember(shownId) { hub.savedTitle(shownId) }) else null
}
