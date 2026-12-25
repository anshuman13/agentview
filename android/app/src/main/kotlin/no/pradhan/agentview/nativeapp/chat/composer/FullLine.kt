package no.pradhan.agentview.nativeapp.chat.composer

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
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.submit
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.OneLine
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.select

// Over the box of a chat that is almost full. Before that nothing in the chat says how full it is.
@Composable
internal fun FullLine(hub: Hub, session: SessionInfo?) {
    // A message on its way, such as the tap on Shorten, starts a turn.
    val sending by hub.store.state.select { st -> st.events.lastOrNull()?.sending == true }
    val full = session?.takeIf { it.archived == null }?.let(::almostFull) == true
    if (sending || !full) return
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.sp4, vertical = Tokens.sp2)
            .clip(RoundedCornerShape(Tokens.radiusLg)).background(av.sunken)
            .padding(horizontal = Tokens.sp6, vertical = Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
    ) {
        OneLine("This chat is almost full", Modifier.weight(1f), style = Type.subheadline, inRow = true)
        Button("Shorten", { hub.submit("/compact", false) {} }, size = ButtonSize.Sm)
    }
}
