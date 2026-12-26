package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.ProvideTextStyle
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.FirstBaseline
import androidx.compose.ui.layout.LastBaseline
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupProperties
import no.pradhan.agentview.nativeapp.ui.colors.AvColors
import kotlin.math.roundToInt

private const val CODE_FONT_MIN = 11
private const val CODE_FONT_MAX = 16
private const val CODE_FONT_DEFAULT = 13
private const val OPEN_ROTATION = 90f
private const val TITLE_LINES = 2
private const val PAGE_THIRD = 3

// The shared components, one per web primitive. Screens build only from
// these and the tokens.

// Code font size from Settings > Appearance, in web px (11 to 16, default 13, which is 14 sp here).
val CODE_FONT_SIZES = (CODE_FONT_MIN..CODE_FONT_MAX).toList()
var codeFontSize by mutableIntStateOf(CODE_FONT_DEFAULT)

// Wrap long lines in code, from the same page: code blocks and diffs wrap instead of scrolling sideways.
var codeWrap by mutableStateOf(false)
val Mono: TextStyle get() = TextStyle(
    fontFamily = MonoFont,
    fontSize = (codeFontSize + 1).sp,
    lineHeight = (codeFontSize + 7).sp
)

// Centres the text's first line in a band of this height; more lines go below it.
private fun Modifier.firstLineIn(band: Dp) = layout { measurable, constraints ->
    val text = measurable.measure(constraints)
    val line = text.height - (text[LastBaseline] - text[FirstBaseline])
    val top = ((band.roundToPx() - line) / 2f).roundToInt().coerceAtLeast(0)
    layout(text.width, text.height + top) { text.place(0, top) }
}

@Composable
private fun TitleLines(
    title: String,
    trailing: String?,
    cutTrailing: Boolean,
    subtitle: (@Composable () -> Unit)?,
    first: Dp,
    modifier: Modifier = Modifier
) {
    Column(modifier) {
        Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
            OneLine(
                title,
                (if (cutTrailing) Modifier else Modifier.weight(1f, fill = false)).firstLineIn(first),
                style = Type.title,
                lines = TITLE_LINES
            )
            if (trailing != null && cutTrailing) {
                val place = Modifier.weight(1f, fill = false).firstLineIn(first)
                OneLine(trailing, place, style = Type.subheadline, color = av.fgMuted)
            } else if (trailing != null) {
                Text(trailing, Modifier.firstLineIn(first), style = Type.subheadline, color = av.fgMuted)
            }
        }
        if (subtitle != null) {
            CompositionLocalProvider(LocalContentColor provides av.fgMuted) {
                ProvideTextStyle(Type.subheadline, subtitle)
            }
        }
    }
}

// What waits behind the menu, shown as a dot on every page's menu button; null when nothing does.
val LocalMenuDot = staticCompositionLocalOf<String?> { null }

@Composable
private fun MenuBtn(onClick: () -> Unit) = Box {
    val dot = LocalMenuDot.current
    IconBtn("menu", "Menu", onClick)
    if (dot != null) {
        StatusDot(DotState.Warn, Modifier.align(Alignment.TopEnd).padding(top = Tokens.sp4, end = Tokens.sp4), dot)
    }
}

// The buttons and the title's first line share a centre, so a title of two lines grows downwards and starts where every
// other title does. With cutTrailing, trailing is cut when both do not fit, instead of the title.
@Composable
fun PageHeader(
    title: String,
    onBack: (() -> Unit)? = null,
    subtitle: (@Composable () -> Unit)? = null,
    onMenu: (() -> Unit)? = null,
    trailing: String? = null,
    cutTrailing: Boolean = false,
    actions: @Composable RowScope.() -> Unit = {
    }
) {
    val line = with(LocalDensity.current) { Type.title.lineHeight.toDp() }
    val first = maxOf(Tokens.tabbarH - Tokens.sp2 * 2, line)
    val lead = onBack != null || onMenu != null
    Row(
        Modifier.fillMaxWidth().padding(
            start = if (lead) Tokens.sp2 else Tokens.listPad,
            top = Tokens.sp2,
            end = Tokens.sp2,
            bottom = Tokens.sp2
        )
    ) {
        Row(Modifier.height(first), verticalAlignment = Alignment.CenterVertically) {
            if (onBack != null) {
                IconBtn("arrow-left", "Back", onBack)
            } else if (onMenu != null) {
                MenuBtn(onMenu)
            }
        }
        TitleLines(
            title,
            trailing,
            cutTrailing,
            subtitle,
            first,
            Modifier.weight(1f).padding(start = if (lead) Tokens.sp2 else 0.dp, end = Tokens.sp2)
        )
        Row(
            Modifier.height(first),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp2),
            content = actions
        )
    }
}

