package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import io.github.anshuman13.tilework.InlineField
import io.github.anshuman13.tilework.OneLine
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.aboveSnacks
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.chat.composer.SendCircle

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

// The look of both boxes. tap: what a tap on the whole of it does.
@Composable
private fun Modifier.messageBox(tap: Modifier.() -> Modifier = { this }): Modifier {
    val shape = RoundedCornerShape(Tokens.touch / 2)
    return heightIn(min = Tokens.touch).clip(shape).background(palette.raised)
        .border(BorderStroke(Tokens.hairline, palette.border), shape).tap()
        .padding(horizontal = Tokens.sp8, vertical = Tokens.sp4)
}

// A box that opens the conversation, with the page's button beside it. hint: empty for a box without text.
@Composable
internal fun TalkBar(
    page: BuildPage,
    hint: String = "Message this chat",
    onTap: () -> Unit = page::talk,
    trailing: @Composable RowScope.() -> Unit = {}
) = PageBar(page) {
    Box(
        Modifier.weight(1f)
            .messageBox { clickable(onClickLabel = "Open the conversation", onClick = onTap) }
            .semantics { if (hint.isEmpty()) contentDescription = "Message this chat" },
        contentAlignment = Alignment.CenterStart
    ) { OneLine(hint, color = palette.fgMuted, inRow = true, popup = false) }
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
// too. trailing: beside the box while there is nothing to send.
@Composable
internal fun WriteBar(
    page: BuildPage,
    key: String,
    hint: String,
    alone: Boolean = false,
    typed: Typed = rememberSaveable(key, saver = Typed.saver) { Typed() },
    trailing: @Composable () -> Unit = {},
    onSend: (text: String, done: (Boolean) -> Unit) -> Unit
) {
    var sending by remember(key) { mutableStateOf(false) }
    val canSend = !page.hub.readOnly && !sending && (alone || typed.text.isNotBlank())
    PageBar(page, align = Alignment.Bottom) {
        Box(Modifier.weight(1f).messageBox(), contentAlignment = Alignment.CenterStart) {
            InlineField(
                typed.text,
                { typed.text = it },
                hint,
                Modifier.fillMaxWidth(),
                placeholder = hint,
                maxLines = BOX_LINES
            )
        }
        if (!canSend && !sending) trailing()
        SendTyped(canSend, sending) {
            sending = true
            onSend(typed.text.trim()) { sent ->
                sending = false
                if (sent) typed.text = ""
            }
        }
    }
}

// Only there when something can go out, or is on its way.
@Composable
private fun SendTyped(canSend: Boolean, sending: Boolean, onSend: () -> Unit) {
    if (!canSend && !sending) return
    SendCircle("Send", canSend, onSend) {
        TileworkIcon("arrow-up", null, Tokens.iconLg, tint = if (canSend) palette.bg else palette.fgMuted)
    }
}

// Which of the pictures is shown.
@Composable
internal fun Dots(at: Int, of: Int, modifier: Modifier = Modifier) = FlowRow(
    modifier,
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4, Alignment.CenterHorizontally),
    verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    repeat(of) {
        Box(Modifier.size(Tokens.dot).clip(CircleShape).background(if (it == at) palette.fg else palette.selected))
    }
}
