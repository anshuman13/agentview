package no.pradhan.agentview.nativeapp.ui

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
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.only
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

// Bottom sheet (web Sheet): a card that rises over a scrim, with a drag handle and a title row. With `onBack`, a back
// arrow leads the title row and system Back calls it instead of closing the sheet.
// With `motion`, it opens and closes with the shared sheet motion; the content keeps the app's motion.
@Composable
fun Sheet(
    onDismiss: () -> Unit,
    title: String,
    padded: Boolean = true,
    full: Boolean = true,
    count: String? = null,
    action: (@Composable () -> Unit)? = null,
    onBack: (() -> Unit)? = null,
    scroll: ScrollState = rememberScrollState(),
    motion: Boolean = false,
    content: @Composable ColumnScope.() -> Unit
) {
    if (!motion) return SheetBody(onDismiss, title, padded, full, count, action, onBack, scroll, content)
    SheetMotion { keep ->
        SheetBody(onDismiss, title, padded, full, count, action, onBack, scroll) {
            val col = this
            keep { col.content() }
        }
    }
}

@Composable
private fun SheetBody(
    onDismiss: () -> Unit,
    title: String,
    padded: Boolean,
    full: Boolean,
    count: String?,
    action: (@Composable () -> Unit)?,
    onBack: (() -> Unit)?,
    scroll: ScrollState,
    content: @Composable ColumnScope.() -> Unit
) {
    SheetFrame(onDismiss, full, onBack) {
        val drag = Modifier.nestedScroll(remember { DragOnlyToSheet() }).verticalScroll(scroll)
        Column(Modifier.navigationBarsPadding().then(drag).padding(bottom = Tokens.sp8)) {
            if (title.isNotEmpty()) SheetTitle(title, count, action, onBack)
            SelectionContainer {
                CompositionLocalProvider(LocalSheetPadded provides padded) {
                    Column(
                        Modifier.padding(horizontal = if (padded) Tokens.sp8 else 0.dp),
                        content = content
                    )
                }
            }
        }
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
    onBack: (() -> Unit)? = null,
    content: @Composable () -> Unit
) {
    val c = av
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = full),
        properties = ModalBottomSheetProperties(shouldDismissOnBackPress = onBack == null),
        containerColor = c.containerLow,
        contentColor = c.fg,
        scrimColor = c.scrim,
        shape = RoundedCornerShape(topStart = Tokens.radiusSheet, topEnd = Tokens.radiusSheet),
        tonalElevation = 0.dp,
        dragHandle = { SheetHandle() },
    ) {
        if (onBack != null) BackHandler(onBack = onBack)
        // The sheet is its own window: no text in it may register with a SelectionContainer behind it (that crashes on
        // a long press), so the body gets its own.
        DisableSelection(content)
    }
}

@Composable
private fun SheetTitle(
    title: String,
    count: String? = null,
    action: (@Composable () -> Unit)? = null,
    onBack: (() -> Unit)? = null
) = Row(
    Modifier.fillMaxWidth().heightIn(min = Tokens.rowOne).padding(
        start = if (onBack != null) Tokens.sp2 else Tokens.listPad,
        end = if (action != null) Tokens.sp2 else Tokens.listPad
    ),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    if (onBack != null) IconBtn("arrow-left", "Back", onBack, tint = av.fg)
    Row(
        Modifier.weight(1f),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        Text(title, Modifier.weight(1f, fill = false), style = Type.title, color = av.fg)
        if (count != null) Badge(count, BadgeTone.Quiet)
    }
    action?.invoke()
}

@Composable
private fun SheetHandle() = Box(
    Modifier.fillMaxWidth().height(Tokens.sp24).semantics { contentDescription = "Drag handle" },
    contentAlignment = Alignment.Center
) {
    val bar = Modifier.size(Tokens.handleWidth, Tokens.handleHeight).clip(RoundedCornerShape(Tokens.radiusSm))
    Box(bar.background(av.borderStrong))
}