@Composable
fun PageBody(content: @Composable () -> Unit) {
    Box(Modifier.fillMaxSize().background(av.bg)) { content() }
}

// True inside a padded Sheet, whose content already sits 16dp in: a SectionHeader there starts and ends at that edge,
// with the field labels, instead of adding the list inset again.
val LocalSheetPadded = staticCompositionLocalOf { false }

@Composable
private fun HeaderLead(open: Boolean?, icon: String?, color: Color) {
    if (open != null) {
        AvIcon("chevron-right", null, Tokens.icon, Modifier.rotate(if (open) OPEN_ROTATION else 0f), tint = color)
    }
    if (icon != null) AvIcon(icon, null, Tokens.icon, tint = av.fgMuted)
}

// Section header (web Section): muted label, a quiet count badge, a chevron when it folds, actions at the end.
@Composable
fun SectionHeader(
    label: String,
    count: String? = null,
    open: Boolean? = null,
    onToggle: (() -> Unit)? = null,
    color: Color = av.fgMuted,
    caps: Boolean = false,
    icon: String? = null,
    action: (@Composable RowScope.() -> Unit)? = null
) {
    val inset = if (LocalSheetPadded.current) 0.dp else Tokens.listPad
    Row(
        Modifier.fillMaxWidth().padding(top = Tokens.sp4, end = inset),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        Row(
            Modifier.weight(
                1f
            ).heightIn(
                min = Tokens.touchMd
            ).then(
                if (onToggle != null) Modifier.clickable(onClick = onToggle) else Modifier
            ).padding(start = inset, end = Tokens.listPad, top = Tokens.sp4, bottom = Tokens.sp4),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
        ) {
            HeaderLead(if (onToggle != null) open == true else null, icon, color)
            Text(
                if (caps) label.uppercase() else label,
                style = if (caps) Type.label else Type.callout,
                color = if (icon != null) av.fg else color,
                modifier = Modifier.weight(1f, fill = false)
            )
            if (count != null) Badge(count, BadgeTone.Quiet)
        }
        if (action != null) CompositionLocalProvider(LocalContentColor provides av.fgMuted) { action() }
    }
}

// True on pages whose Groups sit flat on the page surface (web .ov-page), such as Mordin and Tasks.
val LocalFlatGroups = staticCompositionLocalOf { false }

// The fill a row paints under itself (swipe rows need one): the card fill inside a Group card, else the page.
val LocalRowFill = staticCompositionLocalOf<Color?> { null }

@Composable
fun rowFill(): Color = LocalRowFill.current ?: av.bg

// Inset grouped list card (web .ui-group); a plain column under LocalFlatGroups.
@Composable
fun Group(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    if (LocalFlatGroups.current) {
        Column(modifier.padding(bottom = Tokens.sp8).fillMaxWidth(), content = content)
        return
    }
    val shape = RoundedCornerShape(Tokens.radiusLg)
    CompositionLocalProvider(LocalRowFill provides av.groupCard) {
        Column(
            modifier.padding(
                start = Tokens.listPad,
                end = Tokens.listPad,
                bottom = Tokens.sp8
            ).fillMaxWidth().clip(shape).background(av.groupCard),
            content = content
        )
    }
}

private val CUT = Modifier.drawWithContent { clipRect { this@drawWithContent.drawContent() } }

