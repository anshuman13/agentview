package no.pradhan.agentview.nativeapp.chat

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.SpecLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.gitStatus
import no.pradhan.agentview.nativeapp.app.hub.pulls
import no.pradhan.agentview.nativeapp.app.hub.runControl
import no.pradhan.agentview.nativeapp.app.hub.runInTerminal
import no.pradhan.agentview.nativeapp.app.hub.showDesign
import no.pradhan.agentview.nativeapp.app.hub.submit
import no.pradhan.agentview.nativeapp.app.sketchLink
import no.pradhan.agentview.nativeapp.chat.chats.ChatsSheet
import no.pradhan.agentview.nativeapp.chat.chats.rememberChatStep
import no.pradhan.agentview.nativeapp.chat.composer.Composer
import no.pradhan.agentview.nativeapp.chat.composer.PendingList
import no.pradhan.agentview.nativeapp.chat.composer.Picker
import no.pradhan.agentview.nativeapp.chat.design.designRun
import no.pradhan.agentview.nativeapp.chat.outline.OutlineSheet
import no.pradhan.agentview.nativeapp.chat.running.Running
import no.pradhan.agentview.nativeapp.chat.running.RunningSheet
import no.pradhan.agentview.nativeapp.chat.running.rememberRunningWork
import no.pradhan.agentview.nativeapp.chat.transcript.ChatView
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.chat.transcript.StepsSheet
import no.pradhan.agentview.nativeapp.chat.transcript.Transcript
import no.pradhan.agentview.nativeapp.chat.transcript.lastReplyAt
import no.pradhan.agentview.nativeapp.chat.transcript.relPath
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.chat.waiting.WaitingStrip
import no.pradhan.agentview.nativeapp.chat.work.AskSideSheet
import no.pradhan.agentview.nativeapp.chat.work.BuildFacts
import no.pradhan.agentview.nativeapp.chat.work.BuildTasks
import no.pradhan.agentview.nativeapp.chat.work.MessagesOnDemand
import no.pradhan.agentview.nativeapp.chat.work.Over
import no.pradhan.agentview.nativeapp.chat.work.buildRun
import no.pradhan.agentview.nativeapp.chat.work.openWork
import no.pradhan.agentview.nativeapp.chat.work.rememberParent
import no.pradhan.agentview.nativeapp.codex.autopilot.BUILD_APPROVE
import no.pradhan.agentview.nativeapp.codex.autopilot.RunReview
import no.pradhan.agentview.nativeapp.codex.autopilot.SHOW_DESIGN
import no.pradhan.agentview.nativeapp.codex.autopilot.activeRun
import no.pradhan.agentview.nativeapp.codex.autopilot.asksDesign
import no.pradhan.agentview.nativeapp.codex.autopilot.buildHead
import no.pradhan.agentview.nativeapp.codex.autopilot.hasDesign
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.asked
import no.pradhan.agentview.nativeapp.net.providerLabel
import no.pradhan.agentview.nativeapp.ops.PullRequest
import no.pradhan.agentview.nativeapp.ops.PullsScreen
import no.pradhan.agentview.nativeapp.ops.branchPr
import no.pradhan.agentview.nativeapp.sessions.rowId
import no.pradhan.agentview.nativeapp.sessions.rowsById
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FilePath
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.LocalOpenFile
import no.pradhan.agentview.nativeapp.ui.LocalRunShell
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.ui.transcriptDensity
import no.pradhan.agentview.nativeapp.workspace.ChangesPager
import no.pradhan.agentview.nativeapp.workspace.isSketchPath

class ChatPanels {
    var running by mutableStateOf(false)

    var chats by mutableStateOf(false)
    var memory by mutableStateOf(false)
    var tools by mutableStateOf(false)
    var find by mutableStateOf(false)
    var outline by mutableStateOf(false)

    // The prompt of the turn being read, once it is scrolled out of view.
    var prompt by mutableStateOf<Item.User?>(null)
    var file by mutableStateOf<FilePath?>(null)
    var dialog by mutableStateOf<String?>(null)

    var askSide by mutableStateOf(false)

