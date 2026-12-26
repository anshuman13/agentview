package no.pradhan.agentview.nativeapp.chat.findings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.readChatFindings
import no.pradhan.agentview.nativeapp.chat.build.LineOverBox
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.workspace.REVIEW_LOCAL

// Over the box: the way into what the chat's last review found while some of it waits, else the offer to review the
// changes you kept.
@Composable
internal fun FindingsLine(hub: Hub, chat: String, offers: Boolean, modifier: Modifier = Modifier) {
    val all by hub.chatFindings.collectAsStateWithLifecycle()
    val connected by hub.connected.collectAsStateWithLifecycle()
    LaunchedEffect(chat, connected) { if (connected) attempt { hub.readChatFindings(chat) } }
    if (hub.readOnly) return
    val review = all[chat]
    val line = review?.let(::findingsLine)
    if (line != null) {
        val first = review.done == 0
        val look = if (first) ButtonVariant.Filled else ButtonVariant.Raised
        LineOverBox(line, modifier) {
            val open = { hub.openFindings(chat, review.target) }
            Button(if (first) "Look" else "Next", open, variant = look, size = ButtonSize.Sm)
        }
    } else if (offers) {
        LineOverBox("Look for mistakes?", modifier) {
            Button("Review", { hub.askChat(REVIEW_LOCAL) }, size = ButtonSize.Sm)
        }
    }
}
