package no.pradhan.agentview.nativeapp.chat.work

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.OneLine
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// The line on top of an agent, build or side chat: back to its chat, a build's design, and the previous and next one of
// the same kind.
@Composable
internal fun OverLine(
    over: Over,
    what: String,
    onBack: () -> Unit,
    onDesign: (() -> Unit)? = null,
    onOpen: (String) -> Unit
) = Row(
    Modifier.fillMaxWidth(),
    verticalAlignment = Alignment.CenterVertically
) {
    Row(
        Modifier.weight(1f).heightIn(min = Tokens.touch).clickable(onClickLabel = "Back to the chat", onClick = onBack)
            .padding(start = Tokens.listPad, end = Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        AvIcon("arrow-left", null, Tokens.icon, tint = av.fgMuted)
        OneLine(
            over.title,
            Modifier.weight(1f, fill = false),
            style = Type.footnote,
            color = av.fgMuted,
            inRow = true,
            popup = false
        )
        if (over.of > 1) Text("\u00b7 ${over.at} of ${over.of}", style = Type.footnote, color = av.fgMuted)
    }
    if (onDesign != null) IconBtn("paintcan", "Design", onDesign)
    if (over.of > 1) {
        IconBtn("chevron-left", "Previous $what", { over.prev?.let(onOpen) }, enabled = over.prev != null)
        IconBtn("chevron-right", "Next $what", { over.next?.let(onOpen) }, enabled = over.next != null)
    }
}
