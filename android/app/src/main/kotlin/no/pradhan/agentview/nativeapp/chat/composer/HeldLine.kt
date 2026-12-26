package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonSize
import io.github.anshuman13.tilework.OneLine
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.app.hub.HeldAnswer

// What you answered, in the place of its card. Undo brings the card back.
@Composable
internal fun HeldLine(held: HeldAnswer, onUndo: () -> Unit, modifier: Modifier = Modifier) = Row(
    modifier.fillMaxWidth().heightIn(min = Tokens.touch),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically
) {
    OneLine(held.line, Modifier.weight(1f), style = Type.subheadline, color = palette.fgMuted, inRow = true)
    if (!held.sent) Button("Undo", onUndo, size = ButtonSize.Sm)
}
