package no.pradhan.agentview.nativeapp.ui

import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Button as TileworkButton
import io.github.anshuman13.tilework.ButtonSize as TileworkSize
import io.github.anshuman13.tilework.ButtonVariant as TileworkVariant

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.ui.colors.AvColors

private const val DISABLED_ALPHA = 0.38f

// A ListRow that cannot be used now; leave its onClick out.
fun Modifier.disabledRow() = alpha(DISABLED_ALPHA).semantics { disabled() }
private const val OUTLINE_ALPHA = 0.2f

// While true the buttons are grey and take no press.
val LocalRests = compositionLocalOf { false }

internal const val REST_MS = 500L

@Composable
internal fun takesPress(enabled: Boolean = true) = enabled && !LocalRests.current

// A new card comes up where the last one was answered, and the second tap of a double tap must not answer it unread. So
// the buttons in it rest for a moment. of: what the card asks; when that changes they rest again.
@Composable
fun Rests(of: Any?, content: @Composable () -> Unit) {
    var rests by remember(of) { mutableStateOf(true) }
    LaunchedEffect(of) {
        delay(REST_MS)
        rests = false
    }
    CompositionLocalProvider(LocalRests provides (rests || LocalRests.current), content = content)
}

enum class ButtonVariant { Filled, Outlined, Raised, Danger, Plain }

// Slim is as high as Md with less around a smaller label, for three in a card.
enum class ButtonSize { Sm, Slim, Md, Lg }

// Tilework's button, with what Mekk adds: Raised is an outlined one that is lighter than what it is on, with a card's
// faint edge. opens: it says what is chosen and has the arrow down of a list to choose from.
@Composable
fun Button(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    variant: ButtonVariant = ButtonVariant.Outlined,
    size: ButtonSize = ButtonSize.Md,
    icon: String? = null,
    enabled: Boolean = true,
    fill: Boolean = false,
    opens: Boolean = false,
) {
    val takes = takesPress(enabled)
    val theirs = variant.tilework()
    val room = size.tilework()
    if (theirs == null || room == null || opens) {
        val wide = if (fill) modifier.fillMaxWidth() else modifier
        return OwnButton(text, onClick, wide, variant == ButtonVariant.Raised, size, takes, opens)
    }
    TileworkButton(text, onClick, modifier, theirs, room, icon, takes, fill)
}

private fun ButtonVariant.tilework() = when (this) {
    ButtonVariant.Filled -> TileworkVariant.Filled
    ButtonVariant.Outlined -> TileworkVariant.Outlined
    ButtonVariant.Danger -> TileworkVariant.Danger
    ButtonVariant.Plain -> TileworkVariant.Plain
    ButtonVariant.Raised -> null
}

private fun ButtonSize.tilework() = when (this) {
    ButtonSize.Sm -> TileworkSize.Sm
    ButtonSize.Md -> TileworkSize.Md
    ButtonSize.Lg -> TileworkSize.Lg
    ButtonSize.Slim -> null
}

@Composable
private fun OwnButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier,
    raised: Boolean,
    size: ButtonSize,
    takes: Boolean,
    opens: Boolean
) {
    val fg = if (takes) av.fg else av.fgMuted
    val bg = if (!takes) av.sunken else if (raised) av.raised else Color.Transparent
    val line = if (raised) av.borderCard else av.fg.copy(alpha = OUTLINE_ALPHA)
    val (h, pad, style) = when (size) {
        ButtonSize.Sm -> Triple(Tokens.controlSm, Tokens.sp8, Type.subheadline)
        ButtonSize.Slim -> Triple(Tokens.buttonMd, Tokens.sp4, Type.callout)
        ButtonSize.Md -> Triple(Tokens.buttonMd, Tokens.sp8, Type.body)
        ButtonSize.Lg -> Triple(Tokens.buttonLg, Tokens.sp12, Type.body)
    }
    Row(
        modifier.minimumInteractiveComponentSize().heightIn(min = h).clip(CircleShape).background(bg)
            .then(if (takes) Modifier.border(Tokens.hairline, line, CircleShape) else Modifier)
            .clickable(enabled = takes, role = Role.Button, onClick = onClick).padding(horizontal = pad),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4, Alignment.CenterHorizontally),
    ) {
        Text(text, style = style, color = fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (opens) AvIcon("chevron-down", null, Tokens.iconSm, tint = fg)
    }
}

// Tilework's icon by its name, or one of the few that only Mekk draws.
@Composable
fun AvIcon(
    name: String,
    desc: String? = null,
    size: Dp = Tokens.icon,
    modifier: Modifier = Modifier,
    tint: Color = LocalContentColor.current
) {
    val own = OwnIcons[name] ?: return TileworkIcon(name, desc, size, modifier, tint)
    Icon(own, desc, modifier.size(size), tint)
}

// Buttons side by side across the row, as wide as each other where their labels fit. Where they do not fit on one line,
// with large text, each has a line of its own.
@Composable
fun ButtonsAcross(modifier: Modifier = Modifier, content: @Composable () -> Unit) =
    Layout(content, modifier.fillMaxWidth()) { buttons, limits ->
        val gap = Tokens.sp4.roundToPx()
        val wide = acrossWidths(buttons.map { it.maxIntrinsicWidth(limits.maxHeight) }, limits.maxWidth, gap)
        val placed = buttons.mapIndexed { i, b -> b.measure(Constraints.fixedWidth(wide?.get(i) ?: limits.maxWidth)) }
        val gaps = gap * (placed.size - 1).coerceAtLeast(0)
        val tallest = placed.maxOfOrNull { it.height } ?: 0
        layout(limits.maxWidth, if (wide != null) tallest else placed.sumOf { it.height } + gaps) {
            var at = 0
            placed.forEach {
                if (wide != null) it.placeRelative(at, 0) else it.placeRelative(0, at)
                at += gap + if (wide != null) it.width else it.height
            }
        }
    }

// The width of each of them on a line of room, or null when they do not fit. need is what each label takes.
internal fun acrossWidths(need: List<Int>, room: Int, gap: Int): List<Int>? {
    var left = room - gap * (need.size - 1)
    if (need.sum() > left) return null
    val out = need.toMutableList()
    // The widest takes what it needs first, and the others share the rest.
    need.indices.sortedByDescending { need[it] }.forEachIndexed { done, i ->
        out[i] = maxOf(need[i], left / (need.size - done))
        left -= out[i]
    }
    return out
}

// What was read from typed words. close is what a tap on it takes off, and shows a cross.
@Composable
fun ReadChip(text: String, onClick: (() -> Unit)?, modifier: Modifier = Modifier, close: String? = null) = Row(
    modifier.minimumInteractiveComponentSize().heightIn(min = Tokens.size2xl).clip(CircleShape)
        .border(Tokens.hairline, av.border, CircleShape)
        .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
        .padding(horizontal = Tokens.sp6),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    Text(text, style = Type.subheadline, color = av.fg)
    if (close != null) AvIcon("close", close, Tokens.iconSm, tint = av.fgMuted)
}
