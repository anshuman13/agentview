package no.pradhan.agentview.nativeapp.chat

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
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.jumpTo
import no.pradhan.agentview.nativeapp.chat.chats.titleSwipe
import no.pradhan.agentview.nativeapp.chat.composer.Picker
import no.pradhan.agentview.nativeapp.chat.composer.contextPercent
import no.pradhan.agentview.nativeapp.chat.composer.reviewLabel
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.chat.work.BuildHead
import no.pradhan.agentview.nativeapp.chat.work.BuildPageItems
import no.pradhan.agentview.nativeapp.chat.work.BuildRunItems
import no.pradhan.agentview.nativeapp.chat.work.OverLine
import no.pradhan.agentview.nativeapp.chat.work.ViewSwitch
import no.pradhan.agentview.nativeapp.chat.work.buildStand
import no.pradhan.agentview.nativeapp.chat.work.rememberMinutes
import no.pradhan.agentview.nativeapp.net.ChatTree
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.ops.prStripMeta
import no.pradhan.agentview.nativeapp.sessions.Workspace
import no.pradhan.agentview.nativeapp.sessions.chatPlace
import no.pradhan.agentview.nativeapp.sessions.folderKey
import no.pradhan.agentview.nativeapp.sessions.folderName
import no.pradhan.agentview.nativeapp.sessions.groupByRepo
import no.pradhan.agentview.nativeapp.sessions.newChatChoices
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
import no.pradhan.agentview.nativeapp.ui.select

// True while the reader scrolls down or types: the bars around the conversation then make room for it.
@Composable
internal fun rememberReading(hub: Hub): Boolean {
    val scrolled by hub.shell.reading.collectAsStateWithLifecycle()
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
    onBack: (() -> Unit)?
) {
    val reading = rememberReading(hub)
    Box(Modifier.fillMaxWidth().animateContentSize(tween(Tokens.dur * 2))) {
        if (reading) {
            ReadingLine(hub, live, panels, facts.onStep)
        } else {
            Column { FullHeader(hub, live, session, panels, cwd, facts, onBack) }
        }
    }
}

@Composable
private fun ReadingLine(hub: Hub, live: LiveChat, panels: ChatPanels, onStep: (Boolean) -> Boolean) {
    val prompt = panels.prompt
    OneLine(
        prompt?.let { promptText(it.text) } ?: live.title.ifBlank { UNTITLED },
        Modifier.fillMaxWidth().titleSwipe(onStep)
            .clickable(onClickLabel = if (prompt == null) "Show the title" else TO_PROMPT) {
                if (prompt == null) hub.shell.reading.value = false else hub.toPrompt(live, prompt)
            }
            .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        style = Type.footnote,
        inRow = true,
        popup = false
    )
}

private const val TO_PROMPT = "Go to this prompt"
private const val PROMPT_MAX = 200
private val MARK = Regex("\\[(Image|File): [^\\]]+]")
private val SPACES = Regex("\\s+")

private fun promptText(text: String): String {
    val words = text.replace(MARK, " ").replace(SPACES, " ").trim()
    return words.ifEmpty { MARK.find(text)?.groupValues?.get(1) ?: "Message" }.take(PROMPT_MAX)
}

private fun Hub.toPrompt(live: LiveChat, prompt: Item.User) {
    shell.reading.value = false
    jumpTo(live.id, prompt.id)
}

// One line: Back, the title over its state and project, and the menu. The context ring is there only when it runs full,
// and not beside the two views of a build, which need its place on a narrow phone.
// Takes the fields it shows, not the ChatView, so a streamed token batch does not redraw the header.
@Composable
private fun FullHeader(
    hub: Hub,
    live: LiveChat,
    session: SessionInfo?,
    panels: ChatPanels,
    cwd: String,
    facts: HeaderFacts,
    onBack: (() -> Unit)?
) {
    val ws by hub.workspace.collectAsStateWithLifecycle()
    var newChat by remember { mutableStateOf(false) }
    val over = facts.over
    if (over != null) OverLine(over, facts.what, facts.onParent, icon = "arrow-up", onOpen = facts.onSibling)
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.sp2, vertical = Tokens.gapXs),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (onBack == null) {
            Spacer(Modifier.width(Tokens.sp6))
        } else {
            IconBtn("arrow-left", "Back", onBack, tint = av.fg)
        }
        HeaderTitle(hub, live, session, panels, headerPlace(ws, cwd, session?.tree), facts, Modifier.weight(1f))
        val view = facts.build?.view
        if (view != null) {
            ViewSwitch(view, facts.build.onView)
        } else {
            contextPercent(session?.context, session?.contextWindow)?.takeIf { it >= CONTEXT_HIGH }?.let { pct ->
                ContextRing(pct) { panels.composerSheet = Picker.Settings }
            }
        }
        MoreButton { close ->
            facts.build?.let { BuildPageItems(hub, it.run, close) }
            MenuItem(if (view == null) "Find in chat" else "Find in transcript", "search", {
                close()
                panels.find = true
            })
            MenuItem("New chat", "edit", {
                close()
                newChat = true
            })
            ChatMenuItems(panels, facts, close)
            MenuSeparator()
            facts.build?.let { BuildRunItems(hub, it.run, close) }
            MenuItem("Archive", "archive", {
                close()
                panels.dialog = "archive"
            }, danger = true, enabled = (live.sessionId ?: session?.sessionId) != null)
        }
    }
    if (newChat) NewChatFromHeader(hub, cwd) { newChat = false }
}