@Composable
fun Modifier.groupSlice(first: Boolean, last: Boolean): Modifier {
    if (LocalFlatGroups.current) return padding(bottom = if (last) Tokens.sp8 else 0.dp).fillMaxWidth()
    val top = if (first) Tokens.radiusLg else 0.dp
    val bottom = if (last) Tokens.radiusLg else 0.dp
    // Only the ends need the rounded clip, which costs a layer; the rows between clip a swiped row while drawing.
    val cut = if (first || last) Modifier.clip(RoundedCornerShape(top, top, bottom, bottom)) else CUT
    return padding(
        start = Tokens.listPad,
        end = Tokens.listPad,
        bottom = if (last) Tokens.sp8 else 0.dp
    ).fillMaxWidth().then(cut).background(av.groupCard)
}

fun <T> LazyListScope.lazyGroup(rows: List<T>, key: (T) -> Any, lead: Boolean = false, row: @Composable (T) -> Unit) {
    itemsIndexed(rows, key = { _, r -> key(r) }) { i, r ->
        Column(Modifier.groupSlice(i == 0, i == rows.lastIndex)) {
            if (i > 0) Hairline(lead)
            row(r)
        }
    }
}

@Composable
fun ShowAll(n: Int, onClick: () -> Unit, modifier: Modifier = Modifier, start: Dp = Tokens.listPad) =
    MoreRow("Show all $n", onClick, modifier, start)

@Composable
fun Hairline(lead: Boolean = false) = HorizontalDivider(
    Modifier.padding(start = Tokens.listPad + if (lead) Tokens.leadWidth + Tokens.sp8 else 0.dp),
    color = av.border,
    thickness = Tokens.hairline
)

@Composable
fun ChoiceRow(
    title: CharSequence,
    meta: CharSequence? = null,
    checked: Boolean,
    leading: (@Composable () -> Unit)? = null,
    onClick: (() -> Unit)?
) =
    ListRow(
        title,
        meta,
        leading = leading,
        onClick = onClick,
        trailing = if (checked) {
            { AvIcon("check", "Selected", Tokens.icon, tint = av.fg) }
        } else {
            null
        }
    )

@Composable
fun SwipeLabel(
    background: Color,
    icon: String? = null,
    text: String = "",
    tint: Color = Color.Unspecified,
    start: Boolean = false
) {
    Box(
        Modifier.fillMaxSize().background(background).padding(horizontal = Tokens.sp8),
        contentAlignment = if (start) Alignment.CenterStart else Alignment.CenterEnd
    ) {
        if (icon != null) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (start) {
                    AvIcon(icon, null, Tokens.icon, tint = tint)
                    Text("  $text", color = tint, style = Type.callout)
                } else {
                    Text("$text  ", color = tint, style = Type.callout)
                    AvIcon(icon, null, Tokens.icon, tint = tint)
                }
            }
        }
    }
}

// How many lines a task, chat, meeting or pull request title gets in a list; a tap opens it with the full title.
const val ROW_TITLE_LINES = 2

