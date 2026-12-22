package no.pradhan.agentview.nativeapp.chat

import androidx.activity.compose.BackHandler
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.tween
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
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
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.closeChat
import no.pradhan.agentview.nativeapp.app.hub.jumpTo
import no.pradhan.agentview.nativeapp.chat.chats.titleSwipe
import no.pradhan.agentview.nativeapp.chat.composer.Picker
import no.pradhan.agentview.nativeapp.chat.composer.contextPercent
import no.pradhan.agentview.nativeapp.chat.composer.reviewLabel
import no.pradhan.agentview.nativeapp.chat.composer.usageHigh
import no.pradhan.agentview.nativeapp.chat.composer.usageText
import no.pradhan.agentview.nativeapp.chat.outline.promptText
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.ops.prStripMeta
import no.pradhan.agentview.nativeapp.sessions.StartedFrom
import no.pradhan.agentview.nativeapp.sessions.chatPlace
import no.pradhan.agentview.nativeapp.sessions.groupByRepo
import no.pradhan.agentview.nativeapp.sessions.newChatChoices
import no.pradhan.agentview.nativeapp.sessions.startedFrom
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.OneLine
import no.pradhan.agentview.nativeapp.ui.PercentRing
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberNow
import no.pradhan.agentview.nativeapp.ui.select

// True while the reader scrolls down or types: the bars around the conversation then make room for it.
@Composable
internal fun rememberReading(hub: Hub): Boolean {
    val scrolled by hub.shell.navHidden.collectAsStateWithLifecycle()
    val ime = WindowInsets.ime
    val density = LocalDensity.current
    val typing by remember(ime, density) { derivedStateOf { ime.getBottom(density) > 0 } }
    return scrolled || typing
}

// While the reader scrolls down or types, one low line with the prompt being read; else the full header.
@Composable
internal fun ChatHeader(
    hub: Hub,
    live: LiveChat,
    session: SessionInfo?,
    panels: ChatPanels,
    cwd: String,
    facts: HeaderFacts,
    onChats: (() -> Unit)?
) {
    val reading = rememberReading(hub)
    Box(Modifier.fillMaxWidth().animateContentSize(tween(Tokens.dur * 2))) {
        if (reading) {
            ReadingLine(hub, live, panels, facts.onStep)
        } else {
            FullHeader(hub, live, session, panels, cwd, facts, onChats)
        }
    }
}

@Composable
private fun ReadingLine(hub: Hub, live: LiveChat, panels: ChatPanels, onStep: (Boolean) -> Boolean) {
    val prompt = panels.prompt
    OneLine(
        prompt?.let { promptText(it.text) } ?: live.title.ifBlank { UNTITLED },
        Modifier.fillMaxWidth().titleSwipe(onStep)
            .clickable(onClickLabel = if (prompt == null) "Outline" else TO_PROMPT) {
                if (prompt == null) panels.outline = true else hub.toPrompt(live, prompt)
            }
            .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        style = Type.footnote,
        inRow = true,
        popup = false
    )
}

private const val TO_PROMPT = "Go to this prompt"

private fun Hub.toPrompt(live: LiveChat, prompt: Item.User) {
    shell.navHidden.value = false
    jumpTo(live.id, prompt.id)
}

// One line: Chats, the title over its folder and state, the context ring and the menu.
// Takes the fields it shows, not the ChatView, so a streamed token batch does not redraw the header.
@Composable
private fun FullHeader(
    hub: Hub,
    live: LiveChat,
    session: SessionInfo?,
    panels: ChatPanels,
    cwd: String,
    facts: HeaderFacts,
    onChats: (() -> Unit)?
) {
    val ws by hub.workspace.collectAsStateWithLifecycle()
    var newChat by remember { mutableStateOf(false) }
    val from = rememberStartedFrom(hub, live, session, onChats)
    val scope = rememberCoroutineScope()
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.sp2, vertical = Tokens.gapXs),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (onChats != null) IconBtn("menu", "Chats", onChats, tint = av.fg) else Spacer(Modifier.width(Tokens.sp6))
        HeaderTitle(hub, live, session, panels, chatPlace(ws, cwd), facts, Modifier.weight(1f))
        contextPercent(session?.context, session?.contextWindow)?.takeIf { session?.readOnly != true }?.let { pct ->
            ContextRing(pct) { panels.composerSheet = Picker.Ring }
        }
        MoreButton { close ->
            MenuItem("New chat", "edit", {
                close()
                newChat = true
            })
            if (onChats != null) {
                MenuItem("Other chats", "comment-discussion", {
                    close()
                    panels.chats = true
                })
            }
            from?.let {
                MenuItem(it.text, "arrow-left", {
                    close()
                    scope.launch { hub.openSaved(it.sessionId) }
                })
            }
            facts.pr?.let { pr ->
                MenuItem("Pull request ${prStripMeta(pr)}", "git-pull-request", {
                    close()
                    facts.onPr(pr.number)
                })
            }
            facts.work?.let { label ->
                MenuItem(label, "sparkle", {
                    close()
                    panels.running = true
                })
            }
            ChatMenuItems(hub, live, session, panels, facts.running, facts.onReview, close)
        }
    }
    if (newChat) NewChatFromHeader(hub, cwd) { newChat = false }
}