// A full-height form: Close on the left of the title, and one button fixed at the bottom, above the keyboard. The
// button is filled once the form is ready.
@Composable
fun FormSheet(
    title: String,
    action: String,
    ready: Boolean,
    changed: Boolean,
    onAction: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit
) = HeldSheet(changed, onDismiss, { WindowInsets.safeDrawing }) { close ->
    Column(modifier.fillMaxHeight()) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = Tokens.rowOne).padding(horizontal = Tokens.sp2),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
        ) {
            IconBtn("close", "Close", close, tint = av.fg)
            Text(title, Modifier.weight(1f), style = Type.title, color = av.fg)
        }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), content = content)
        Button(
            action,
            onAction,
            Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
            variant = if (ready) ButtonVariant.Filled else ButtonVariant.Outlined,
            enabled = ready,
            fill = true
        )
    }
}

// A box to write in, as high as what it holds, right above the keyboard.
@Composable
fun WriteSheet(
    changed: Boolean,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit
) = HeldSheet(
    changed,
    onDismiss,
    { WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom) }
) { Column(modifier.padding(top = Tokens.sp6, bottom = Tokens.sp4), content = content) }

// Close, Back and the scrim ask before they drop what changed; it does not drag, so a scroll cannot close it.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun HeldSheet(
    changed: Boolean,
    onDismiss: () -> Unit,
    insets: @Composable () -> WindowInsets,
    content: @Composable (close: () -> Unit) -> Unit
) {
    var asking by remember { mutableStateOf(false) }
    val dirty by rememberUpdatedState(changed)
    val close = { if (dirty) asking = true else onDismiss() }
    val mayHide = remember {
        {
                to: SheetValue ->
            val stay = to == SheetValue.Hidden && dirty
            if (stay) asking = true
            !stay
        }
    }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = mayHide),
        sheetGesturesEnabled = false,
        properties = ModalBottomSheetProperties(shouldDismissOnBackPress = false),
        containerColor = av.containerLow,
        contentColor = av.fg,
        scrimColor = av.scrim,
        shape = RoundedCornerShape(topStart = Tokens.radiusSheet, topEnd = Tokens.radiusSheet),
        tonalElevation = 0.dp,
        dragHandle = null,
        contentWindowInsets = insets,
    ) {
        BackHandler(onBack = close)
        DisableSelection { content(close) }
    }
    if (asking) {
        ConfirmDialog("Discard changes?", "What you changed here is not saved.", "Discard", onDismiss) {
            asking = false
        }
    }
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

// For a sheet that hosts its own scrolling list (a file): drags and flings inside never move the sheet; the handle and
// title still do.
fun Modifier.keepScrollInside(): Modifier = nestedScroll(KeepScrollInside)

private object KeepScrollInside : NestedScrollConnection {
    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource) = available
    override suspend fun onPostFling(consumed: Velocity, available: Velocity) = available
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

// Menu (web Menu): raised card with elevation 3; items are touch height, danger items red.
@Composable
fun Menu(
    expanded: Boolean,
    onDismiss: () -> Unit,
    keepKeyboard: Boolean = false,
    content: @Composable ColumnScope.() -> Unit
) {
    DropdownMenu(
        expanded,
        onDismiss,
        properties = PopupProperties(focusable = !keepKeyboard),
        modifier = Modifier.widthIn(min = Tokens.menuMin),
        shape = RoundedCornerShape(Tokens.radiusLg),
        containerColor = av.raised,
        tonalElevation = 0.dp,
        shadowElevation = Tokens.elev3,
    ) { CompositionLocalProvider(LocalRowEnd provides false) { DisableSelection { content() } } }
}

@Composable
fun MenuItem(
    text: String,
    icon: String,
    onClick: () -> Unit,
    danger: Boolean = false,
    enabled: Boolean = true,
    checked: Boolean = false,
    value: String = ""
) {
    val color = if (danger) av.err else av.fg
    DropdownMenuItem(
        text = { MenuItemText(text, if (checked) "check" else icon, value) },
        onClick = onClick,
        enabled = enabled,
        colors = MenuDefaults.itemColors(textColor = color, leadingIconColor = color),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = Tokens.sp6),
        modifier = Modifier.padding(
            horizontal = Tokens.sp2
        ).clip(RoundedCornerShape(Tokens.radius)).heightIn(min = Tokens.touch),
    )
}

