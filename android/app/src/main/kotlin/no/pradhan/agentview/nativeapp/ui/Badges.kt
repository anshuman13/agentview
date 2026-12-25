package no.pradhan.agentview.nativeapp.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Matrix
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.preferredFrameRate
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight

private const val PULSE_MIN_ALPHA = 0.6f

enum class Status { Neutral, Ok, Warn, Err, Run, Agent, Info }

@Composable
fun Status.color(): Color = when (this) {
    Status.Neutral -> av.fgMuted
    Status.Ok -> av.ok
    Status.Warn -> av.warn
    Status.Err -> av.err
    Status.Run, Status.Agent -> av.agent
    Status.Info -> av.info
}

@Composable
fun Status.container(): Color = when (this) {
    Status.Neutral -> av.sunken
    Status.Ok -> av.okContainer
    Status.Warn -> av.warnContainer
    Status.Err -> av.errContainer
    Status.Run, Status.Agent -> av.agentContainer
    Status.Info -> av.infoContainer
}

@Composable
fun Status.onContainer(): Color = when (this) {
    Status.Neutral -> av.fg
    Status.Ok -> av.onOkContainer
    Status.Warn -> av.onWarnContainer
    Status.Err -> av.onErrContainer
    Status.Run, Status.Agent -> av.onAgentContainer
    Status.Info -> av.onInfoContainer
}

// Static tag (web .chip with a status tone): the status container with its on-container text.
@Composable
fun Tag(text: String, status: Status = Status.Neutral, modifier: Modifier = Modifier) {
    Text(
        text,
        modifier.clip(
            RoundedCornerShape(Tokens.radiusSm)
        ).background(status.container()).padding(horizontal = Tokens.sp4),
        style = Type.footnote.copy(lineHeight = Tokens.lineSm),
        color = status.onContainer(),
        maxLines = 1,
    )
}

enum class BadgeTone { Default, Quiet, Waiting, Done, Failed, New, Running }

// A row's trailing chevron in the same 48dp box as an IconBtn, so it lines up with the menus of the rows around it.
@Composable
fun Chevron(count: String? = null) {
    if (count != null) Text(count, style = Type.body, color = av.fgMuted)
    Box(rowEndShift().width(Tokens.touch), contentAlignment = Alignment.Center) {
        AvIcon("chevron-right", null, Tokens.iconSm, tint = av.fgMuted)
    }
}

// Badge (web Badge): a small pill with a count or a status word.
@Composable
fun Badge(text: String, tone: BadgeTone = BadgeTone.Default, modifier: Modifier = Modifier) {
    val c = av
    val (bg, fg) = when (tone) {
        BadgeTone.Default -> c.sunken to c.fg
        BadgeTone.Quiet -> c.sunken to c.fgMuted
        BadgeTone.Waiting -> c.warnContainer to c.onWarnContainer
        BadgeTone.Done -> c.okContainer to c.onOkContainer
        BadgeTone.Failed -> c.errContainer to c.onErrContainer
        BadgeTone.New -> c.infoContainer to c.onInfoContainer
        BadgeTone.Running -> c.agentContainer to c.onAgentContainer
    }
    Box(
        modifier.defaultMinSize(
            minWidth = Tokens.size2xs,
            minHeight = Tokens.size2xs
        ).clip(RoundedCornerShape(Tokens.radiusPill)).background(bg).padding(horizontal = Tokens.sp2),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text,
            style = Type.label.copy(fontWeight = FontWeight.SemiBold, lineHeight = Tokens.lineXs),
            color = fg,
            maxLines = 1
        )
    }
}

enum class DotState { Faint, Ok, Bad, Warn, Needs, Busy, Running, Unread, Idle, Agent }

fun dotWord(state: DotState): String? = when (state) {
    DotState.Faint -> "Not started"
    DotState.Ok -> "Done"
    DotState.Bad -> "Failed"
    DotState.Warn -> "Needs attention"
    DotState.Needs -> "Needs you"
    DotState.Busy -> "Pending"
    DotState.Running -> "Running"
    DotState.Unread -> "Unread"
    DotState.Idle, DotState.Agent -> null
}

// Status dot (web .dot): running and busy dim every other second.
@Composable
fun StatusDot(state: DotState, modifier: Modifier = Modifier, desc: String? = dotWord(state)) {
    val c = av
    val color = when (state) {
        DotState.Faint -> c.fgFaint
        DotState.Ok -> c.ok
        DotState.Bad -> c.err
        DotState.Warn -> c.warn
        DotState.Needs -> c.needsYou
        DotState.Busy, DotState.Running -> c.agent
        DotState.Unread -> c.info
        DotState.Idle -> Color.Transparent
        DotState.Agent -> Color.Transparent
    }
    val beat = rememberBeat(state == DotState.Busy || state == DotState.Running)
    val ring = when (state) { DotState.Agent -> c.agent
        DotState.Idle -> c.fgFaint
        else -> null }
    val named = if (desc != null) Modifier.semantics { contentDescription = desc } else Modifier
    Box(
        modifier.then(
            named
        ).size(
            Tokens.dot
        ).graphicsLayer { alpha = if (beat() % 2 == 0) 1f else PULSE_MIN_ALPHA }.clip(
            CircleShape
        ).background(color).then(if (ring != null) Modifier.border(Tokens.stroke, ring, CircleShape) else Modifier)
    )
}