// The prompt being read takes the place of the state and project, unless a request waits.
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
    Column(
        modifier.heightIn(min = Tokens.touch).titleSwipe(facts.onStep)
            .padding(horizontal = Tokens.sp2),
        verticalArrangement = Arrangement.Center
    ) {
        OneLine(
            live.title.ifBlank { UNTITLED },
            style = Type.headline.copy(fontWeight = FontWeight.Medium)
        )
        val asks by hub.store.state.select { it.pending.isNotEmpty() }
        val prompt = panels.prompt
        if (asks) {
            ChatSubtitle(place, live.copy(pending = live.pending.coerceAtLeast(1)), session, facts.build)
        } else if (prompt == null) {
            ChatSubtitle(place, live, session, facts.build)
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

// How full the context is, from 80%. A tap opens Chat settings, which has it at any time.
@Composable
private fun ContextRing(pct: Int, onClick: () -> Unit) {
    Box(
        Modifier.size(Tokens.touch).clip(CircleShape).clickable(onClickLabel = "Chat settings", onClick = onClick)
            .semantics(mergeDescendants = true) { contentDescription = "$pct% context" },
        contentAlignment = Alignment.Center
    ) { PercentRing(pct, av.warn) }
}

internal const val CONTEXT_HIGH = 80

@Composable
internal fun NewChatFromHeader(hub: Hub, cwd: String, onDismiss: () -> Unit) {
    val chats by hub.store.state.select { it.live }
    val ws by hub.workspace.collectAsStateWithLifecycle()
    val (here, choices) = newChatChoices(groupByRepo(chats, ws), ws, cwd)
    NewChatSheet(hub, null, choices, onDismiss = onDismiss, initial = here)
}

// The project and the branch the chat's edits go to.
private fun headerPlace(ws: Workspace, cwd: String, tree: ChatTree?) = if (tree == null) {
    chatPlace(ws, cwd)
} else {
    "${folderName(folderKey(cwd, ws.repos, ws.trees))} \u00b7 ${branchText(tree)}"
}

internal fun branchText(tree: ChatTree): String {
    val branch = if (tree.branch == "HEAD") "no branch" else tree.branch
    return when {
        tree.shared -> "$branch, shared folder"
        tree.dirty > 0 -> "$branch \u00b7 ${tree.dirty} uncommitted"
        tree.ahead > 0 -> "$branch \u00b7 ${tree.ahead} not merged"
        else -> branch
    }
}

// State and place on one line: "Working \u00b7 demo \u00b7 main". While it needs you, only the project.
// A build has "Working \u00b7 6 of 12 \u00b7 1h 57m".
@Composable
private fun ChatSubtitle(place: String, live: LiveChat, session: SessionInfo?, build: BuildHead?) {
    val run = build?.takeIf { it.view != null || it.run.state != "done" }?.run
    val status = if (run == null) statusLine(live, session) else buildStand(run, live, session)
    val time = rememberMinutes(run?.startedAt, run?.endedAt)
    val where = if (status.tone == ChatTone.Needs) place.substringBefore(" \u00b7 ") else place
    val rest = if (run == null) listOf(where) else listOfNotNull(run.progress, time.ifEmpty { null })
    StandLine(status, rest)
}

// A state in its colour, then what comes after it.
@Composable
internal fun StandLine(status: StatusLine?, rest: List<String>) {
    val toneColor = when (status?.tone) { ChatTone.Running -> av.agent
        ChatTone.Needs -> av.needsYou
        ChatTone.Failed -> av.err
        ChatTone.Warn -> av.warn
        ChatTone.Idle, null -> av.fgMuted }
    OneLine(
        buildAnnotatedString {
            if (status != null) withStyle(SpanStyle(color = toneColor)) { append(status.text) }
            rest.forEachIndexed { i, part -> append(if (status == null && i == 0) part else " \u00b7 $part") }
        },
        style = Type.footnote,
        color = av.fgMuted,
        inRow = true,
        popup = false
    )
}

@Composable
internal fun ChatMenuItems(panels: ChatPanels, facts: HeaderFacts, close: () -> Unit) {
    facts.onReview?.let { review ->
        MenuItem(reviewLabel(running = false, hasChanges = true), "source-control", {
            close()
            review()
        })
    }
    facts.pr?.let { pr ->
        MenuItem("Pull request ${prStripMeta(pr)}", "git-pull-request", {
            close()
            facts.onPr(pr.number)
        })
    }
    MenuItem("Chat settings", "settings-gear", {
        close()
        panels.composerSheet = Picker.Settings
    })
}