// List row (web Row): leading slot, a title and a meta line that wrap, a fixed-width state slot, trailing content and
// a More menu. Text centres in the row's minimum height; once it wraps the row grows and the slots stay in that first
// band. oneLine keeps title and meta to one line each through OneLine (file paths in tree rows); clamp cuts the
// title only where a tap on the row shows it all (wiki claims; tasks, chats and meetings at ROW_TITLE_LINES).
// The state slot is at least rowStateW wide and grows to fit its state; a row without a state gives the text the full
// width. fitState drops the minimum. dense keeps a row with a meta line at the height of a one-line row (tasks).
// A long press opens the menu unless onLongClick is set. With toggle the whole row is a switch with the Switch at its
// end; TalkBack reads it as one item. With onClick too, only the Switch toggles.
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ListRow(
    title: CharSequence,
    meta: CharSequence? = null,
    leading: (@Composable () -> Unit)? = null,
    leadMin: Dp = Tokens.leadWidth,
    state: (@Composable RowScope.() -> Unit)? = null,
    stateSlot: Boolean = state != null,
    fitState: Boolean = false,
    trailing: (@Composable RowScope.() -> Unit)? = null,
    menu: (@Composable ColumnScope.(dismiss: () -> Unit) -> Unit)? = null,
    oneLine: Boolean = false,
    clamp: Int = Int.MAX_VALUE,
    below: (@Composable RowScope.() -> Unit)? = null,
    strike: Boolean = false,
    muted: Boolean = false,
    selected: Boolean = false,
    compact: Boolean = false,
    dense: Boolean = false,
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    onLongClick: (() -> Unit)? = null,
    toggle: Toggle? = null,
) {
    val menuOpen = remember { mutableStateOf(false) }
    val longClick = onLongClick ?: menu?.let { { menuOpen.value = true } }
    val click = when {
        toggle != null && onClick == null -> Modifier.toggleable(
            toggle.checked,
            enabled = toggle.enabled,
            role = Role.Switch,
            onValueChange = toggle.onChange
        )
        onClick != null || longClick != null -> Modifier.combinedClickable(onClick = {
            onClick?.invoke()
        }, onLongClick = longClick)
        else -> Modifier
    }
    val merge = if (onClick == null) Modifier.semantics(mergeDescendants = true) {} else Modifier
    val minH = if (compact) 44.dp else if (dense || meta.isNullOrEmpty()) Tokens.rowOne else Tokens.rowTwo
    val pad = if (compact || dense) Tokens.sp2 else Tokens.sp6
    // The band a one-line row fills. Short text centres the row as before; once the title or meta wraps, the row
    // aligns to its top and the slots stay centred in this first band.
    val band = Modifier.heightIn(min = minH - pad * 2)
    var titleLines by remember { mutableIntStateOf(1) }
    var metaLines by remember { mutableIntStateOf(1) }
    val wrapped = titleLines > 1 || metaLines > 1
    Row(
        modifier.fillMaxWidth().background(
            if (selected) av.selected else Color.Transparent
        ).heightIn(min = minH).then(click).then(merge)
            .padding(start = Tokens.listPad, end = Tokens.listPad, top = pad, bottom = pad),
        verticalAlignment = if (wrapped) Alignment.Top else Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp8),
    ) {
        if (leading != null) {
            Box(band.widthIn(min = leadMin), contentAlignment = Alignment.Center) {
                CompositionLocalProvider(LocalContentColor provides av.fgMuted) { leading() }
            }
        }
        Column(band.weight(1f), verticalArrangement = Arrangement.Center) {
            val color = if (strike || muted) av.fgMuted else av.fg
            val deco = if (strike) TextDecoration.LineThrough else null
            val metaColor = if (selected) av.fgMutedSelected else av.metaFg
            if (oneLine) {
                val inRow = onClick != null || longClick != null || toggle != null
                OneLine(title, style = Type.body, color = color, deco = deco, inRow = inRow, popup = longClick == null)
                if (!meta.isNullOrEmpty()) {
                    OneLine(meta, style = Type.meta, color = metaColor, inRow = inRow, popup = longClick == null)
                }
            } else {
                Text(
                    title.toAnnotated(),
                    style = Type.body,
                    color = color,
                    maxLines = clamp,
                    overflow = TextOverflow.Ellipsis,
                    textDecoration = deco,
                    onTextLayout = { r: TextLayoutResult -> titleLines = r.lineCount }
                )
                if (!meta.isNullOrEmpty()) {
                    Text(
                        meta.toAnnotated(),
                        style = Type.meta,
                        color = metaColor,
                        onTextLayout = { metaLines = it.lineCount }
                    )
                }
            }
            if (below != null) {
                Row(
                    Modifier.fillMaxWidth().padding(top = Tokens.sp4),
                    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    CompositionLocalProvider(LocalContentColor provides av.fgMuted) { below() }
                }
            }
        }
        if (stateSlot && state != null) {
            Row(
                if (fitState) band else band.widthIn(min = Tokens.rowStateW),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically
            ) {
                CompositionLocalProvider(LocalContentColor provides av.fgMuted) { state?.invoke(this) }
            }
        }
        if (trailing != null) {
            Row(
                band,
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
            ) {
                CompositionLocalProvider(
                    LocalContentColor provides av.fgMuted,
                    LocalRowEnd provides true
                ) { trailing() }
            }
        }
        if (toggle != null) {
            Box(band, contentAlignment = Alignment.Center) {
                Switch(
                    toggle.checked,
                    toggle.onChange.takeIf { onClick != null },
                    Modifier.semantics { if (onClick != null) contentDescription = title.toString() },
                    enabled = toggle.enabled,
                    colors = switchColors()
                )
            }
        }
        if (menu != null) {
            Box(band, contentAlignment = Alignment.Center) {
                CompositionLocalProvider(LocalRowEnd provides true) { MoreButton(expanded = menuOpen, content = menu) }
            }
        }
    }
}

