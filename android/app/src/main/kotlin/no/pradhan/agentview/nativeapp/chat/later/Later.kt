package no.pradhan.agentview.nativeapp.chat.later

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.later
import no.pradhan.agentview.nativeapp.chat.composer.LocalCardChat
import no.pradhan.agentview.nativeapp.codex.atHour
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.localDay
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.DateDialog
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.OneLine
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TimeDialog
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import java.time.LocalDate

// Later on a card: until when. The times count from when the sheet opens.
@Composable
internal fun LaterSheet(p: Pending, hub: Hub, onDismiss: () -> Unit) {
    val chat = LocalCardChat.current?.id
    val now = remember { System.currentTimeMillis() }
    var picking by remember { mutableStateOf(false) }
    val put = { until: Long ->
        onDismiss()
        hub.later(p.id, until, chat)
    }
    Sheet(onDismiss, "Ask me again", padded = false) {
        for (t in laterTimes(now, p.deadline)) {
            ListRow(
                t.label,
                trailing = { Text(clock(t.at), style = Type.subheadline, color = av.fgMuted) },
                onClick = { put(t.at) }
            )
        }
        ListRow("Pick a time", onClick = { picking = true })
    }
    if (picking) {
        PickTime(now, { picking = false }) { at ->
            val why = notThen(at, System.currentTimeMillis(), p.deadline)
            if (why == null) put(at) else hub.notify(why)
        }
    }
}

// The day, then the time.
@Composable
private fun PickTime(now: Long, onDismiss: () -> Unit, onPick: (Long) -> Unit) {
    var day by remember { mutableStateOf<LocalDate?>(null) }
    val on = day
    if (on == null) {
        val next = { d: LocalDate? -> if (d == null) onDismiss() else day = d }
        DateDialog(localDay(now), "Next", "Cancel", next, onDismiss, onDismiss)
    } else {
        val picked = { h: Int, m: Int ->
            onDismiss()
            onPick(atHour(on, h, m))
        }
        TimeDialog("Ask me again", NOON, 0, "Set", "Cancel", picked, onDismiss, onDismiss)
    }
}

// Over the box in place of the card. Answer now shows the card on this phone alone.
@Composable
internal fun LaterLine(hub: Hub, chat: String, until: Long) = Row(
    Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp2)
        .clip(RoundedCornerShape(Tokens.radiusLg)).background(av.sunken)
        .padding(horizontal = Tokens.sp6, vertical = Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
) {
    val line = asksAgain(until, System.currentTimeMillis())
    OneLine(line, Modifier.weight(1f), style = Type.subheadline, inRow = true)
    Button("Answer now", { hub.store.answerNow(chat) }, size = ButtonSize.Sm)
}

private const val NOON = 12
