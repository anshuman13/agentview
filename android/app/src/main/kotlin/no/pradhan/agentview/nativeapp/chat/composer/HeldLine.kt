package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.hub.HeldAnswer
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.OneLine
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// What you answered, in the place of its card. Undo brings the card back.
@Composable
internal fun HeldLine(held: HeldAnswer, onUndo: () -> Unit, modifier: Modifier = Modifier) = Row(
    modifier.fillMaxWidth().heightIn(min = Tokens.touch),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically
) {
    OneLine(held.line, Modifier.weight(1f), style = Type.subheadline, color = av.fgMuted, inRow = true)
    if (!held.sent) Button("Undo", onUndo, size = ButtonSize.Sm)
}
