package no.pradhan.agentview.nativeapp.chat.waiting

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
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
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.OneLine
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.openWaiting
import no.pradhan.agentview.nativeapp.app.hub.sendNow
import no.pradhan.agentview.nativeapp.chat.transcript.Late
import no.pradhan.agentview.nativeapp.codex.meetingWhen
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.ui.select

// What waits in `chat`: the messages the server has, then those still on the phone.
@Composable
internal fun rememberWaiting(hub: Hub, chat: String, compacting: Boolean): List<WaitingMessage> {
    val queued by hub.store.state.select(chat, compacting) { s ->
        if (s.shownId == chat) waitingMessages(s.events, compacting = compacting) else emptyList()
    }
    val outbox by hub.outbox.items.collectAsStateWithLifecycle()
    val mac by hub.origin.collectAsStateWithLifecycle()
    val unsent = remember(outbox, chat, mac) {
        waitingMessages(emptyList(), outbox.filter { it.chat == chat && it.mac == mac })
    }
    return queued + unsent
}

// The next message that waits, as one line above the box. A tap opens all of them.
@Composable
internal fun WaitingStrip(hub: Hub, chat: String, session: SessionInfo?) {
    val compacting = session?.compacting == true
    val messages = rememberWaiting(hub, chat, compacting)
    val first = messages.firstOrNull() ?: return
    // Without Send now once tapped, until the server answers.
    var tapped by remember(chat) { mutableStateOf<String?>(null) }
    val held = session?.queueHeld
    val until = remember(held) { held?.until?.let { meetingWhen(it, System.currentTimeMillis()) } }
    val line = if (first.unsent) {
        unsentLine(messages.size)
    } else {
        waitingLine(messages.size, held != null, until, compacting)
    }
    Row(
        Modifier.fillMaxWidth().heightIn(min = Tokens.touch)
            .clickable(onClickLabel = "Show waiting messages") { hub.openWaiting(chat) }
            .padding(horizontal = Tokens.listPad),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        TileworkIcon("history", null, Tokens.icon, tint = palette.fgMuted)
        OneLine(
            waitingNext(messages),
            Modifier.weight(1f),
            style = Type.subheadline,
            color = palette.fgMuted,
            inRow = true,
            popup = false
        )
        if (first.sending) Late(first.id)
        if (line.isNotEmpty()) Text(line, style = Type.subheadline, color = palette.fgMuted)
        if (WaitingAction.SendNow in first.actions && first.id != tapped) {
            IconBtn(
                WaitingAction.SendNow.icon,
                WaitingAction.SendNow.label,
                {
                    tapped = first.id
                    hub.sendNow(first.id, chat) { tapped = null }
                },
                enabled = !hub.readOnly
            )
        }
    }
}