// The one state icon set for Sessions chats and builds.
enum class RowState(val label: String) {
    Needs("Needs you"),
    Later("Later"),
    Failed("Failed"),
    Running("Running"),
    Done("Done"),
}

// One glyph per state in a 12dp box, as on web: an arc in the agent colour while working, a yellow question mark when
// it needs a yes, a green dot for done and unread, a red dot for failed; idle (null) keeps the box empty.
@Composable
fun StateIcon(state: RowState?, modifier: Modifier = Modifier) {
    val named = if (state != null) Modifier.semantics { contentDescription = state.label } else Modifier
    Box(modifier.then(named).size(Tokens.stateIcon), contentAlignment = Alignment.Center) {
        when (state) {
            RowState.Running -> WorkArc()
            RowState.Needs -> AvIcon("question", null, Tokens.stateIcon, tint = av.needsYou)
            RowState.Done, RowState.Failed -> Box(
                Modifier.size(Tokens.dot).clip(CircleShape).background(if (state == RowState.Done) av.ok else av.err)
            )
            RowState.Later, null -> Unit
        }
    }
}

// Work going on, for as long as it takes: an open ring that turns. Only its layer moves, at a low frame rate where the
// screen has one, and not at all out of sight.
@Composable
fun WorkArc(modifier: Modifier = Modifier, color: Color = av.agent) {
    val turn = if (motionOff()) {
        Modifier
    } else {
        val angle = rememberInfiniteTransition(label = "work").animateFloat(
            0f,
            FULL_TURN,
            infiniteRepeatable(tween(ARC_TURN_MS, easing = LinearEasing)),
            label = "turn"
        )
        Modifier.preferredFrameRate(ARC_FRAME_RATE).graphicsLayer { rotationZ = angle.value }
    }
    Canvas(modifier.size(Tokens.arc).then(turn)) {
        val w = Tokens.stroke.toPx()
        drawArc(
            color,
            ARC_START,
            ARC_SWEEP,
            false,
            topLeft = Offset(w / 2, w / 2),
            size = Size(size.width - w, size.height - w),
            style = Stroke(w)
        )
    }
}

private const val FULL_TURN = 360f
private const val ARC_START = 0f
private const val ARC_SWEEP = 270f
private const val ARC_TURN_MS = 1_200
private const val ARC_FRAME_RATE = 30f

// A small ring filled to `pct` with the number inside, for one share a header shows (the context used).
@Composable
fun PercentRing(pct: Int, color: Color, modifier: Modifier = Modifier) {
    val track = av.border
    Box(modifier.size(Tokens.controlSm), contentAlignment = Alignment.Center) {
        Canvas(Modifier.matchParentSize()) {
            val w = Tokens.strokeBold.toPx()
            val box = Size(size.width - w, size.height - w)
            val at = Offset(w / 2, w / 2)
            drawArc(track, RING_TOP, FULL_TURN, false, at, box, style = Stroke(w))
            drawArc(color, RING_TOP, FULL_TURN * pct / FULL_PCT, false, at, box, style = Stroke(w))
        }
        Text("$pct", Modifier.clearAndSetSemantics {}, style = Type.label, color = av.fgMuted)
    }
}

private const val RING_TOP = -90f
private const val FULL_PCT = 100

// How far a task is: loose while nobody shaped it, waiting to start, half done and done.
enum class Stage { Loose, Waiting, Half, Asks, Out, Done }

private const val MARK_BOX = 16f
private const val MARK_RING = 6f
private const val MARK_DISC = 6.8f
private const val MARK_HALF = 3.5f
private const val MARK_LINE = 1.6f
private const val MARK_DASH = 1.4f
private const val MARK_GAP = 1.74f
private const val MARK_TICK = "M5 8.2l2.1 2.1L11 6.2"
private const val MARK_MINUS = "M5.8 8h4.4"
private const val MARK_ASKS = "M6.3 6.3a1.75 1.75 0 1 1 2.5 1.6c-.5.25-.8.6-.8 1.1M8 10.9h.01"
private const val QUARTER = 90f

