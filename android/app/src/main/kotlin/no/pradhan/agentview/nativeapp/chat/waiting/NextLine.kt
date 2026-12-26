package no.pradhan.agentview.nativeapp.chat.waiting

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.sessions.nextWaiting
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.OneLine
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.select

// After the last answer in `chat`: the next chat that waits, with Open. The app never opens it by itself.
@Composable
internal fun NextLine(hub: Hub, chat: String) {
    val answered by hub.answered.collectAsStateWithLifecycle()
    val next by hub.store.state.select(chat) { nextWaiting(it.live, chat) }
    val to = next?.takeIf { answered == chat } ?: return
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp2)
            .clip(RoundedCornerShape(Tokens.radiusLg)).background(av.sunken)
            .padding(horizontal = Tokens.sp6, vertical = Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
    ) {
        OneLine("Next: ${to.title.ifEmpty { "New chat" }}", Modifier.weight(1f), style = Type.subheadline, inRow = true)
        Button("Open", { hub.open(to.id) }, variant = ButtonVariant.Filled)
    }
}
