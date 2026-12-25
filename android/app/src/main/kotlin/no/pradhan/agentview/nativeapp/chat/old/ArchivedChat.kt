package no.pradhan.agentview.nativeapp.chat.old

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.bringBack
import no.pradhan.agentview.nativeapp.net.Archived
import no.pradhan.agentview.nativeapp.sessions.all.dayText
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// Under the title of an archived chat. One that is not deleted by itself names no day.
fun archivedLine(archived: Archived, now: Long): String =
    archived.until?.let { "Archived until ${dayText(it, now)}, then deleted" } ?: "Archived"

// Where the box of an archived chat would be. After Restore it says Restoring until the chat itself is back.
@Composable
internal fun RestoreFoot(hub: Hub, chat: String, sessionId: String) {
    var busy by remember(chat) { mutableStateOf(false) }
    var failed by remember(chat) { mutableStateOf<String?>(null) }
    if (hub.readOnly) return
    Column(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        failed?.let {
            Text(
                "Not restored: ${it.trimEnd('.')}.",
                Modifier.fillMaxWidth().clip(RoundedCornerShape(Tokens.radiusLg)).background(av.selected)
                    .padding(horizontal = Tokens.sp6, vertical = Tokens.sp4),
                style = Type.subheadline
            )
        }
        val label = if (busy) "Restoring" else if (failed != null) "Retry" else "Restore"
        Button(label, {
            busy = true
            failed = null
            hub.bringBack(sessionId) {
                busy = false
                failed = it
            }
        }, variant = ButtonVariant.Filled, enabled = !busy, fill = true)
    }
}
