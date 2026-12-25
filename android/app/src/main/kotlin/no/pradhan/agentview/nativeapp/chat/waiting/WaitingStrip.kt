package no.pradhan.agentview.nativeapp.chat.waiting

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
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
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.OneLine
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.select

// The waiting messages between the running line and the box, one line each with Send now. A tap opens
// them in full with all their icons.
@Composable
internal fun WaitingStrip(hub: Hub, chat: String, session: SessionInfo?) {
    val compacting = session?.compacting == true
    val queued by hub.store.state.select(chat, compacting) { s ->
        if (s.shownId == chat) waitingMessages(s.events, compacting = compacting) else emptyList()
    }
    val outbox by hub.outbox.items.collectAsStateWithLifecycle()
    val mac by hub.origin.collectAsStateWithLifecycle()
    val unsent = remember(outbox, chat, mac) {
        waitingMessages(emptyList(), outbox.filter { it.chat == chat && it.mac == mac })
    }
    // Without icons once tapped, until the server answers.
    val tapped = remember(chat) { mutableStateListOf<String>() }
    val messages = (queued + unsent).map { if (it.id in tapped) it.copy(actions = emptyList()) else it }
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
        waitingLine(messages.size, held != null, until, compacting)
    }
    // While you type or read, several take one row, so the conversation keeps its height.
    val folded = waitingFolds(messages.size) || (messages.size > 1 && rememberReading(hub))
    val onAct = { m: WaitingMessage, action: WaitingAction ->
        tapped += m.id
        act(hub, chat, m, action) { tapped -= m.id }
    }
    Lines(messages, line, folded, !hub.readOnly, onAct) { open = true }
    if (open) WaitingSheet(messages, line.ifEmpty { "Waiting" }, !hub.readOnly, onAct) { open = false }
}

@Composable
private fun Lines(
    messages: List<WaitingMessage>,
    line: String,
    folded: Boolean,
    enabled: Boolean,
    onAct: (WaitingMessage, WaitingAction) -> Unit,
    onOpen: () -> Unit
) = Column {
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
            if (!folded) messages.forEach { m -> MessageLine(m, enabled) { onAct(m, it) } }
            if (alone && line.isNotEmpty()) Text(line, style = Type.footnote, color = av.fgMuted)
        }
        AvIcon("chevron-right", null, Tokens.iconSm, tint = av.fgMuted)
    }
}

@Composable
private fun MessageLine(m: WaitingMessage, enabled: Boolean, onAct: (WaitingAction) -> Unit) = Row(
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
    Actions(m.actions.filter { it == WaitingAction.SendNow }, enabled, onAct)
}

@Composable
private fun WaitingSheet(
    messages: List<WaitingMessage>,
    line: String,
    enabled: Boolean,
    onAct: (WaitingMessage, WaitingAction) -> Unit,
    onDismiss: () -> Unit
) = Sheet(onDismiss, line, padded = false, full = false) {
    messages.forEachIndexed { i, m ->
        if (i > 0) Hairline()
        ListRow(
            m.text,
            m.files.joinToString().takeIf { it.isNotEmpty() && it != m.text },
            muted = m.sending,
            trailing = if (m.actions.isEmpty()) null else ({ Actions(m.actions, enabled) { onAct(m, it) } })
        )
    }
}

@Composable
private fun Actions(actions: List<WaitingAction>, enabled: Boolean, onAct: (WaitingAction) -> Unit) =
    actions.forEach { a -> IconBtn(a.icon, a.label, { onAct(a) }, enabled = enabled) }

private fun act(hub: Hub, chat: String, m: WaitingMessage, action: WaitingAction, done: () -> Unit) = when {
    action == WaitingAction.SendNow -> hub.sendNow(m.id, chat, done)
    m.unsent -> hub.cancelUnsent(m.id, chat, m.sent)
    else -> hub.takeBack(m.id, chat, m.sent, done)
}
