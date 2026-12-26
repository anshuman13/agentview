package no.pradhan.agentview.nativeapp.ui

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
import no.pradhan.agentview.nativeapp.R
import no.pradhan.agentview.nativeapp.ui.colors.AvColors

private const val DISABLED_ALPHA = 0.38f

// A ListRow that cannot be used now; leave its onClick out.
fun Modifier.disabledRow() = alpha(DISABLED_ALPHA).semantics { disabled() }
private const val OUTLINE_ALPHA = 0.2f

// Line icons are drawn on a 20 unit grid with their ink inside 2.75 to 17.25. Drawing the middle 18 units across the
// box gives them the same visible size as a codicon glyph of the same box size.
private const val ICON_VIEW = 18f
private const val ICON_INSET = 1f
private const val DASH_STROKES = 3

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

// Button: a pill, filled with ink for the one action the user most likely wants and outlined in the text colour for
// every other. Raised is an outlined one that is lighter than what it is on, with a card's faint edge. Danger is
// outlined with its label in red, and Plain is only its text in grey, beside another one. opens: it says what is chosen
// and has the arrow down of a list to choose from.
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
    val grey = greyed(takes, variant)
    val (bg, fg) = if (grey) av.sunken to av.fgMuted else buttonColors(variant, av)
    val (h, pad, style) = when (size) {
        ButtonSize.Sm -> Triple(Tokens.controlSm, Tokens.sp8, Type.subheadline)
        ButtonSize.Slim -> Triple(Tokens.buttonMd, Tokens.sp4, Type.callout)
        ButtonSize.Md -> Triple(Tokens.buttonMd, Tokens.sp8, Type.body)
        ButtonSize.Lg -> Triple(Tokens.buttonLg, Tokens.sp12, Type.body)
    }
    val gap = if (size == ButtonSize.Sm) Tokens.sp2 else Tokens.sp4
    val shape = RoundedCornerShape(Tokens.radiusPill)
    Row(
        modifier.minimumInteractiveComponentSize().then(
            if (fill) Modifier.fillMaxWidth() else Modifier
        ).heightIn(
            min = h
        ).then(paled(takes || grey)).clip(shape).background(bg).then(outline(variant.takeIf { !grey }, shape))
            .clickable(enabled = takes, onClick = onClick).padding(horizontal = pad),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(gap, Alignment.CenterHorizontally),
    ) {
        if (icon != null) AvIcon(icon, null, Tokens.iconSm, tint = fg)
        Text(text, style = style, color = fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (opens) AvIcon("chevron-down", null, Tokens.iconSm, tint = fg)
    }
}

// Off, a button is plain grey whatever it does. Plain has no ground, so it is only paler.
private fun greyed(enabled: Boolean, variant: ButtonVariant) = !enabled && variant != ButtonVariant.Plain

private fun paled(full: Boolean) = if (full) Modifier else Modifier.alpha(DISABLED_ALPHA)

// The ground and the text.
private fun buttonColors(variant: ButtonVariant, c: AvColors) = when (variant) {
    ButtonVariant.Filled -> c.primary to c.onPrimary
    ButtonVariant.Outlined -> Color.Transparent to c.fg
    ButtonVariant.Raised -> c.raised to c.fg
    ButtonVariant.Plain -> Color.Transparent to c.fgMuted
    ButtonVariant.Danger -> Color.Transparent to c.err
}

@Composable
private fun outline(variant: ButtonVariant?, shape: Shape): Modifier = when (variant) {
    null, ButtonVariant.Filled, ButtonVariant.Plain -> Modifier
    ButtonVariant.Raised -> Modifier.border(Tokens.hairline, av.borderCard, shape)
    else -> Modifier.border(Tokens.hairline, av.fg.copy(alpha = OUTLINE_ALPHA), shape)
}

// A codicon glyph (web Icon): drawn from the bundled font at a fixed size that ignores the font scale.
@Composable
fun AvIcon(
    name: String,
    desc: String? = null,
    size: Dp = Tokens.icon,
    modifier: Modifier = Modifier,
    tint: Color = LocalContentColor.current
) {
    Codicons.lines[name]?.let { (d, fill) -> return LineIcon(d, fill, desc, size, modifier, tint) }
    val code = Codicons.codepoints[name] ?: return
    val px = with(LocalDensity.current) { size.toSp() }
    Box(
        modifier.size(
            size
        ).then(
            if (desc != null) Modifier.semantics { contentDescription = desc } else Modifier.clearAndSetSemantics {}
        ),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            String(Character.toChars(code)),
            style = TextStyle(fontFamily = CodiconFont, fontSize = px, lineHeight = px, color = tint),
            maxLines = 1,
            softWrap = false
        )
    }
}

private val CodiconFont = FontFamily(Font(R.font.codicon))