    // The fold whose steps the Steps sheet shows.
    var steps by mutableStateOf<String?>(null)
    internal var composerSheet by mutableStateOf<Picker?>(null)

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
private fun pathOpener(hub: Hub, panels: ChatPanels, live: LiveChat): (String, Int?) -> Unit = { path, line ->
    if (isSketchPath(path)) {
        hub.link.value = sketchLink(path)
    } else {
        panels.openFile(path, line, live.id, live.sessionId)
    }
}

// What the header shows beyond the chat itself.
internal class HeaderFacts(
    val running: Boolean,
    val replyAt: Long?,
    // The menu item that opens the Running sheet: "Agents · 3" or "Run".
    val work: String?,
    val pr: PullRequest?,
    val onReview: (() -> Unit)?,
    val onPr: (Int) -> Unit,
    // A swipe on the title: true for the next open chat, false for the previous one.
    val onStep: (Boolean) -> Boolean,
    // The chat this build or side chat stands over, and what it is.
    val over: Over? = null,
    val what: String = "",
    val onParent: () -> Unit = {},
    val onSibling: (String) -> Unit = {},
    val onTasks: (() -> Unit)? = null,
    // The design of the build, while it has one to show.
    val onDesign: (() -> Unit)? = null
)

fun fileChat(f: FilePath, live: List<LiveChat>, fallback: String): String =
    f.session?.let { s -> live.firstOrNull { it.sessionId == s }?.id } ?: f.chat ?: fallback

@Composable
fun ChatScreen(hub: Hub, onOpenAgent: (String) -> Unit, onChats: (() -> Unit)? = null) {
    val store = hub.store.state
    val shownId by store.select { it.shownId }
    val session by store.select { it.session }
    val pending by store.select { it.pending }
    val run by store.select { st -> activeRun(st.runs, st.shownId) }
    val earlier by store.select { it.earlier }
    val settled by store.select { it.settled }
    val hasEvents by store.select { it.events.isNotEmpty() }
    val feed by hub.transcript.view.collectAsStateWithLifecycle()
    val view = if (feed.chat == shownId) feed else ChatView.EMPTY
    val connected by hub.connected.collectAsStateWithLifecycle()
    val live = rememberShownChat(hub, hasEvents)
    if (live == null) {
        Column(Modifier.fillMaxSize()) {
            PageHeader("Chat")
            EmptyState("No chat open", "Open a chat from Sessions")
        }
        return
    }
    val panels = rememberSaveable(saver = ChatPanels.Saver) { ChatPanels() }
    val ws by hub.workspace.collectAsStateWithLifecycle()
    val root = remember(ws.saved, live.sessionId) { rowsById(ws.saved).rowId(live.sessionId) }
    val request = hub.findRequest.collectAsStateWithLifecycle().value?.takeIf {
        settled && view.events.isNotEmpty() && (it.sessionId == live.sessionId || it.sessionId == root)
    }
    val subFind = request?.takeIf { it.sub != null && it.sub != live.sessionId }
    val findRequest = request?.takeIf { subFind == null }
    LaunchedEffect(findRequest) { if (findRequest != null) panels.find = true }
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

    val work = rememberRunningWork(hub, live, session, view)
    val parent = rememberParent(hub, live, onChats)
    val build by hub.store.state.select(live.id) { buildRun(it.runs, live.id) }
    val tasksOf by hub.buildTasks.collectAsStateWithLifecycle()
    val tasks = build?.takeIf { tasksOf == live.id && it.phase != "spec" }
    val showTasks = build?.takeIf { tasks == null && it.phase != "spec" }?.let { { hub.buildTasks.value = live.id } }
    MessagesOnDemand(hub, live.id, panels)
    Column(Modifier.fillMaxSize()) {
        ChatHeader(
            hub,
            live,
            session,
            panels,
            cwd,
            HeaderFacts(
                running,
                remember(view.events) { lastReplyAt(view.events) },
                if (view.agents.isEmpty()) run?.let { "Run" } else "Agents \u00b7 ${view.agents.size}",
                prLoad.data,
                onReview = if (left.isEmpty()) null else ({ review = 0 }),
                onPr = { prOpen = it },
                onStep = rememberChatStep(hub, live.id, work.others),
                over = parent?.over,
                what = if (build == null) "side chat" else "build",
                onParent = { parent?.back?.invoke() },
                onSibling = { openWork(hub, it) },
                onTasks = showTasks.takeIf { parent != null },
                onDesign = rememberDesign(hub, live.id)
            ),
            onChats
        )
        HeaderExtra(
            hub,
            live,
            // Over its chat a build has its line and its tasks, so its own row shows only when it waits for you.
            run?.takeIf { tasks == null && (parent == null || it.state == "paused") },
            showTasks,
            offline = !connected && hasEvents
        )
        Hairline()
        if (panels.find) {
            BackHandler { panels.find = false }
            FindBar(hub, view.events, earlier, findRequest) { panels.find = false }
        }
        val runShell = if (hub.readOnly) {
            null
        } else {
            remember(hub) { {
                    cmd: String ->
                hub.runInTerminal(cmd)
                Unit
            }
            }
        }
        SelectionContainer(Modifier.weight(1f).fillMaxWidth()) {
            val openFile = remember(panels, live.id, live.sessionId) { pathOpener(hub, panels, live) }
            CompositionLocalProvider(
                LocalOpenFile provides openFile,
                LocalRunShell provides runShell,
                LocalDensity provides transcriptDensity()
            ) {
                if (tasks != null) {
                    BuildTasks(
                        hub,
                        BuildFacts(
                            live,
                            tasks,
                            work.agents,
                            pending.ifEmpty { listOfNotNull(live.asked) },
                            session?.permissionMode ?: "default",
                            onOpenAgent
                        ),
                        Modifier.fillMaxSize()
                    )
                    return@CompositionLocalProvider
                }
                val failed = if (live.failed && !running && !hub.readOnly) {
                    failedLine(
                        view.events,
                        providerLabel(live.provider)
                    )
                } else {
                    null
                }
                Transcript(
                    hub,
                    view,
                    earlier,
                    settled,
                    live.id,
                    cwd,
                    running,
                    panels.find,
                    onOpenAgent,
                    { panels.steps = it },
                    { panels.prompt = it },
                    Modifier.fillMaxSize(),
                    failed,
                    live.sessionId,
                    subFind
                )
            }
        }
        CompositionLocalProvider(
            LocalRunShell provides runShell
        ) {
            if (tasks == null) PendingList(pending, session?.permissionMode ?: "default", hub, live.provider)
        }
        if (live.stalled) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
                horizontalArrangement = Arrangement.End
            ) {
                Button(
                    "Resume",
                    { hub.submit("continue", true) {} },
                    variant = ButtonVariant.Tinted,
                    icon = "debug-continue"
                )
            }
        }
        run?.let { if (it.kind == "job" && it.review == "pending") RunReview(hub, it) }
        // A card and the keyboard leave no room for these rows and the box.
        if (pending.isEmpty() || !keyboardOpen()) {
            Running(hub, work, panels, withChats = onChats != null)
            WaitingStrip(hub, live.id, session)
        }
        if (session?.readOnly == true) {
            EmptyState("Folder missing: this chat is read-only")
        } else {
            Composer(hub, live.id, live.sessionId, session, running, pending.isNotEmpty(), panels)
        }
    }
    panels.steps?.let { id ->
        CompositionLocalProvider(LocalOpenFile provides pathOpener(hub, panels, live)) {
            StepsSheet(hub, id, cwd, { agent ->
                panels.steps = null
                onOpenAgent(agent)
            }) { panels.steps = null }
        }
    }
    if (panels.outline) {
        OutlineSheet(hub, live, running, view.events, earlier) { panels.outline = false }
    }
    if (panels.running) RunningSheet(hub, live, session, view.agents, work, panels, onOpenAgent)
    if (panels.askSide) AskSideSheet(hub, live.id) { panels.askSide = false }
    if (panels.chats) ChatsSheet(hub, work.others, cwd) { panels.chats = false }
    ChatSheets(hub, live, session, panels, cwd)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun keyboardOpen() = WindowInsets.isImeVisible

