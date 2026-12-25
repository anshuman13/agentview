package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics

// What a chat does, told by its shape and not only by its colour. A quiet chat has none.
enum class ChatSign(val label: String) {
    NeedsYou("Needs you"),
    Working("Working"),
    Stopped("Stopped"),
    NewReply("New reply"),
    Ready("Ready")
}

@Composable
private fun ChatSign.color() = when (this) {
    ChatSign.NeedsYou, ChatSign.Working -> av.needsYou
    ChatSign.Stopped -> av.err
    ChatSign.NewReply, ChatSign.Ready -> av.ok
}

private fun path(d: String): Path = PathParser().parsePathString(d).toPath()

// Drawn on a square of 16.
private const val BOX = 16f
private const val LINE = 1.5f
private const val RING = 6.2f
private const val DOT = 2.6f
private val QUESTION = path("M6.2 6.5a1.85 1.85 0 1 1 2.6 1.7c-.5 .25-.8 .5-.8 1.1M8 10.7v.9")
private val ARC = path("M8 1.8a6.2 6.2 0 1 1-5.4 3.1")
private val CROSS = path("m5.9 5.9 4.2 4.2M10.1 5.9l-4.2 4.2")
private val TICK = path("m5.3 8.2 1.9 1.9 3.6-3.9")

@Composable
fun SignIcon(sign: ChatSign, modifier: Modifier = Modifier) {
    val color = sign.color()
    val named = modifier.semantics { contentDescription = sign.label }.size(Tokens.icon)
    Canvas(named) {
        scale(size.width / BOX, Offset.Zero) {
            if (sign != ChatSign.Working && sign != ChatSign.NewReply) {
                drawCircle(color, RING, Offset(BOX / 2, BOX / 2), style = Stroke(LINE))
            }
            when (sign) {
                ChatSign.NeedsYou -> line(QUESTION, color)
                ChatSign.Working -> line(ARC, color)
                ChatSign.Stopped -> line(CROSS, color)
                ChatSign.NewReply -> drawCircle(color, DOT, Offset(BOX / 2, BOX / 2))
                ChatSign.Ready -> line(TICK, color)
            }
        }
    }
}

private fun DrawScope.line(p: Path, color: Color) =
    drawPath(p, color, style = Stroke(LINE, cap = StrokeCap.Round))
