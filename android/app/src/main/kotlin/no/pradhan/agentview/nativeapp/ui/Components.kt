package no.pradhan.agentview.nativeapp.ui

import io.github.anshuman13.tilework.EmptyState
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.ListRow
import io.github.anshuman13.tilework.MoreRow
import io.github.anshuman13.tilework.OneLine
import io.github.anshuman13.tilework.Spinner
import io.github.anshuman13.tilework.Loading as TileworkLoading
import io.github.anshuman13.tilework.PageHeader as TileworkHeader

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
// From the corner of the menu button to its dot.
private val DOT_X = 32.dp
private val DOT_Y = 4.dp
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

// What waits behind the menu, shown as a dot on every page's menu button; null when nothing does.
val LocalMenuDot = staticCompositionLocalOf<String?> { null }

// Tilework's page header with that dot over the menu button.
@Composable
fun PageHeader(
    title: String,
    onBack: (() -> Unit)? = null,
    subtitle: (@Composable () -> Unit)? = null,
    onMenu: (() -> Unit)? = null,
    trailing: String? = null,
    actions: @Composable RowScope.() -> Unit = {}
) = Box {
    TileworkHeader(title, onBack = onBack, subtitle = subtitle, onMenu = onMenu, trailing = trailing, actions = actions)
    val dot = LocalMenuDot.current
    if (dot != null && onMenu != null && onBack == null) {
        StatusDot(DotState.Warn, Modifier.padding(start = Tokens.sp2 + DOT_X, top = Tokens.sp2 + DOT_Y), dot)
    }
}

@Composable
fun PageBody(content: @Composable () -> Unit) {
    Box(Modifier.fillMaxSize().background(av.bg)) { content() }
}

// True inside a padded Sheet, whose content already sits 16dp in.
val LocalSheetPadded = staticCompositionLocalOf { false }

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

// The header is above it, so what a page without rows says starts a third down the window on every page.
@Composable
private fun Modifier.thirdDown(): Modifier {
    val third = LocalConfiguration.current.screenHeightDp.dp / PAGE_THIRD - Tokens.tabbarH
    return fillMaxSize().padding(horizontal = Tokens.listPad).padding(top = third, bottom = Tokens.sp12)
}

// Tilework's, and small = false is for a whole page: the ring stands where the page's empty and failed states do.
@Composable
fun Loading(text: String, small: Boolean = true) =
    TileworkLoading(text, if (small) Modifier else Modifier.thirdDown())

// The line alone, for a chat and the pages of today.
@Composable
fun LoadingText(modifier: Modifier = Modifier) = Text(
    "Loading…",
    modifier.fillMaxWidth().padding(top = Tokens.loadingTop),
    style = Type.body,
    color = av.fgMuted,
    textAlign = TextAlign.Center
)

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
