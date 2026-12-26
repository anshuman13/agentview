package no.pradhan.agentview.nativeapp.chat.buildpage.plan

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.Dp
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.chat.buildpage.BuildPage
import no.pradhan.agentview.nativeapp.chat.buildpage.DESKTOP_SHAPE
import no.pradhan.agentview.nativeapp.chat.buildpage.Dots
import no.pradhan.agentview.nativeapp.chat.buildpage.PageShot
import no.pradhan.agentview.nativeapp.chat.buildpage.Shot
import no.pradhan.agentview.nativeapp.chat.buildpage.ShotSize
import no.pradhan.agentview.nativeapp.net.PlanScreen

// The caption of a screen's picture. One that is not drawn yet shows the screen as it is.
internal fun Shot.name(s: PlanScreen) = if (isDrawing) s.name else "${s.name} today"

// A picture with its name. A tap on the dots shows the next of the `states` it is drawn in.
@Composable
internal fun ShotFigure(
    page: BuildPage,
    shot: Shot,
    size: ShotSize,
    caption: String,
    states: List<String> = emptyList(),
    muted: Boolean = false,
    onClick: (() -> Unit)?
) {
    val wide = if (shot.phone) size.phone else size.desktop
    val tap = onClick?.let { Modifier.clickable(onClickLabel = "Open", onClick = it) } ?: Modifier
    var at by rememberSaveable(shot.key) { mutableIntStateOf(0) }
    val now = if (at in states.indices) shot.copy(state = states[at]) else shot
    Column(Modifier.width(wide).then(tap)) {
        Frame(page, now, wide, size.tall, if (shot.phone) wide else size.tall * DESKTOP_SHAPE)
        if (states.size > 1) {
            val next = Modifier.clickable(onClickLabel = "Show the next state") { at = (at + 1) % states.size }
            Caption(caption, muted, next) {
                val said = "State ${at + 1} of ${states.size}"
                Dots(at, states.size, Modifier.clearAndSetSemantics { contentDescription = said })
            }
        } else {
            Caption(caption, muted)
        }
    }
}

@Composable
private fun Caption(text: String, muted: Boolean, modifier: Modifier = Modifier, dots: @Composable () -> Unit = {}) =
    Row(
        modifier.padding(vertical = Tokens.sp4),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            text,
            Modifier.weight(1f, fill = false),
            style = Type.footnote,
            color = if (muted) palette.fgMuted else palette.fg
        )
        dots()
    }

// The picture at the end of a task's row.
@Composable
internal fun ShotMini(page: BuildPage, shot: Shot) {
    val wide = Tokens.touch + Tokens.sp8
    Box(Modifier.clearAndSetSemantics {}) {
        Frame(page, shot, wide, Tokens.touch - Tokens.sp4, wide, small = true)
    }
}

// The top left of the picture, which is drawn as wide as `drawn`.
@Composable
private fun Frame(page: BuildPage, shot: Shot, wide: Dp, tall: Dp, drawn: Dp, small: Boolean = false) {
    val shape = RoundedCornerShape(if (small) Tokens.radius else Tokens.radiusLg)
    Box(Modifier.size(wide, tall).clip(shape).border(Tokens.hairline, palette.borderCard, shape)) {
        PageShot(
            page,
            shot,
            Modifier.wrapContentSize(Alignment.TopStart, unbounded = true).width(drawn),
            small = small,
            edge = false
        )
    }
}