// True inside a ListRow's trailing and menu slots. There a 48dp icon box (IconBtn, MoreButton, Chevron) reaches
// 8dp into the row's 16dp end margin, so every trailing glyph sits on one line while text, badges and buttons keep
// the margin.
internal val LocalRowEnd = staticCompositionLocalOf { false }

@Composable
internal fun rowEndShift(): Modifier = if (LocalRowEnd.current) Modifier.offset(x = Tokens.sp4) else Modifier

private fun CharSequence.toAnnotated() = this as? AnnotatedString ?: AnnotatedString(toString())

// Text that must stay on one line: a tab, a status item, a chip, a chart label, a file path in a tree row. A cut
// text opens to wrap on tap and folds on a second tap. In a clickable row (inRow) the row keeps its tap and a
// long-press shows the full text in a popup; popup = false where the row's long-press is its menu. Text that fits is
// plain text. lines is how many show before it is cut: 1, or 2 for a page title.
@Composable
fun OneLine(
    text: CharSequence,
    modifier: Modifier = Modifier,
    style: TextStyle = Type.body,
    color: Color = av.fg,
    deco: TextDecoration? = null,
    inRow: Boolean = false,
    popup: Boolean = inRow,
    lines: Int = 1,
    align: TextAlign? = null,
) {
    val full = text.toAnnotated()
    var cut by remember(full) { mutableStateOf(false) }
    var open by remember(full) { mutableStateOf(false) }
    var shown by remember(full) { mutableStateOf(false) }
    val act = when {
        inRow && popup && cut -> Modifier.pointerInput(full) { onLongPressOnly { shown = true } }
        !inRow && (cut || open) -> Modifier.clickable(onClickLabel = foldLabel(open)) { open = !open }
        else -> Modifier
    }
    Box(modifier) {
        Text(
            full,
            act,
            style = style,
            color = color,
            maxLines = if (open) Int.MAX_VALUE else lines,
            overflow = TextOverflow.Ellipsis,
            textDecoration = deco,
            onTextLayout = { r -> if (!open) cut = r.hasVisualOverflow || r.isLineEllipsized(r.lineCount - 1) },
            textAlign = align,
        )
        if (shown) FullTextPopup(full, style) { shown = false }
    }
}

private fun foldLabel(open: Boolean) = if (open) "Fold" else "Show all"

@Composable
private fun FullTextPopup(text: AnnotatedString, style: TextStyle, onDismiss: () -> Unit) =
    Popup(onDismissRequest = onDismiss, properties = PopupProperties(focusable = true)) {
        Text(
            text,
            Modifier.widthIn(max = Tokens.sidebarW).background(av.raised, RoundedCornerShape(Tokens.radiusSm))
                .border(Tokens.hairline, av.border, RoundedCornerShape(Tokens.radiusSm)).padding(Tokens.sp8),
            style = style,
            color = av.fg,
        )
    }

// Sees a long-press without taking a short tap from the row underneath; after a long-press it takes the rest of
// the gesture, so the row does not also count it as a tap.
private suspend fun PointerInputScope.onLongPressOnly(onLong: () -> Unit) = awaitEachGesture {
    awaitFirstDown(requireUnconsumed = false)
    val up = withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis) { waitForUpOrCancellation() }
    if (up != null) return@awaitEachGesture
    onLong()
    do {
        val e = awaitPointerEvent()
        e.changes.forEach { it.consume() }
    } while (e.changes.any { it.pressed })
}

@Composable
fun RowLabel(text: String, color: Color = av.fgMuted) = Text(text, style = Type.label, color = color, maxLines = 1)

// The header is above it, so what a page without rows says starts a third down the window on every page.
@Composable
private fun Modifier.thirdDown(): Modifier {
    val third = LocalConfiguration.current.screenHeightDp.dp / PAGE_THIRD - Tokens.tabbarH
    return fillMaxSize().padding(horizontal = Tokens.listPad).padding(top = third, bottom = Tokens.sp12)
}

