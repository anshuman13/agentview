package no.pradhan.agentview.nativeapp.chat

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.chatView
import no.pradhan.agentview.nativeapp.app.hub.closeChat
import no.pradhan.agentview.nativeapp.app.hub.setChatTranscriptView
import no.pradhan.agentview.nativeapp.app.hub.setOutputStyle
import no.pradhan.agentview.nativeapp.chat.composer.OUTPUT_STYLES
import no.pradhan.agentview.nativeapp.chat.composer.outputStyleLabel
import no.pradhan.agentview.nativeapp.chat.composer.outputStyleValue
import no.pradhan.agentview.nativeapp.chat.composer.reviewLabel
import no.pradhan.agentview.nativeapp.chat.composer.usageHigh
import no.pradhan.agentview.nativeapp.chat.composer.usageText
import no.pradhan.agentview.nativeapp.chat.transcript.TRANSCRIPT_VIEWS
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.sessions.StartedFrom
import no.pradhan.agentview.nativeapp.sessions.chatPlace
import no.pradhan.agentview.nativeapp.sessions.groupByRepo
import no.pradhan.agentview.nativeapp.sessions.newChatChoices
import no.pradhan.agentview.nativeapp.sessions.startedFrom
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.WordClamp
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberNow
import no.pradhan.agentview.nativeapp.ui.select

