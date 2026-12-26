package no.pradhan.agentview.nativeapp.ui

import io.github.anshuman13.tilework.Badge
import io.github.anshuman13.tilework.BadgeTone
import io.github.anshuman13.tilework.ButtonRow
import io.github.anshuman13.tilework.Dialog
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.MenuEntry
import io.github.anshuman13.tilework.MenuItem
import io.github.anshuman13.tilework.MenuSeparator
import io.github.anshuman13.tilework.SNACK_MS
import io.github.anshuman13.tilework.Sheet as TileworkSheet

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.DisableSelection
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.ModalBottomSheetProperties
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.SnackbarVisuals
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.PopupProperties
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.ui.colors.AvColors
import kotlin.math.roundToInt

// Tilework's sheet. A menu has no title: null leaves the row out.
@Composable
fun Sheet(
    onDismiss: () -> Unit,
    title: String?,
    padded: Boolean = true,
    full: Boolean = true,
    count: String? = null,
    action: (@Composable () -> Unit)? = null,
    onBack: (() -> Unit)? = null,
    scroll: ScrollState = rememberScrollState(),
    content: @Composable ColumnScope.() -> Unit
) {
    val body: @Composable ColumnScope.() -> Unit = {
        val col = this
        CompositionLocalProvider(LocalSheetPadded provides padded) { col.content() }
    }
    if (title.isNullOrEmpty()) return MenuSheet(onDismiss, padded, full, scroll, body)
    TileworkSheet(onDismiss, title, Modifier, padded, full, count, action, onBack, scroll, content = body)
}

@Composable
private fun MenuSheet(
    onDismiss: () -> Unit,
    padded: Boolean,
    full: Boolean,
    scroll: ScrollState,
    content: @Composable ColumnScope.() -> Unit
) = SheetFrame(onDismiss, full) {
    val drag = Modifier.nestedScroll(remember { DragOnlyToSheet() }).verticalScroll(scroll)
    SelectionContainer(Modifier.navigationBarsPadding().then(drag).padding(bottom = Tokens.sp8)) {
        Column(Modifier.padding(horizontal = if (padded) Tokens.sp8 else 0.dp), content = content)
    }
}

// The part of the window under the handle that a TallSheet takes.
private const val TALL = 0.88f

// A sheet over nearly the whole screen: foot stands at the bottom while the rest scrolls. Its rows inset themselves.
@Composable
fun TallSheet(
    onDismiss: () -> Unit,
    title: String,
    foot: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit
) = SheetFrame(onDismiss) {
    val drag = Modifier.nestedScroll(remember { DragOnlyToSheet() }).verticalScroll(rememberScrollState())
    CompositionLocalProvider(LocalSheetPadded provides false) {
        Column(modifier.fillMaxHeight(TALL).navigationBarsPadding()) {
            Column(Modifier.weight(1f).then(drag)) {
                SheetTitle(title)
                SelectionContainer { Column(content = content) }
            }
            foot()
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SheetFrame(
    onDismiss: () -> Unit,
    full: Boolean = true,
    content: @Composable () -> Unit
) {
    val c = av
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = full),
        containerColor = c.containerLow,
        contentColor = c.fg,
        scrimColor = c.scrim,
        shape = RoundedCornerShape(topStart = Tokens.radiusSheet, topEnd = Tokens.radiusSheet),
        tonalElevation = 0.dp,
        dragHandle = { SheetHandle() },
    ) {
        // The sheet is its own window: no text in it may register with a SelectionContainer behind it (that crashes on
        // a long press), so the body gets its own.
        DisableSelection(content)
    }
}

@Composable
private fun SheetTitle(title: String) = Text(
    title,
    Modifier.fillMaxWidth().heightIn(min = Tokens.rowOne).padding(horizontal = Tokens.listPad)
        .wrapContentHeight().semantics { heading() },
    style = Type.title,
    color = av.fg
)

@Composable
private fun SheetHandle() = Box(
    Modifier.fillMaxWidth().height(Tokens.sp24).semantics { contentDescription = "Drag handle" },
    contentAlignment = Alignment.Center
) {
    val bar = Modifier.size(Tokens.handleWidth, Tokens.handleHeight).clip(RoundedCornerShape(Tokens.radiusSm))
    Box(bar.background(av.borderStrong))
}

// A page of one item over the list it came from, as high as the window. PageFrame is what it holds.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PageSheet(
    onDismiss: () -> Unit,
    color: Color = av.containerLow,
    content: @Composable ColumnScope.() -> Unit
) = ModalBottomSheet(
    onDismissRequest = onDismiss,
    sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    containerColor = color,
    contentColor = av.fg,
    scrimColor = av.scrim,
    shape = RoundedCornerShape(topStart = Tokens.radiusSheet, topEnd = Tokens.radiusSheet),
    tonalElevation = 0.dp,
    dragHandle = null,
    contentWindowInsets = { WindowInsets.safeDrawing },
) {
    val sheet = this
    DisableSelection { sheet.content() }
}

