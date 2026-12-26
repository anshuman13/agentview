package no.pradhan.agentview.nativeapp.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.runInTerminal
import no.pradhan.agentview.nativeapp.app.hub.submit
import no.pradhan.agentview.nativeapp.chat.build.UndoneLine
import no.pradhan.agentview.nativeapp.chat.composer.Composer
import no.pradhan.agentview.nativeapp.chat.composer.FullLine
import no.pradhan.agentview.nativeapp.chat.composer.PendingList
import no.pradhan.agentview.nativeapp.chat.find.FindBar
import no.pradhan.agentview.nativeapp.chat.later.LaterLine
import no.pradhan.agentview.nativeapp.chat.old.Found
import no.pradhan.agentview.nativeapp.chat.old.RestoreFoot
import no.pradhan.agentview.nativeapp.chat.running.Running
import no.pradhan.agentview.nativeapp.chat.running.RunningWork
import no.pradhan.agentview.nativeapp.chat.transcript.ChatView
import no.pradhan.agentview.nativeapp.chat.transcript.Transcript
import no.pradhan.agentview.nativeapp.chat.transcript.reply.WentBackLine
import no.pradhan.agentview.nativeapp.chat.waiting.NextLine
import no.pradhan.agentview.nativeapp.chat.waiting.WaitingStrip
import no.pradhan.agentview.nativeapp.chat.work.BuildFacts
import no.pradhan.agentview.nativeapp.chat.work.BuildHead
import no.pradhan.agentview.nativeapp.chat.work.BuildTasks
import no.pradhan.agentview.nativeapp.chat.work.BuildView
import no.pradhan.agentview.nativeapp.chat.work.PausedLine
import no.pradhan.agentview.nativeapp.codex.autopilot.RunReview
import no.pradhan.agentview.nativeapp.codex.autopilot.activeRun
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.asked
import no.pradhan.agentview.nativeapp.net.providerLabel
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.LocalOpenFile
import no.pradhan.agentview.nativeapp.ui.LocalRunShell
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.ui.transcriptDensity

// A find that waits for the messages, and what it found.
class ChatFinds(val here: FindRequest?, val found: MutableState<Found?>, val onMissed: () -> Unit = {})

// The chat whose conversation shows.
internal class ChatTalk(
    val live: LiveChat,
    val session: SessionInfo?,
    val panels: ChatPanels,
    val view: ChatView,
    val work: RunningWork,
    val finds: ChatFinds,
    val onOpenAgent: (String) -> Unit,
    val build: BuildHead? = null
) {
    val running get() = session?.running ?: live.running
    val cwd get() = session?.cwd ?: live.cwd
    val mode get() = session?.permissionMode ?: "default"
}

// Everything under the chat's header: the transcript, or the tasks of a build of the old loop, then what waits and the
// box. The page of a build has it in a sheet.
@Composable
internal fun ColumnScope.Conversation(hub: Hub, talk: ChatTalk, withChats: Boolean) {
    val (live, session, panels) = Triple(talk.live, talk.session, talk.panels)
    val pending by hub.store.state.select { it.pending }
    // One you just answered shows a line with Undo, and the box is there again.
    val asks = pending.any { hub.answers.of(it.id) == null }
    // It keeps its place while the transcript shows.
    val tasksList = rememberLazyListState()
    val tasks = talk.build?.run?.takeIf { talk.build.view == BuildView.Tasks }
    if (!panels.find) FindBar(hub, panels.look, { panels.find = true }, panels::leaveFind)
    val runShell = rememberRunShell(hub)
    SelectionContainer(Modifier.weight(1f).fillMaxWidth()) {
        val openFile = remember(panels, live.id, live.sessionId) { pathOpener(hub, panels, live) }
        CompositionLocalProvider(
            LocalOpenFile provides openFile,
            LocalRunShell provides runShell,
            LocalDensity provides transcriptDensity()
        ) { if (tasks == null) Messages(hub, talk) else OldTasks(hub, talk, tasks, tasksList) }
    }
    if (tasks == null) ChatAsks(hub, talk, stops = talk.running)
    OverBox(hub, talk, asks, withChats)
    val archivedId = session?.takeIf { it.archived != null }?.let { live.sessionId ?: it.sessionId }
    if (archivedId != null) {
        RestoreFoot(hub, live.id, archivedId)
    } else if (session?.readOnly == true) {
        EmptyState("Folder missing: this chat is read-only")
    } else {
        // In the tasks the request is answered in their list, and the box stays.
        val over = tasks == null && asks
        Box(if (rememberLoads(hub, talk.view)) Modifier.unseen() else Modifier) {
            Composer(hub, live.id, live.sessionId, session, talk.running, over, panels)
        }
    }
}