// The prompt being read takes the place of the folder and state.
@Composable
private fun HeaderTitle(
    hub: Hub,
    live: LiveChat,
    session: SessionInfo?,
    panels: ChatPanels,
    place: String,
    facts: HeaderFacts,
    modifier: Modifier = Modifier
) {
    // The outline has the full title.
    Column(
        modifier.heightIn(min = Tokens.touch).titleSwipe(facts.onStep)
            .clickable(onClickLabel = "Outline") { panels.outline = true }.padding(horizontal = Tokens.sp2),
        verticalArrangement = Arrangement.Center
    ) {
        OneLine(
            live.title.ifBlank { UNTITLED },
            style = Type.headline.copy(fontWeight = FontWeight.Medium),
            inRow = true,
            popup = false
        )
        val prompt = panels.prompt
        if (prompt == null) {
            ChatSubtitle(place, live, session, facts.replyAt)
        } else {
            OneLine(
                promptText(prompt.text),
                Modifier.fillMaxWidth().clickable(onClickLabel = TO_PROMPT) { hub.toPrompt(live, prompt) },
                style = Type.footnote,
                color = av.fgMuted,
                inRow = true,
                popup = false
            )
        }
    }
}

// The chat that started this one: a build chat's own link once its session is saved, before that the live link. Back in
// a build chat returns to it, only on the one-chat route (onChats set), so the Sessions pane keeps its own Back on wide
// windows; if the switch fails, Back goes to the list.
@Composable
private fun rememberStartedFrom(
    hub: Hub,
    live: LiveChat,
    session: SessionInfo?,
    onChats: (() -> Unit)?
): StartedFrom? {
    val ws by hub.workspace.collectAsStateWithLifecycle()
    val from = remember(ws.saved, live.sessionId, session?.sessionId, live.spawnedBy) {
        startedFrom(ws.saved, live.sessionId ?: session?.sessionId)
            ?: live.spawnedBy?.let { StartedFrom("Started from another chat", it) }
    }
    val scope = rememberCoroutineScope()
    var switching by remember { mutableStateOf(false) }
    BackHandler(enabled = from != null && onChats != null && !switching) {
        scope.launch {
            switching = true
            val ok = from != null && hub.openSaved(from.sessionId)
            switching = false
            if (!ok) onChats?.invoke()
        }
    }
    return from
}

// How full the context is; amber from 80%. A tap opens the Context sheet.
@Composable
private fun ContextRing(pct: Int, onClick: () -> Unit) {
    Box(
        Modifier.size(Tokens.touch).clip(CircleShape).clickable(onClickLabel = "Context", onClick = onClick)
            .semantics(mergeDescendants = true) { contentDescription = "$pct% context" },
        contentAlignment = Alignment.Center
    ) { PercentRing(pct, if (pct >= CONTEXT_HIGH) av.warn else av.accentFill) }
}

private const val CONTEXT_HIGH = 80

@Composable
internal fun NewChatFromHeader(hub: Hub, cwd: String, onDismiss: () -> Unit) {
    val chats by hub.store.state.select { it.live }
    val ws by hub.workspace.collectAsStateWithLifecycle()
    val (here, choices) = newChatChoices(groupByRepo(chats, ws), ws, cwd)
    NewChatSheet(hub, null, choices, onDismiss = onDismiss, initial = here)
}

// The build chat's task line under the status, one line until a tap opens it, with Spec to read the spec and Build
// all or Resume while the run is paused.
@Composable
internal fun BuildHead(text: String, onSpec: (() -> Unit)?, resume: Pair<String, () -> Unit>?) {
    Row(
        Modifier.fillMaxWidth().padding(start = Tokens.listPad, end = Tokens.sp2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        OneLine(text, Modifier.weight(1f), style = Type.footnote, color = av.fgMuted)
        if (onSpec != null) Button("Spec", onSpec, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
        resume?.let { (label, go) -> Button(label, go, size = ButtonSize.Sm) }
    }
}

// Folder, state and its time on one line: "demo · Working 3m", and the plan's usage only when it runs high.
@Composable
private fun ChatSubtitle(place: String, live: LiveChat, session: SessionInfo?, replyAt: Long?) {
    val status = statusLine(live, session)
    val since = when (status.text) {
        "Idle" -> replyAt
        "Working" -> session?.turn?.startedAt
        else -> null
    }
    val now = rememberNow(since != null)
    val time by remember(since, status.text) {
        derivedStateOf {
            when {
                since == null -> ""
                status.text == "Idle" -> " \u00b7 ${replyTime(since, now.value)}"
                else -> workedMinutes(now.value - since)
            }
        }
    }
    val toneColor = when (status.tone) { ChatTone.Running -> av.agent
        ChatTone.Needs -> av.warn
        ChatTone.Failed -> av.err
        ChatTone.Warn -> av.warn
        ChatTone.Idle -> av.fgMuted }
    val warn = av.warn
    val usage = session?.usage?.takeIf(::usageHigh)
    OneLine(
        buildAnnotatedString {
            append("$place \u00b7 ")
            withStyle(SpanStyle(color = toneColor)) { append(status.text) }
            append(time)
            if (usage != null) withStyle(SpanStyle(color = warn)) { append(" \u00b7 ${usageText(usage)}") }
        },
        style = Type.footnote,
        color = av.fgMuted,
        inRow = true,
        popup = false
    )
}

@Composable
private fun ChatMenuItems(
    hub: Hub,
    live: LiveChat,
    session: SessionInfo?,
    panels: ChatPanels,
    running: Boolean,
    onReview: (() -> Unit)?,
    close: () -> Unit
) {
    val sessionId = live.sessionId ?: session?.sessionId
    MenuItem(reviewLabel(false, onReview != null), "source-control", {
        close()
        onReview?.invoke()
    }, enabled = onReview != null)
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
