package no.pradhan.agentview.nativeapp.chat.chats

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.app.ChatGroup
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.NewChatFromHeader
import no.pradhan.agentview.nativeapp.chat.composer.LocalCardChat
import no.pradhan.agentview.nativeapp.chat.composer.PendingAsk
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.asked
import no.pradhan.agentview.nativeapp.sessions.ChatState
import no.pradhan.agentview.nativeapp.sessions.RowAge
import no.pradhan.agentview.nativeapp.sessions.row
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.LocalFlatGroups
import no.pradhan.agentview.nativeapp.ui.ROW_TITLE_LINES
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.StateIcon
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.av

// The other open chats. The first one that asks something shows its card, so answering clears the queue from the top.
@Composable
internal fun ChatsSheet(hub: Hub, rows: List<OpenChat>, cwd: String, onDismiss: () -> Unit) {
    var newChat by remember { mutableStateOf(false) }
    if (newChat) {
        NewChatFromHeader(hub, cwd, onDismiss)
        return
    }
    Sheet(onDismiss, "Chats", padded = false, action = { IconBtn("edit", "New chat", { newChat = true }) }) {
        if (rows.isEmpty()) EmptyState("No other chat needs you or runs", icon = "check")
        CompositionLocalProvider(LocalFlatGroups provides true) {
            ChatGroups(hub, rows) {
                onDismiss()
                hub.open(it)
            }
        }
    }
}

@Composable
private fun ColumnScope.ChatGroups(hub: Hub, rows: List<OpenChat>, onOpen: (String) -> Unit) {
    var picked by remember { mutableStateOf<String?>(null) }
    val asking = rows.filter { !hub.readOnly && it.chat.request != null }.map { it.id }
    val answering = picked?.takeIf { it in asking } ?: asking.firstOrNull()
    for ((group, list) in rows.groupBy { it.group }) {
        SectionHeader(group.label, list.size.toString(), color = group.color)
        Group {
            for (r in list) key(r.id) {
                val open = { onOpen(r.id) }
                val answer = { picked = r.id }
                if (r.id == answering) Asking(hub, r, open) else ChatRow(r, open, answer.takeIf { r.id in asking })
            }
        }
    }
}

@Composable
private fun ChatRow(
    r: OpenChat,
    onOpen: () -> Unit,
    onAnswer: (() -> Unit)? = null,
    withLine: Boolean = true
) = ListRow(
    r.chat.title.ifBlank { UNTITLED },
    r.line().takeIf { withLine },
    leading = { StateIcon(r.group.state.row()) },
    leadMin = Tokens.sp4,
    clamp = ROW_TITLE_LINES,
    trailing = {
        if (onAnswer != null) {
            Button("Answer", onAnswer, size = ButtonSize.Sm)
        } else if (r.group != ChatGroup.Running) {
            RowAge(r.chat.lastActive)
        }
    },
    onClick = onOpen
)

private val ChatGroup.state get() = when (this) {
    ChatGroup.Needs -> ChatState.Needs
    ChatGroup.Done -> ChatState.Done
    ChatGroup.Running -> ChatState.Running
}

private val ChatGroup.color @Composable get() = if (this == ChatGroup.Needs) av.warn else av.fgMuted

@Composable
private fun Asking(hub: Hub, r: OpenChat, onOpen: () -> Unit) {
    val asked = remember(r.chat.request) { r.chat.asked }
    Column {
        ChatRow(r, onOpen, withLine = asked == null)
        if (asked != null) Answer(hub, r.id, asked)
    }
}

// Takes no taps at first: it appears where the last answer was given, and a double tap there must not answer this one.
@Composable
private fun Answer(hub: Hub, chat: String, asked: Pending) = key(asked.id) {
    var ready by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        delay(TAP_GUARD_MS)
        ready = true
    }
    val guard = Modifier.pointerInput(ready) {
        if (ready) return@pointerInput
        awaitPointerEventScope {
            while (true) awaitPointerEvent(PointerEventPass.Initial).changes.forEach { it.consume() }
        }
    }
    Box(Modifier.padding(start = Tokens.listPad, end = Tokens.listPad, bottom = Tokens.sp8).then(guard)) {
        CompositionLocalProvider(LocalCardChat provides chat) { PendingAsk(asked, "", hub) }
    }
}

private const val TAP_GUARD_MS = 500L