// An item's page: Close, or Back when it leads on from a list or another page, and what end holds over content that
// scrolls, and the buttons fixed at the bottom. The page has no title of its own, because the item's title is its
// heading.
@Composable
fun PageFrame(
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
    back: Boolean = false,
    end: @Composable () -> Unit = {},
    buttons: (@Composable RowScope.() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit
) = Column(modifier.fillMaxHeight()) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = Tokens.rowOne).padding(horizontal = Tokens.sp2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        if (back) {
            IconBtn("arrow-left", "Back", onClose, tint = av.fg)
        } else {
            IconBtn("close", "Close", onClose, tint = av.fg)
        }
        end()
    }
    Column(
        Modifier.weight(1f).scrollInSheet().padding(bottom = Tokens.sp8),
        content = content
    )
    if (buttons != null) ButtonRow(Modifier.padding(vertical = Tokens.sp6), buttons)
}

// Content that scrolls in a PageSheet; a drag past its top moves the sheet.
@Composable
private fun Modifier.scrollInSheet(): Modifier =
    nestedScroll(remember { DragOnlyToSheet() }).verticalScroll(rememberScrollState())

// The content's leftover fling stops here: a fling that runs the content out of room would otherwise fling the sheet
// shut.
// A drag past the top still moves the sheet, and its release velocity passes so the sheet settles open or closed.
private class DragOnlyToSheet : NestedScrollConnection {
    private var dragged = false
    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
        if (source == NestedScrollSource.UserInput && available.y != 0f) dragged = true
        return Offset.Zero
    }
    override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity {
        val pass = dragged
        dragged = false
        return if (pass) Velocity.Zero else available
    }
}

private const val MENU_MAX = 6

// The entries of a menu, the most used first. At most six show: what is over that is behind More, and what deletes is
// last after a line.
@Composable
fun ColumnScope.MenuEntries(entries: List<MenuEntry>, dismiss: () -> Unit) {
    var more by remember { mutableStateOf(false) }
    val (danger, plain) = entries.partition { it.danger }
    val room = MENU_MAX - danger.size
    val first = if (plain.size > room) plain.take(room - 1) else plain
    if (more) return plain.drop(first.size).forEach { Entry(it, dismiss) }
    first.forEach { Entry(it, dismiss) }
    if (first.size < plain.size) MenuItem("More", "ellipsis", { more = true })
    if (danger.isNotEmpty() && plain.isNotEmpty()) MenuSeparator()
    danger.forEach { Entry(it, dismiss) }
}

@Composable
private fun Entry(e: MenuEntry, dismiss: () -> Unit) = MenuItem(e.text, e.icon, {
    if (!e.stays) dismiss()
    e.onClick()
}, danger = e.danger, enabled = e.enabled, value = e.value)

// Confirm (web Confirm): a Dialog with Cancel and one action named by its verb, the destructive one in red. With
// `safe`, Cancel is the filled button.
@Composable
fun ConfirmDialog(
    title: String,
    detail: String,
    action: String,
    onConfirm: () -> Unit,
    danger: Boolean = true,
    safe: Boolean = false,
    extra: (@Composable () -> Unit)? = null,
    onDismiss: () -> Unit
) {
    Dialog(
        title,
        onDismiss,
        detail = detail,
        actions = {
            Button("Cancel", onDismiss, variant = if (safe) ButtonVariant.Filled else ButtonVariant.Outlined)
            Button(action, {
                onConfirm()
                onDismiss()
            }, variant = if (danger) ButtonVariant.Danger else ButtonVariant.Filled)
        },
        content = extra?.let { { it() } },
    )
}
