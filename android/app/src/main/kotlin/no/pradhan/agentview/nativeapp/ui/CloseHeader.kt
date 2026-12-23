package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.style.TextAlign

// The header of a page that takes the whole screen: a cross, a short muted text in the middle ("1 of 8") and at most
// one action, whose place stays empty without it so the text is in the middle. With title the text names the page and
// starts beside the cross.
@Composable
fun CloseHeader(
    text: String,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
    title: Boolean = false,
    action: (@Composable () -> Unit)? = null
) = Row(
    modifier.fillMaxWidth().heightIn(min = Tokens.tabbarH).padding(horizontal = Tokens.sp2),
    verticalAlignment = Alignment.CenterVertically
) {
    IconBtn("close", "Close", onClose, tint = av.fg)
    if (title) {
        Heading(text, Modifier.weight(1f))
    } else {
        Text(text, Modifier.weight(1f), style = Type.subheadline, color = av.fgMuted, textAlign = TextAlign.Center)
    }
    Box(Modifier.size(Tokens.touch)) { action?.invoke() }
}

// Takes the taps while on, such as while a page slides in: the second tap of a double tap must not hit what comes
// under it.
fun Modifier.noTaps(on: Boolean) = if (!on) {
    this
} else {
    pointerInput(Unit) {
        awaitPointerEventScope {
            while (true) awaitPointerEvent(PointerEventPass.Initial).changes.forEach { it.consume() }
        }
    }
}