// The one row the header may add: offline, else the build's task line.
@Composable
private fun HeaderExtra(
    hub: Hub,
    live: LiveChat,
    run: ChatRun?,
    onTasks: (() -> Unit)?,
    offline: Boolean
) {
    val head = run?.let { buildHead(it) }
    when {
        offline -> Text(
            "Offline. Showing the saved transcript.",
            Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
            style = Type.footnote,
            color = av.fgMuted
        )
        run != null && head != null -> BuildHead(
            head,
            onTasks,
            run.spec?.let { spec -> { hub.shell.spec.value = SpecLink(spec, live.id) } },
            if (run.phase.orEmpty() in DESIGN_PHASES && !asksDesign(run)) ({ hub.showDesign(live.id) }) else null,
            goesOn(hub, live.id, run)
        )
    }
}

private val DESIGN_PHASES = setOf("design", "compare")

// The one button of a paused build: only the design's page answers what it asks about the design.
private fun goesOn(hub: Hub, chat: String, run: ChatRun): Pair<String, () -> Unit>? = when {
    asksDesign(run) -> SHOW_DESIGN to { hub.showDesign(chat) }
    run.state != "paused" -> null
    else -> (if (run.why == BUILD_APPROVE) "Build all" else "Resume") to { hub.runControl(run, "resume") }
}

@Composable
private fun rememberDesign(hub: Hub, chat: String): (() -> Unit)? {
    val shows by hub.store.state.select(chat) { st -> designRun(st.runs, chat)?.let(::hasDesign) == true }
    return if (shows) ({ hub.showDesign(chat) }) else null
}

@Composable
private fun rememberShownChat(hub: Hub, hasEvents: Boolean): LiveChat? {
    val shown by hub.store.state.select { st -> st.live.firstOrNull { it.id == st.shownId } }
    val shownId by hub.store.state.select { it.shownId }
    val connected by hub.connected.collectAsStateWithLifecycle()
    val cached = shownId.isNotEmpty() && hasEvents
    return shown ?: if (cached && !connected) LiveChat(shownId, remember(shownId) { hub.savedTitle(shownId) }) else null
}