// small = false is for a whole page: the ring stands where the page's empty and failed states do.
@Composable
fun Loading(text: String, small: Boolean = true) {
    Column(
        if (small) {
            Modifier.fillMaxWidth().padding(horizontal = Tokens.sp8, vertical = Tokens.sp24)
        } else {
            Modifier.thirdDown()
        },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Tokens.sp6)
    ) {
        Spinner()
        Text(text, style = Type.subheadline, color = av.fgMuted, textAlign = TextAlign.Center)
    }
}

// The line alone, for a chat and the pages of today.
@Composable
fun LoadingText(modifier: Modifier = Modifier) = Text(
    "Loading…",
    modifier.fillMaxWidth().padding(top = Tokens.loadingTop),
    style = Type.body,
    color = av.fgMuted,
    textAlign = TextAlign.Center
)

// Empty state (web EmptyState): optional grey icon, one grey line, a fainter hint and at most one action.
@Composable
fun EmptyState(
    title: String,
    hint: String? = null,
    icon: String? = null,
    small: Boolean = true,
    action: (@Composable () -> Unit)? = null
) {
    // A page-level empty state fills the height it is given, or takes its own inside a scrolling list.
    Column(
        if (small) {
            Modifier.fillMaxWidth().padding(horizontal = Tokens.sp8, vertical = Tokens.sp12)
        } else {
            Modifier.thirdDown()
        },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Tokens.sp2),
    ) {
        if (icon != null) {
            AvIcon(
                icon,
                null,
                if (small) Tokens.iconLg else Tokens.iconXl,
                Modifier.padding(bottom = Tokens.sp2),
                av.fgMuted
            )
        }
        Text(
            title,
            Modifier.widthIn(max = Tokens.emptyHint),
            style = Type.body,
            color = av.fgMuted,
            textAlign = TextAlign.Center
        )
        if (hint != null) {
            Text(
                hint,
                Modifier.widthIn(max = Tokens.emptyHint),
                style = Type.subheadline,
                color = av.fgMuted,
                textAlign = TextAlign.Center
            )
        }
        if (action != null) {
            Spacer(Modifier.height(Tokens.sp4))
            action()
        }
    }
}

// Something failed: what, in plain words, and one way on. The raw error only shows behind "Show details".
@Composable
fun FailedState(
    what: String,
    onAction: () -> Unit,
    modifier: Modifier = Modifier,
    details: String? = null,
    small: Boolean = false,
    action: String = "Try again"
) = Box(modifier) {
    EmptyState(what, small = small, action = {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Button(action, onAction)
            if (!details.isNullOrBlank()) Details(details)
        }
    })
}

@Composable
private fun Details(text: String) {
    var open by remember(text) { mutableStateOf(false) }
    MoreRow(if (open) "Hide details" else "Show details", { open = !open }, start = 0.dp, wide = false)
    if (open) SelectionContainer { Text(text, style = Type.meta, color = av.fgMuted) }
}

@Composable
fun Hint(text: String, color: Color = av.fgMuted) {
    Text(
        text,
        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        style = Type.subheadline,
        color = color
    )
}

@Composable
fun ErrorHint(text: String) { if (text.isNotEmpty()) Hint(text, av.err) }

// A page's request: still loading, what failed with one way on, or a line over data that is there from an earlier load.
@Composable
fun LoadState(what: String, load: Loaded<*>, onRetry: () -> Unit) = when {
    load.data == null && load.error.isEmpty() -> Loading("Loading $what…")
    load.data == null -> FailedState("Could not load $what", onRetry, details = load.error)
    load.error.isNotEmpty() -> MoreRow("Not updated, try again", onRetry, start = Tokens.listPad)
    else -> Unit
}

// Panel (web Panel): grey list card with a hairline ring.
@Composable
fun Panel(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(Tokens.radiusLg)
    Column(
        modifier.fillMaxWidth().clip(
            shape
        ).background(av.groupCard).border(BorderStroke(Tokens.hairline, av.border), shape).padding(Tokens.sp8),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp6),
        content = content
    )
}

fun Modifier.well(c: AvColors): Modifier {
    val shape = RoundedCornerShape(Tokens.radiusSm)
    return fillMaxWidth().clip(
        shape
    ).background(c.containerLowest).border(BorderStroke(Tokens.hairline, c.border), shape)
}