// One entry of a menu that is made as a list. stays keeps the menu open, for an entry that shows others in its place.
class MenuEntry(
    val text: String,
    val icon: String,
    val danger: Boolean = false,
    val enabled: Boolean = true,
    val value: String = "",
    val stays: Boolean = false,
    val run: () -> Unit
)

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
    e.run()
}, danger = e.danger, enabled = e.enabled, value = e.value)

@Composable
private fun MenuItemText(text: String, icon: String, value: String) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (icon.isEmpty()) Spacer(Modifier.size(Tokens.iconMd)) else AvIcon(icon, null, Tokens.iconMd)
        Text(text, Modifier.weight(1f), style = Type.body)
        if (value.isNotEmpty()) Text(value, style = Type.subheadline, color = av.fgMuted)
    }
}

@Composable
fun MenuLabel(
    text: String
) = Text(
    text,
    Modifier.padding(start = Tokens.sp6, end = Tokens.sp6, top = Tokens.sp4, bottom = Tokens.sp2),
    style = Type.label,
    color = av.fgMuted
)

@Composable
fun MenuSeparator() = HorizontalDivider(
    Modifier.padding(vertical = Tokens.sp2),
    color = av.border,
    thickness = Tokens.hairline
)

@Composable
fun MoreButton(
    label: String = "More",
    expanded: MutableState<Boolean> = remember {
        mutableStateOf(false)
    },
    icon: String = "kebab-vertical",
    content: @Composable ColumnScope.(dismiss: () -> Unit) -> Unit
) {
    var open by expanded
    Box(rowEndShift()) {
        CompositionLocalProvider(LocalRowEnd provides false) { IconBtn(icon, label, { open = true }) }
        Box(
            Modifier.matchParentSize().padding(end = Tokens.sp4)
        ) { Menu(open, { open = false }) { content { open = false } } }
    }
}

// Where the input boxes on screen start, so a snack shows above them, also with the keyboard open.
class SnackFloor {
    private val tops = mutableStateMapOf<Any, Float>()

    fun set(box: Any, top: Float) {
        if (tops[box] != top) tops[box] = top
    }

    fun clear(box: Any) = tops.remove(box)

    // How far a snack that ends at bottom has to move.
    fun shift(bottom: Float) = ((tops.values.minOrNull() ?: bottom) - bottom).coerceAtMost(0f)
}

// Marks an input box a snack must not cover.
@Composable
fun Modifier.aboveSnacks(floor: SnackFloor): Modifier {
    val box = remember { Any() }
    DisposableEffect(floor) { onDispose { floor.clear(box) } }
    return onGloballyPositioned { floor.set(box, it.positionInRoot().y) }
}

// Snackbar (web .as-snack): inverse surface with an inverse primary action. A tap or a sideways swipe dismisses it.
// With a floor it stays above the input box.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SnackHost(state: SnackbarHostState, modifier: Modifier = Modifier, floor: SnackFloor? = null) {
    var bottom by remember { mutableFloatStateOf(0f) }
    val place = if (floor == null) {
        modifier
    } else {
        modifier.onGloballyPositioned { bottom = it.positionInRoot().y + it.size.height }
            .offset { IntOffset(0, floor.shift(bottom).roundToInt()) }
    }
    SnackbarHost(state, place) { data ->
        val swipe =
            key(data) {
                rememberSwipeToDismissBoxState(confirmValueChange = { v ->
                    if (v != SwipeToDismissBoxValue.Settled) data.dismiss()
                    v != SwipeToDismissBoxValue.Settled
                })
            }
        SwipeToDismissBox(swipe, backgroundContent = {}) {
            Snackbar(
                data,
                modifier = Modifier.clickable { data.dismiss() },
                shape = RoundedCornerShape(Tokens.radius),
                containerColor = av.inverseSurface,
                contentColor = av.inverseOnSurface,
                actionColor = av.inversePrimary,
            )
        }
    }
}

const val SNACK_MS = 5000L

fun snackMillis(requested: Long, recommended: Long) = maxOf(requested, recommended, SNACK_MS)