// The status of a Board task as one round mark, drawn on a 16 x 16 box: dots, a ring, a half disc and a tick.
@Composable
fun StageMark(stage: Stage, modifier: Modifier = Modifier, desc: String? = null) {
    val c = av
    val said = if (desc == null) Modifier else Modifier.semantics { contentDescription = desc }
    Canvas(modifier.size(Tokens.icon).then(said)) {
        val k = size.minDimension / MARK_BOX
        val color = when (stage) {
            Stage.Half, Stage.Asks -> c.needsYou
            Stage.Done -> c.ok
            else -> c.fgMuted
        }
        if (stage == Stage.Done) {
            drawCircle(color, MARK_DISC * k)
            val tick = PathParser().parsePathString(MARK_TICK).toPath()
            tick.transform(Matrix().apply { scale(k, k) })
            drawPath(tick, c.bg, style = Stroke(MARK_LINE * k))
            return@Canvas
        }
        val dots = floatArrayOf(MARK_DASH * k, MARK_GAP * k)
        val dash = if (stage == Stage.Loose) PathEffect.dashPathEffect(dots) else null
        drawCircle(color, MARK_RING * k, style = Stroke(MARK_LINE * k, pathEffect = dash))
        sign(stage, color)
        if (stage == Stage.Half) {
            val r = MARK_HALF * k
            drawArc(color, -QUARTER, QUARTER * 2, true, center - Offset(r, r), Size(r * 2, r * 2))
        }
    }
}

// The sign inside a mark: a question for what asks, a line for what was not built.
private fun DrawScope.sign(stage: Stage, color: Color) {
    val d = when (stage) {
        Stage.Asks -> MARK_ASKS
        Stage.Out -> MARK_MINUS
        else -> return
    }
    val k = size.minDimension / MARK_BOX
    val path = PathParser().parsePathString(d).toPath().apply { transform(Matrix().apply { scale(k, k) }) }
    drawPath(path, color, style = Stroke(MARK_DASH * k, cap = StrokeCap.Round))
}

private const val HEX_LINE = "M8 1.8l5.4 3.1v6.2L8 14.2l-5.4-3.1V4.9z"
private const val HEX_FULL = "M8 1.2l5.9 3.4v6.8L8 14.8l-5.9-3.4V4.6z"
private const val HEX_STROKE = 1.5f
private const val HEX_PIE = 3.4f

// A pie of a quarter, a half or three quarters: a mark this small shows no more steps.
private const val TO_QUARTER = 37
private const val TO_HALF = 62
private const val MOST = 3

private fun pieOf(percent: Int) = when {
    percent == 0 -> 0
    percent <= TO_QUARTER -> 1
    percent <= TO_HALF -> 2
    else -> MOST
}

// How far a project is, as a hexagon that fills. Grey before it starts, then the colours of a task's mark.
@Composable
fun ProjectMark(stage: Stage, modifier: Modifier = Modifier, percent: Int = 0) {
    val c = av
    Canvas(modifier.size(Tokens.icon).clearAndSetSemantics {}) {
        val k = size.minDimension / MARK_BOX
        fun path(d: String) = PathParser().parsePathString(d).toPath().apply {
            transform(Matrix().apply { scale(k, k) })
        }
        if (stage == Stage.Done) {
            drawPath(path(HEX_FULL), c.ok)
            drawPath(path(MARK_TICK), c.bg, style = Stroke(MARK_LINE * k))
            return@Canvas
        }
        val color = if (stage == Stage.Half || stage == Stage.Asks) c.needsYou else c.fgMuted
        drawPath(path(HEX_LINE), color, style = Stroke(HEX_STROKE * k))
        sign(stage, color)
        val r = HEX_PIE * k
        drawArc(color, -QUARTER, QUARTER * pieOf(percent), true, center - Offset(r, r), Size(r * 2, r * 2))
    }
}

// What a chat does, told by its shape and not only by its colour. A quiet chat has none.
enum class ChatSign(val label: String) {
    NeedsYou("Needs you"),
    Working("Working"),
    Stopped("Stopped"),
    NewReply("New reply"),
    Ready("Ready"),

    // It ended without a result.
    Ended("Stopped")
}

@Composable
private fun ChatSign.color() = when (this) {
    ChatSign.NeedsYou, ChatSign.Working -> av.needsYou
    ChatSign.Stopped -> av.err
    ChatSign.NewReply -> av.fg
    ChatSign.Ready -> av.ok
    ChatSign.Ended -> av.fgMuted
}

private fun signPath(d: String): Path = PathParser().parsePathString(d).toPath()

// Drawn on a square of 16.
private const val BOX = 16f
private const val LINE = 1.5f
private const val RING = 6.2f
private const val DOT = 2.6f
private val QUESTION = signPath("M6.2 6.5a1.85 1.85 0 1 1 2.6 1.7c-.5 .25-.8 .5-.8 1.1M8 10.7v.9")
private val ARC = signPath("M8 1.8a6.2 6.2 0 1 1-5.4 3.1")
private val CROSS = signPath("m5.9 5.9 4.2 4.2M10.1 5.9l-4.2 4.2")
private val TICK = signPath("m5.3 8.2 1.9 1.9 3.6-3.9")

@Composable
fun SignIcon(sign: ChatSign, modifier: Modifier = Modifier, label: String = sign.label) {
    val color = sign.color()
    val named = modifier.semantics { contentDescription = label }.size(Tokens.icon)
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
                ChatSign.Ended -> {}
            }
        }
    }
}

private fun DrawScope.line(p: Path, color: Color) =
    drawPath(p, color, style = Stroke(LINE, cap = StrokeCap.Round))
