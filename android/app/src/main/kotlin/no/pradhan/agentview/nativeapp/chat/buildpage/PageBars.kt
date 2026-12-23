package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import no.pradhan.agentview.nativeapp.chat.composer.SendCircle
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.OneLine
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.aboveSnacks
import no.pradhan.agentview.nativeapp.ui.av

// The bar at the foot of the page. A body has one of these three.

private const val BOX_LINES = 5

// Buttons, or whatever else a body needs there.
@Composable
internal fun PageBar(
    page: BuildPage,
    modifier: Modifier = Modifier,
    align: Alignment.Vertical = Alignment.CenterVertically,
    content: @Composable RowScope.() -> Unit
) = Row(
    modifier.aboveSnacks(page.hub.shell.snackFloor).fillMaxWidth()
        .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    verticalAlignment = align,
    content = content
)

// A box that opens the conversation, with the page's button beside it.
@Composable
internal fun TalkBar(
    page: BuildPage,
    hint: String = "Message this chat",
    trailing: @Composable RowScope.() -> Unit = {}
) = PageBar(page) {
    Box(
        Modifier.weight(1f).heightIn(min = Tokens.touch).clip(CircleShape).background(av.raised)
            .border(BorderStroke(Tokens.hairline, av.border), CircleShape)
            .clickable(onClickLabel = "Open the conversation", onClick = page::talk)
            .padding(horizontal = Tokens.sp8),
        contentAlignment = Alignment.CenterStart
    ) { OneLine(hint, color = av.fgMuted, inRow = true, popup = false) }
    trailing()
}

// What is typed in a box.
@Stable
internal class Typed(text: String = "") {
    var text by mutableStateOf(text)

    companion object {
        val saver = Saver<Typed, String>({ it.text }, { Typed(it) })
    }
}

// A box to write in. What you typed stays under `key` until onSend says it was taken. alone: it may be sent empty,
// such as when notes go along. typed: what the box holds, for a body that needs it
// too.
@Composable
internal fun WriteBar(
    page: BuildPage,
    key: String,
    hint: String,
    alone: Boolean = false,
    typed: Typed = rememberSaveable(key, saver = Typed.saver) { Typed() },
    onSend: (text: String, done: (Boolean) -> Unit) -> Unit
) {
    var sending by remember(key) { mutableStateOf(false) }
    val canSend = !page.hub.readOnly && !sending && (alone || typed.text.isNotBlank())
    PageBar(page, align = Alignment.Bottom) {
        TextField(typed.text, { typed.text = it }, Modifier.weight(1f), placeholder = hint, maxLines = BOX_LINES)
        SendCircle("Send", canSend, {
            sending = true
            onSend(typed.text.trim()) { sent ->
                sending = false
                if (sent) typed.text = ""
            }
        }) { AvIcon("arrow-up", null, Tokens.iconLg, tint = if (canSend) av.bg else av.fgMuted) }
    }
}