// Takes the fields it shows, not the ChatView, so a streamed token batch does not redraw the header.
@Composable
internal fun ChatHeader(
    hub: Hub,
    live: LiveChat,
    session: SessionInfo?,
    panels: ChatPanels,
    canReview: Boolean,
    running: Boolean,
    cwd: String,
    onChats: (() -> Unit)?,
    onReview: () -> Unit
) {
    val ws by hub.workspace.collectAsStateWithLifecycle()
    var newChat by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().height(Tokens.tabbarH).padding(horizontal = Tokens.sp2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)
    ) {
        if (onChats != null) IconBtn("menu", "Chats", onChats, tint = av.fg) else Spacer(Modifier.width(Tokens.sp6))
        Column(
            Modifier.weight(1f),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            Text(
                live.title.ifBlank {
                    UNTITLED
                },
                style = Type.headline.copy(
                    fontWeight = FontWeight.Medium
                ),
                color = av.fg,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Text(
                chatPlace(ws, cwd),
                style = Type.footnote,
                color = av.fgMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
        IconBtn("edit", "New chat", { newChat = true }, tint = av.fg)
        ChatMenu(hub, live, session, panels, canReview, running, onReview)
    }
    // A build chat links back to the chat that started it; before its own session is saved, by the live link.
    val from =
        remember(
            ws.saved,
            live.sessionId,
            session?.sessionId,
            live.spawnedBy
        ) {
            startedFrom(ws.saved, live.sessionId ?: session?.sessionId)
                ?: live.spawnedBy?.let { StartedFrom("Started from another chat", it) }
        }
    if (from != null) {
        val scope = rememberCoroutineScope()
        // Back in a build chat returns to the chat that started it, like the link. Only on the one-chat route (onChats
        // set), so the Sessions pane keeps its own Back on wide windows; if the switch fails, Back goes to the list.
        var switching by remember { mutableStateOf(false) }
        BackHandler(enabled = onChats != null && !switching) {
            scope.launch {
                switching = true
                val ok = hub.openSaved(from.sessionId)
                switching = false
                if (!ok) onChats?.invoke()
            }
        }
        Row(
            Modifier.fillMaxWidth().heightIn(min = Tokens.touchSm).clickable {
                scope.launch { hub.openSaved(from.sessionId) }
            }.padding(horizontal = Tokens.listPad),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp2, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically
        ) {
            AvIcon("arrow-left", null, Tokens.iconSm, tint = av.fgMuted)
            Text(
                from.text,
                style = Type.footnote,
                color = av.fgMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
    if (newChat) NewChatFromHeader(hub, cwd) { newChat = false }
}

// The New chat sheet the Sessions button opens, with this chat's repo first.
@Composable
private fun NewChatFromHeader(hub: Hub, cwd: String, onDismiss: () -> Unit) {
    val chats by hub.store.state.select { it.live }
    val ws by hub.workspace.collectAsStateWithLifecycle()
    val (here, choices) = newChatChoices(groupByRepo(chats, ws), ws, cwd)
    NewChatSheet(hub, null, choices, onDismiss = onDismiss, initial = here)
}

// One line under the title: what the chat is doing, and on the right the agents and run controls it opens.
@Composable
internal fun ChatStatus(
    live: LiveChat,
    session: SessionInfo?,
    replyAt: Long?,
    agents: Int?,
    onAgents: () -> Unit
) {
    Row(
        Modifier.fillMaxWidth().padding(start = Tokens.listPad, end = Tokens.sp2, bottom = Tokens.sp2),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(Modifier.weight(1f, fill = false)) { ChatSubtitle(live, session, replyAt) }
        if (agents != null) {
            Row(
                Modifier.heightIn(
                    min = Tokens.touchSm
                ).clip(
                    RoundedCornerShape(Tokens.radius)
                ).clickable(onClick = onAgents).padding(start = Tokens.sp4, end = Tokens.sp4),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    agentChipLabel(agents, statusLine(live, session).text),
                    style = Type.footnote,
                    color = av.fgMuted,
                    maxLines = 1
                )
                AvIcon("chevron-right", null, Tokens.iconSm, tint = av.fgMuted)
            }
        }
    }
}

// The build chat's task line under the status (web Brief.tsx tl-build), in full, with Spec to read the spec and Build
// all or Resume while the run is paused.
@Composable
internal fun BuildHead(text: String, onSpec: (() -> Unit)?, resume: Pair<String, () -> Unit>?) {
    Row(
        Modifier.fillMaxWidth().padding(start = Tokens.listPad, end = Tokens.sp2, bottom = Tokens.sp2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        Text(text, Modifier.weight(1f), style = Type.footnote, color = av.fgMuted)
        if (onSpec != null) Button("Spec", onSpec, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
        resume?.let { (label, go) -> Button(label, go, size = ButtonSize.Sm) }
    }
}

@Composable
private fun ChatSubtitle(live: LiveChat, session: SessionInfo?, replyAt: Long?) {
    val status = statusLine(live, session)
    val idleAt = replyAt.takeIf { status.text == "Idle" }
    val now = rememberNow(idleAt != null)
    val replied by remember(idleAt) { derivedStateOf { idleAt?.let { replyTime(it, now.value) } } }
    val toneColor = when (status.tone) { ChatTone.Running -> av.agent
        ChatTone.Needs -> av.warn
        ChatTone.Failed -> av.err
        ChatTone.Warn -> av.warn
        ChatTone.Idle -> av.fgMuted }
    val muted = av.fgMuted
    val usage = session?.usage
    val warn = av.warn
    val line = remember(status, replied, toneColor, muted, usage) {
        buildAnnotatedString {
            withStyle(SpanStyle(color = toneColor)) { append(status.text) }
            replied?.let { withStyle(SpanStyle(color = muted)) { append(" · $it") } }
            usageText(usage).takeIf {
                it.isNotEmpty()
            }?.let { withStyle(SpanStyle(color = if (usageHigh(usage)) warn else muted)) { append(" · $it") } }
        }
    }
    WordClamp(line, Type.subheadline, muted, Int.MAX_VALUE)
}

@Composable
private fun ChatMenu(
    hub: Hub,
    live: LiveChat,
    session: SessionInfo?,
    panels: ChatPanels,
    canReview: Boolean,
    running: Boolean,
    onReview: () -> Unit
) {
    val sessionId = live.sessionId ?: session?.sessionId
    MoreButton { close ->
        MenuItem(reviewLabel(false, canReview), "source-control", {
            close()
            onReview()
        }, enabled = canReview)
        if (live.provider != "codex") {
            val style = outputStyleLabel(session?.outputStyle)
            var styles by remember { mutableStateOf(false) }
            MenuItem("Output style \u00b7 $style", "comment", { styles = !styles })
            if (styles) {
                OUTPUT_STYLES.forEach { l ->
                    MenuItem(l, "", {
                        close()
                        hub.setOutputStyle(outputStyleValue(l))
                    }, checked = l == style)
                }
            }
        }
        val view =
            run {
                hub.transcriptView.collectAsStateWithLifecycle().value
                hub.chatViews.collectAsStateWithLifecycle().value
                hub.chatView(live.id)
            }
        var views by remember { mutableStateOf(false) }
        MenuItem(
            "Transcript view \u00b7 ${TRANSCRIPT_VIEWS.first { it.first == view }.second}",
            "eye",
            { views = !views }
        )
        if (views) {
            TRANSCRIPT_VIEWS.forEach { (v, label) ->
                MenuItem(label, "", {
                    close()
                    hub.setChatTranscriptView(live.id, v)
                }, checked = v == view)
            }
        }
        MenuItem("Find in chat", "search", {
            close()
            panels.find = true
        })
        MenuItem("Rename", "edit", {
            close()
            panels.dialog = "rename"
        }, enabled = sessionId != null)
        MenuItem("Tools\u2026", "tools", {
            close()
            panels.tools = true
        })
        MenuItem("Close chat", "close", {
            close()
            if (running || live.pending > 0) panels.dialog = "close" else hub.closeChat(live.id)
        })
        MenuSeparator()
        MenuItem("Archive", "archive", {
            close()
            panels.dialog = "archive"
        }, danger = true, enabled = sessionId != null)
    }
}
