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
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.OneLine
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette

// The line on top of an agent, build or side chat: to its chat, and the previous and next one of the same kind.
@Composable
internal fun OverLine(
    over: Over,
    what: String,
    onBack: () -> Unit,
    icon: String = "arrow-left",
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
        TileworkIcon(icon, null, Tokens.icon, tint = palette.fgMuted)
        OneLine(
            over.title,
            Modifier.weight(1f, fill = false),
            style = Type.footnote,
            color = palette.fgMuted,
            inRow = true,
            popup = false
        )
        if (over.of > 1) Text("\u00b7 ${over.at} of ${over.of}", style = Type.footnote, color = palette.fgMuted)
    }
    if (over.of > 1) {
        IconBtn("chevron-left", "Previous $what", { over.prev?.let(onOpen) }, enabled = over.prev != null)
        IconBtn("chevron-right", "Next $what", { over.next?.let(onOpen) }, enabled = over.next != null)
    }
}
