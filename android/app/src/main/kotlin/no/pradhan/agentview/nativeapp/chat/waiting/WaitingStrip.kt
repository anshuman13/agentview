package no.pradhan.agentview.nativeapp.chat.waiting

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.cancelUnsent
import no.pradhan.agentview.nativeapp.app.hub.sendNow
import no.pradhan.agentview.nativeapp.app.hub.takeBack
import no.pradhan.agentview.nativeapp.chat.rememberReading
import no.pradhan.agentview.nativeapp.chat.transcript.Late
import no.pradhan.agentview.nativeapp.codex.meetingWhen
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.providerLabel
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.OneLine
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.select

// The waiting messages between the running line and the box, one line each. A tap opens them with their buttons.
@Composable
internal fun WaitingStrip(hub: Hub, chat: String, session: SessionInfo?) {
    val queued by hub.store.state.select(chat) { s ->
        if (s.shownId == chat) waitingMessages(s.events) else emptyList()
    }
    val outbox by hub.outbox.items.collectAsStateWithLifecycle()
    val unsent = remember(outbox, chat) { waitingMessages(emptyList(), outbox.filter { it.chat == chat }) }
    val messages = queued + unsent
    var open by remember(chat) { mutableStateOf(false) }
    if (messages.isEmpty()) {
        open = false
        return
    }
    val held = session?.queueHeld
    val until = remember(held) { held?.until?.let { meetingWhen(it, System.currentTimeMillis()) } }
    val line = if (queued.isEmpty()) {
        unsentLine(messages.size)
    } else {
        waitingLine(messages.size, held != null, until, providerLabel(session?.provider))
    }
    // While you type or read, several take one row, so the conversation keeps its height.
    val folded = waitingFolds(messages.size) || (messages.size > 1 && rememberReading(hub))
    Lines(messages, line, folded) { open = true }
    if (open) WaitingSheet(hub, chat, messages, line) { open = false }
}

@Composable
private fun Lines(messages: List<WaitingMessage>, line: String, folded: Boolean, onOpen: () -> Unit) = Column {
    Hairline()
    Row(
        Modifier.fillMaxWidth().heightIn(min = Tokens.touch)
            .clickable(onClickLabel = "Show waiting messages", onClick = onOpen)
            .padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        Column(Modifier.weight(1f)) {
            val alone = messages.size == 1
            if (!alone) Text(line, style = Type.footnote, color = av.fgMuted)
            if (!folded) messages.forEach { MessageLine(it) }
            if (alone) Text(line, style = Type.footnote, color = av.fgMuted)
        }
        AvIcon("chevron-right", null, Tokens.iconSm, tint = av.fgMuted)
    }
}

@Composable
private fun MessageLine(m: WaitingMessage) = Row(
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)
) {
    if (m.files.isNotEmpty()) AvIcon("file", "With files", Tokens.iconSm, tint = av.fgMuted)
    OneLine(
        m.line,
        Modifier.weight(1f),
        style = Type.footnote,
        color = if (m.sending) av.fgMuted else av.fg,
        inRow = true,
        popup = false
    )
    if (m.sending) Late(m.id)
}

@Composable
private fun WaitingSheet(
    hub: Hub,
    chat: String,
    messages: List<WaitingMessage>,
    line: String,
    onDismiss: () -> Unit
) = Sheet(onDismiss, line, padded = false, full = false) {
    messages.forEachIndexed { i, m ->
        if (i > 0) Hairline()
        // Gone once tapped, until the server answers.
        var sent by remember(m.id) { mutableStateOf(false) }
        ListRow(
            m.text,
            m.files.joinToString().takeIf { it.isNotEmpty() && it != m.text },
            muted = m.sending,
            below = if (m.actions.isEmpty() || sent) {
                null
            } else {
                {
                    Actions(m, !hub.readOnly) {
                        sent = true
                        act(hub, chat, m, it) { sent = false }
                    }
                }
            }
        )
    }
}

@Composable
private fun RowScope.Actions(m: WaitingMessage, enabled: Boolean, onAct: (WaitingAction) -> Unit) =
    m.actions.asReversed().forEach { a ->
        val variant = if (a == WaitingAction.SendNow) ButtonVariant.Gray else ButtonVariant.Plain
        Button(a.label, { onAct(a) }, variant = variant, size = ButtonSize.Sm, enabled = enabled)
    }

private fun act(hub: Hub, chat: String, m: WaitingMessage, action: WaitingAction, done: () -> Unit) = when {
    action == WaitingAction.SendNow -> hub.sendNow(m.id, chat, done)
    m.unsent -> hub.cancelUnsent(m.id, chat, m.sent)
    else -> hub.takeBack(m.id, chat, m.sent, done)
}