// A thin outline glyph from shared/text/lineIcons.ts (Claude Code's icons): path data in a 20 x 20 box, stroked 1.5 dp.
@Composable
private fun LineIcon(d: String, fill: Boolean, desc: String?, size: Dp, modifier: Modifier, tint: Color) {
    val path = remember(d) { PathParser().parsePathString(d).toPath() }
    val stroke = with(LocalDensity.current) { 1.5.dp.toPx() }
    Canvas(
        modifier.size(
            size
        ).then(if (desc != null) Modifier.semantics { contentDescription = desc } else Modifier.clearAndSetSemantics {})
    ) {
        val k = this.size.minDimension / ICON_VIEW
        scale(k, pivot = Offset.Zero) {
            translate(-ICON_INSET, -ICON_INSET) {
                if (fill) {
                    drawPath(path, tint)
                } else {
                    drawPath(
                        path,
                        tint,
                        style = Stroke(width = stroke / k, cap = StrokeCap.Round, join = StrokeJoin.Round)
                    )
                }
            }
        }
    }
}

// Two or three buttons side by side at the page's edges; each takes Modifier.weight(1f).
@Composable
fun ButtonRow(modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) = Row(
    modifier.fillMaxWidth().padding(horizontal = if (LocalSheetPadded.current) 0.dp else Tokens.listPad),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically,
    content = content
)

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

// Icon button (web IconButton): a muted glyph with a touch-sized target, in the text colour when on.
@Composable
fun IconBtn(
    icon: String,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    on: Boolean = false,
    enabled: Boolean = true,
    tint: Color? = null,
    iconSize: Dp = Tokens.iconLg
) {
    Box(
        modifier.then(rowEndShift()).size(
            Tokens.touch
        ).clickable(
            interactionSource = remember { MutableInteractionSource() },
            indication = ripple(bounded = false, radius = Tokens.controlMd / 2),
            enabled = enabled,
            onClickLabel = label,
            onClick = onClick
        ).alpha(if (enabled) 1f else DISABLED_ALPHA),
        contentAlignment = Alignment.Center,
    ) { AvIcon(icon, label, iconSize, tint = tint ?: if (on) av.fg else av.fgMuted) }
}

enum class ChipTone { Default, Work, Personal }

// Chip (web Chip): quiet by default, neutral selected fill when on, red when late, warn-coloured when warn,
// dashed-quiet for an unset value. A profile tone adds a leading dot.
@Composable
fun Chip(
    text: String,
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
    on: Boolean = false,
    late: Boolean = false,
    warn: Boolean = false,
    tone: ChipTone = ChipTone.Default,
    quiet: Boolean = false,
    icon: String? = null,
    trailingIcon: String? = null,
    trailingLabel: String? = null,
) {
    val c = av
    val fg = when {
        late -> c.err
        warn -> c.warn
        on -> c.fg
        else -> c.fgMuted
    }
    val bg = if (on) c.selected else Color.Transparent
    val dot = when (tone) { ChipTone.Work -> c.work
        ChipTone.Personal -> c.personal
        ChipTone.Default -> null }
    val shape = RoundedCornerShape(Tokens.radius)
    val outline = when {
        quiet -> Modifier.dashedBorder(Tokens.hairline, c.borderStrong, Tokens.radius)
        !on -> Modifier.border(Tokens.hairline, c.border, shape)
        else -> Modifier
    }
    Row(
        modifier.minimumInteractiveComponentSize().height(Tokens.size2xl).widthIn(min = Tokens.touch)
            .clip(shape).background(bg).then(outline)
            .then(
                if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier
            ).padding(horizontal = Tokens.sp6),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4, Alignment.CenterHorizontally),
    ) {
        if (dot != null) Box(Modifier.size(Tokens.dot).clip(CircleShape).background(dot))
        if (icon != null) AvIcon(icon, null, Tokens.iconSm, tint = fg)
        Text(text, style = Type.callout, color = fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (trailingIcon != null) AvIcon(trailingIcon, trailingLabel, Tokens.iconSm, tint = fg)
    }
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

@Composable
fun ChipRow(modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) {
    val scroll = rememberScrollState()
    Row(
        modifier.fillMaxWidth().edgeFade(scroll).horizontalScroll(scroll).padding(
            horizontal = Tokens.listPad,
            vertical = Tokens.sp4
        ),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically,
        content = content
    )
}

fun Modifier.dashedBorder(width: Dp, color: Color, radius: Dp) = drawBehind {
    val w = width.toPx()
    val r = radius.toPx()
    drawRoundRect(
        color,
        Offset(w / 2, w / 2),
        Size(size.width - w, size.height - w),
        CornerRadius(r, r),
        Stroke(w, pathEffect = PathEffect.dashPathEffect(floatArrayOf(w * DASH_STROKES, w * DASH_STROKES)))
    )
}

// Floating add button : primary circle with a medium shadow.
@Composable
fun Fab(icon: String, label: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    androidx.compose.material3.Surface(
        onClick,
        modifier.size(Tokens.fab),
        shape = CircleShape,
        color = av.primary,
        contentColor = av.onPrimary,
        shadowElevation = Tokens.shadowMd
    ) {
        Box(contentAlignment = Alignment.Center) { AvIcon(icon, label, Tokens.iconXl) }
    }
}

// A switch row (ListRow toggle): the whole row toggles and reads title, meta and state as one item; the switch only
// shows it, unless the row has a tap of its own.
class Toggle(val checked: Boolean, val enabled: Boolean = true, val onChange: (Boolean) -> Unit)
