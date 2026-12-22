package no.pradhan.agentview.nativeapp.ui

import android.provider.Settings
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight

private const val PULSE_MIN_ALPHA = 0.6f
private const val PULSE_DURATIONS = 6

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
        BadgeTone.Running -> c.accentFill to c.onAccent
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

enum class DotState { Faint, Ok, Bad, Warn, Busy, Running, Unread, Idle, Agent }

fun dotWord(state: DotState): String? = when (state) {
    DotState.Faint -> "Not started"
    DotState.Ok -> "Done"
    DotState.Bad -> "Failed"
    DotState.Warn -> "Needs attention"
    DotState.Busy -> "Pending"
    DotState.Running -> "Running"
    DotState.Unread -> "Unread"
    DotState.Idle, DotState.Agent -> null
}

fun pulses(state: DotState, scale: Float) = (state == DotState.Busy || state == DotState.Running) && scale > 0f

// Status dot (web .dot): running and busy pulse.
@Composable
fun StatusDot(state: DotState, modifier: Modifier = Modifier, desc: String? = dotWord(state)) {
    val c = av
    val color = when (state) {
        DotState.Faint -> c.fgFaint
        DotState.Ok -> c.ok
        DotState.Bad -> c.err
        DotState.Warn -> c.warn
        DotState.Busy, DotState.Running -> c.accent
        DotState.Unread -> c.info
        DotState.Idle -> Color.Transparent
        DotState.Agent -> Color.Transparent
    }
    val resolver = LocalContext.current.contentResolver
    val scale = remember(resolver) { Settings.Global.getFloat(resolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) }
    val pulse = if (pulses(state, scale)) {
        val t = rememberInfiniteTransition(label = "dot")
        val spec = infiniteRepeatable<Float>(tween(Tokens.dur * PULSE_DURATIONS), RepeatMode.Reverse)
        t.animateFloat(1f, PULSE_MIN_ALPHA, spec, label = "pulse").value
    } else {
        1f
    }
    val ring = when (state) { DotState.Agent -> c.agent
        DotState.Idle -> c.fgFaint
        else -> null }
    val named = if (desc != null) Modifier.semantics { contentDescription = desc } else Modifier
    Box(
        modifier.then(
            named
        ).size(
            Tokens.dot
        ).alpha(
            pulse
        ).clip(
            CircleShape
        ).background(color).then(if (ring != null) Modifier.border(Tokens.stroke, ring, CircleShape) else Modifier)
    )
}

// The one state icon set for Sessions chats and builds.
enum class RowState(val label: String) {
    Needs("Needs you"),
    Failed("Failed"),
    Running("Running"),
    Done("Done"),
}

// One glyph per state in a 12dp box, as on web: an amber arc while working, an amber question mark when it needs a
// yes, a green dot for done and unread, a red dot for failed; idle (null) keeps the box empty.
@Composable
fun StateIcon(state: RowState?, modifier: Modifier = Modifier) {
    val named = if (state != null) Modifier.semantics { contentDescription = state.label } else Modifier
    Box(modifier.then(named).size(Tokens.stateIcon), contentAlignment = Alignment.Center) {
        when (state) {
            RowState.Running -> StateArc()
            RowState.Needs -> AvIcon("question", null, Tokens.stateIcon, tint = av.warn)
            RowState.Done, RowState.Failed -> Box(
                Modifier.size(Tokens.dot).clip(CircleShape).background(if (state == RowState.Done) av.ok else av.err)
            )
            null -> Unit
        }
    }
}

@Composable
private fun StateArc() {
    val color = av.warn
    val resolver = LocalContext.current.contentResolver
    val scale = remember(resolver) { Settings.Global.getFloat(resolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) }
    val turn = if (scale > 0f) {
        val t = rememberInfiniteTransition(label = "arc")
        t.animateFloat(0f, FULL_TURN, infiniteRepeatable(tween(ARC_MS, easing = LinearEasing)), label = "turn").value
    } else {
        0f
    }
    Canvas(Modifier.size(Tokens.arc).rotate(turn)) {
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

@Composable
fun StateCount(n: Int, label: String, modifier: Modifier = Modifier) {
    if (n == 0) return
    Row(
        modifier.semantics(mergeDescendants = true) { contentDescription = label }
            .clip(RoundedCornerShape(Tokens.radiusPill)).background(av.warnContainer)
            .padding(horizontal = Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)
    ) {
        StateArc()
        Text("$n", style = Mono.copy(fontSize = Type.label.fontSize), color = av.fgMuted)
    }
}

private const val FULL_TURN = 360f
private const val ARC_START = 0f
private const val ARC_SWEEP = 270f
private const val ARC_MS = 900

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
