package no.pradhan.agentview.nativeapp.chat.running

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.ChatPanels
import no.pradhan.agentview.nativeapp.chat.build.BUILD_TOOL
import no.pradhan.agentview.nativeapp.chat.build.openBuilds
import no.pradhan.agentview.nativeapp.chat.rememberReading
import no.pradhan.agentview.nativeapp.chat.transcript.ChatView
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.SpawnedBuild
import no.pradhan.agentview.nativeapp.net.pollBuilds
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.select

// The line above the composer for everything that runs, and the sheet its left part opens. onChats is null where the
// Sessions list is already beside the chat.
@Composable
internal fun Running(
    hub: Hub,
    live: LiveChat,
    session: SessionInfo?,
    view: ChatView,
    panels: ChatPanels,
    onOpenAgent: (String) -> Unit,
    onChats: (() -> Unit)?
) {
    val work = rememberRunningWork(hub, live, session, view)
    val reading = rememberReading(hub)
    val here = work.here.isNotEmpty()
    val elsewhere = onChats != null && work.elsewhere.isNotEmpty()
    if (here || elsewhere) {
        val needsYou = work.needsHere || (elsewhere && work.needsElsewhere)
        AnimatedVisibility(
            !reading || needsYou,
            enter = expandVertically(tween(Tokens.dur * 2)),
            exit = shrinkVertically(tween(Tokens.dur * 2))
        ) {
            RunningLine(work, { panels.running = true }, onChats.takeIf { elsewhere })
        }
    }
    if (panels.running) RunningSheet(hub, live, session, view.agents, work, panels, onOpenAgent)
}

@Composable
private fun RunningLine(work: RunningWork, onHere: () -> Unit, onElsewhere: (() -> Unit)?) = Column {
    Hairline()
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        if (work.here.isEmpty()) Spacer(Modifier.weight(1f)) else Here(work, onHere, Modifier.weight(1f))
        if (onElsewhere != null) Elsewhere(work, onElsewhere)
    }
}

@Composable
private fun Here(work: RunningWork, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val warn = av.warn
    Box(
        modifier.heightIn(min = Tokens.touch)
            .clickable(onClickLabel = "Show what runs in this chat", onClick = onClick)
            .padding(start = Tokens.listPad, end = Tokens.sp4),
        contentAlignment = Alignment.CenterStart
    ) {
        Text(
            buildAnnotatedString {
                append(work.here)
                if (work.needsHere) {
                    append(" \u00b7 ")
                    withStyle(SpanStyle(color = warn)) { append("needs you") }
                }
            },
            style = Type.footnote,
            color = av.fg
        )
    }
}

@Composable
private fun Elsewhere(work: RunningWork, onClick: () -> Unit) = Row(
    Modifier.heightIn(min = Tokens.touch).clickable(onClickLabel = "Show chats", onClick = onClick)
        .padding(start = Tokens.sp4, end = Tokens.listPad),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)
) {
    Text(work.elsewhere, style = Type.footnote, color = if (work.needsElsewhere) av.warn else av.fgMuted)
    AvIcon("chevron-right", null, Tokens.iconSm, tint = av.fgMuted)
}

@Composable
private fun rememberRunningWork(hub: Hub, live: LiveChat, session: SessionInfo?, view: ChatView): RunningWork {
    val chats by hub.store.state.select { it.live }
    val runs by hub.store.state.select { it.runs }
    val ws by hub.workspace.collectAsStateWithLifecycle()
    val sessionId = live.sessionId ?: session?.sessionId
    val builds = rememberBuilds(hub, sessionId, view, chats)
    val sides = remember(view.events) { sideSessions(view.events) }
    val shells = session?.shells.orEmpty()
    val running = session?.running ?: live.running
    return remember(live, running, view.agents, view.checklist, shells, builds, runs, sides, chats, ws.seen) {
        runningWork(
            RunningFacts(live, running, view.agents, shells, builds, runs, view.checklist, sides, chats, ws.seen)
        )
    }
}

// The builds this chat started. Asks again when the chat starts one or a build's run moves on, and every 30 s while a
// build is open.
@Composable
private fun rememberBuilds(
    hub: Hub,
    sessionId: String?,
    view: ChatView,
    chats: List<LiveChat>
): List<SpawnedBuild> {
    var builds by remember(sessionId) { mutableStateOf<List<SpawnedBuild>>(emptyList()) }
    val started = remember(view.events) { view.events.count { it.kind == "tool_use" && it.name == BUILD_TOOL } }
    val moved = remember(chats, sessionId) {
        chats.filter { sessionId != null && it.spawnedBy == sessionId }
            .map { Triple(it.id, it.run?.state, it.run?.round) }
    }
    val open = openBuilds(builds).isNotEmpty()
    LaunchedEffect(sessionId, started, moved, open) {
        if (sessionId != null) pollBuilds(hub.api, sessionId, again = open) { builds = it }
    }
    return builds
}