// The chat has nothing to show yet. Without the Mac that can last, so the box stays and takes your words.
@Composable
private fun rememberLoads(hub: Hub, view: ChatView): Boolean {
    val settled by hub.store.state.select { it.settled }
    val connected by hub.connected.collectAsStateWithLifecycle()
    return connected && !settled && view.rows.isEmpty()
}

// Takes no room and is not drawn, but keeps an upload or a dictation that goes on in it.
private fun Modifier.unseen() = layout { box, limits ->
    box.measure(limits)
    layout(0, 0) {}
}

// Between the messages and the box: what stands still, what runs and what waits to be sent.
@Composable
private fun ColumnScope.OverBox(hub: Hub, talk: ChatTalk, asks: Boolean, withChats: Boolean) {
    if (talk.live.stalled) Stalled(hub)
    val run by hub.store.state.select { st -> activeRun(st.runs, st.shownId) }
    run?.let { if (it.kind == "job" && it.review == "pending") RunReview(hub, it) }
    // A card and the keyboard leave no room for these rows and the box.
    if (asks && keyboardOpen()) return
    val paused = talk.build?.run?.takeIf { talk.build.view == null && !it.engine && !asks }
    if (paused != null) PausedLine(hub, paused)
    if (!asks && talk.build?.view != BuildView.Tasks) Running(hub, talk, withChats)
    WaitingStrip(hub, talk.live.id, talk.session)
    if (!asks) RestLines(hub, talk)
    WentBackLine(hub, talk.live.id, talk.session)
}

// The next chat that waits, how full this one is, and the changes you undid.
@Composable
private fun RestLines(hub: Hub, talk: ChatTalk) {
    QuietLine(hub, talk.live.id)
    FullLine(hub, talk.session)
    if (!talk.view.part) UndoneLine(hub, talk.live.id, talk.session)
}

// With no card in the chat: when it asks again, else the next chat that waits.
@Composable
private fun QuietLine(hub: Hub, chat: String) {
    val later by hub.store.state.select { it.later }
    later?.let { LaterLine(hub, chat, it) } ?: NextLine(hub, chat)
}

// The questions and permission requests that wait in the chat. onPage: the ids of those the build's page shows itself.
@Composable
internal fun ChatAsks(hub: Hub, talk: ChatTalk, onPage: Set<String> = emptySet(), stops: Boolean = false) {
    val all by hub.store.state.select { it.pending }
    val pending = remember(all, onPage) { all.filter { it.id !in onPage } }
    CompositionLocalProvider(LocalRunShell provides rememberRunShell(hub)) {
        PendingList(pending, talk.mode, hub, talk.live.provider, stops)
    }
}

@Composable
private fun rememberRunShell(hub: Hub): ((String) -> Unit)? {
    val run: (String) -> Unit = remember(hub) { { cmd -> hub.runInTerminal(cmd) } }
    return run.takeIf { !hub.readOnly }
}

@Composable
private fun Messages(hub: Hub, talk: ChatTalk) {
    val live = talk.live
    val panels = talk.panels
    val earlier by hub.store.state.select { it.before }
    val settled by hub.store.state.select { it.settled }
    val failed = live.failed && !talk.running && !hub.readOnly && !talk.view.part
    Transcript(
        hub,
        talk.view,
        earlier,
        settled,
        live.id,
        talk.cwd,
        talk.running,
        panels.find,
        talk.onOpenAgent,
        { panels.steps = it },
        { panels.prompt = it },
        talk.finds,
        Modifier.fillMaxSize(),
        if (failed) failedLine(talk.view.events, providerLabel(live.provider)) else null,
        live.sessionId
    )
}

@Composable
private fun OldTasks(hub: Hub, talk: ChatTalk, run: ChatRun, list: LazyListState) {
    val pending by hub.store.state.select { it.pending }
    val waits = pending.ifEmpty { listOfNotNull(talk.live.asked) }
    val facts = BuildFacts(talk.live, run, talk.work.agents, waits, talk.mode, talk.onOpenAgent)
    BuildTasks(hub, facts, list, Modifier.fillMaxSize())
}

@Composable
private fun Stalled(hub: Hub) = Row(
    Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
    horizontalArrangement = Arrangement.End
) { Button("Resume", { hub.submit("continue", true) {} }, icon = "debug-continue") }

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun keyboardOpen() = WindowInsets.isImeVisible
