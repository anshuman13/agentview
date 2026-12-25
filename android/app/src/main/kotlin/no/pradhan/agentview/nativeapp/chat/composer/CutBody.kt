package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.ui.CodeBlock
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// The command of a request, cut after its first lines. Show all opens it. One that can't be undone has its dangerous part in
// red, and `onEnd` hears when its last line is on screen.
@Composable
internal fun CommandBody(p: Pending.Permission, command: String, onEnd: () -> Unit) {
    var whole by remember(p.id) { mutableStateOf(false) }
    var long by remember(p.id) { mutableStateOf(false) }
    val danger = p.cantUndo
    Column {
        Box(
            Modifier
                .onGloballyPositioned { if ((whole || !long) && it.endShows()) onEnd() }
                .cut(whole) { long = it }
                .then(if (long && !whole) Modifier.bottomFade() else Modifier)
        ) {
            val red = danger?.parts.orEmpty().map { it.at until it.at + it.text.length }
            CodeBlock(command, "bash", runnable = false, red = red)
        }
        if (long && !(whole && p.readFirst)) {
            val label = if (whole) "Show less" else if (p.readFirst) "Read to the end" else "Show all"
            MoreRow(label, { whole = !whole }, start = 0.dp, wide = false)
        }
        if (danger != null && (whole || !long)) Text(danger.says, style = Type.subheadline, color = av.err)
    }
}

// Its last line is not cut off by what it scrolls in.
internal fun LayoutCoordinates.endShows(): Boolean {
    if (!isAttached) return false
    val seen = boundsInWindow()
    return !seen.isEmpty && seen.bottom >= positionInWindow().y + size.height - 1
}

// Only the first lines unless `whole`; `onLong` hears whether there are more.
private fun Modifier.cut(whole: Boolean, onLong: (Boolean) -> Unit): Modifier = clipToBounds().layout { inside, room ->
    val all = inside.measure(room.copy(maxHeight = Constraints.Infinity))
    val most = Tokens.scrollMid.roundToPx()
    onLong(all.height > most)
    layout(all.width, if (whole) all.height else minOf(all.height, most)) { all.place(0, 0) }
}

private fun Modifier.bottomFade(): Modifier =
    graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen).drawWithContent {
        drawContent()
        val h = Tokens.sp12.toPx()
        val y = size.height - h
        drawRect(
            Brush.verticalGradient(listOf(Color.Black, Color.Transparent), startY = y, endY = size.height),
            topLeft = Offset(0f, y),
            size = Size(size.width, h),
            blendMode = BlendMode.DstIn
        )
    }