// Shows a snack for snackMillis, dismissing the one showing first (web showSnack).
@Composable
fun rememberShowSnack(state: SnackbarHostState): suspend (String, String?, Long) -> SnackbarResult {
    val access = LocalAccessibilityManager.current
    return remember(state, access) {
        {
                text, action, ms ->
            coroutineScope {
                state.currentSnackbarData?.dismiss()
                val shown =
                    snackMillis(
                        ms,
                        access?.calculateRecommendedTimeoutMillis(
                            ms,
                            containsIcons = false,
                            containsText = true,
                            containsControls = action != null
                        ) ?: 0L
                    )
                val visuals = object : SnackbarVisuals {
                    override val message = text
                    override val actionLabel = action
                    override val withDismissAction = false
                    override val duration = SnackbarDuration.Indefinite
                }
                val timer = launch {
                    snapshotFlow { state.currentSnackbarData?.visuals === visuals }.first { it }
                    delay(shown)
                    state.currentSnackbarData?.takeIf { it.visuals === visuals }?.dismiss()
                }
                try { state.showSnackbar(visuals) } finally { timer.cancel() }
            }
        }
    }
}

// Dialog (web Dialog): raised card with radiusLg, headline title, a muted detail line, optional content and the actions
// at the end, the primary last; a tap outside or Back dismisses. An optional icon sits above the title in its tone.
@Composable
fun Dialog(
    title: String,
    onDismiss: () -> Unit,
    detail: String? = null,
    icon: String? = null,
    tone: DialogTone = DialogTone.Neutral,
    actions: @Composable RowScope.() -> Unit,
    content: (@Composable ColumnScope.() -> Unit)? = null,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = av.raised,
        shape = RoundedCornerShape(Tokens.radiusLg),
        icon = icon?.let { { AvIcon(it, null, Tokens.iconLg, tint = tone.color(av)) } },
        title = { DisableSelection { Text(title, style = Type.headline, color = av.fg) } },
        text = if (detail.isNullOrEmpty() && content == null) {
            null
        } else {
            {
                DisableSelection {
                    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
                        if (!detail.isNullOrEmpty()) Text(detail, style = Type.body, color = av.fgMuted)
                        content?.invoke(this)
                    }
                }
            }
        },
        confirmButton = {
            DisableSelection { Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4), content = actions) }
        },
    )
}

enum class DialogTone { Neutral, Warn;
    fun color(c: AvColors): Color = if (this == Warn) c.warn else c.accentText
}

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

// Toast (web Toast): the app's toast host, over SnackHost; raise one with rememberShowSnack.
@Composable
fun Toast(state: SnackbarHostState, floor: SnackFloor? = null) = SnackHost(state, floor = floor)

@Composable
fun ToastCard(text: String, action: String? = null, onAction: () -> Unit = {}, modifier: Modifier = Modifier) {
    Snackbar(
        modifier = modifier,
        action = action?.let { {
            Text(
                it,
                Modifier.clip(
                    RoundedCornerShape(Tokens.radius)
                ).clickable(
                    onClick = onAction
                ).heightIn(min = Tokens.touch).padding(horizontal = Tokens.sp4).wrapContentHeight(),
                style = Type.callout,
                color = av.inversePrimary
            )
        }
        },
        shape = RoundedCornerShape(Tokens.radius),
        containerColor = av.inverseSurface,
        contentColor = av.inverseOnSurface,
        actionContentColor = av.inversePrimary,
    ) { Text(text, style = Type.body) }
}

@Composable
fun TextDialog(
    title: String,
    initial: String,
    action: String,
    onSave: (String) -> Unit,
    onDismiss: () -> Unit,
    maxLength: Int = Int.MAX_VALUE,
    detail: String? = null
) {
    var field by remember { mutableStateOf(TextFieldValue(initial, TextRange(initial.length))) }
    val text = field.text
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = av.raised,
        shape = RoundedCornerShape(Tokens.radiusLg),
        title = { DisableSelection { Text(title, style = Type.headline, color = av.fg) } },
        text = {
            DisableSelection {
                Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
                    if (!detail.isNullOrEmpty()) Text(detail, style = Type.body, color = av.fgMuted)
                    TextField(
                        field,
                        { if (it.text.length <= maxLength) field = it },
                        Modifier.focusRequester(focus),
                        singleLine = true
                    )
                }
            }
        },
        confirmButton = {
            DisableSelection {
                Button(action, {
                    onSave(text)
                    onDismiss()
                }, variant = ButtonVariant.Filled)
            }
        },
        dismissButton = { DisableSelection { Button("Cancel", onDismiss) } },
    )
}
