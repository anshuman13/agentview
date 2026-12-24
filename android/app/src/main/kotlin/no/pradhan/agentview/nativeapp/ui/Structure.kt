package no.pradhan.agentview.nativeapp.ui

import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.DrawerState
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.NavigationRailItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.pulltorefresh.PullToRefreshDefaults
import androidx.compose.material3.pulltorefresh.pullToRefresh
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.material3.rememberDrawerState
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

// App structure for feature packages: the scaffold, the side rail, the swipe row, pull to refresh and the divider,
// so features never import material3 (EnforceTest).

typealias ToastState = SnackbarHostState
typealias ToastResult = SnackbarResult

@Composable
fun AppScaffold(
    toast: ToastState,
    floor: SnackFloor,
    bottomBar: @Composable () -> Unit = {},
    content: @Composable (PaddingValues) -> Unit
) =
    Scaffold(containerColor = av.bg, contentColor = av.fg, snackbarHost = {
        Toast(toast, floor)
    }, bottomBar = bottomBar, content = content)

class RailItem(val label: String, val selected: Boolean, val onClick: () -> Unit, val icon: @Composable () -> Unit)

@Composable
fun NavRail(items: List<RailItem>) = NavigationRail(containerColor = av.surface) {
    val colors = NavigationRailItemDefaults.colors(
        selectedIconColor = av.fg,
        selectedTextColor = av.fg,
        indicatorColor = av.selected,
        unselectedIconColor = av.fgMuted,
        unselectedTextColor = av.fgMuted,
    )
    items.forEach { d ->
        NavigationRailItem(selected = d.selected, onClick = d.onClick, icon = d.icon, label = {
            Text(d.label, style = Type.label)
        }, colors = colors)
    }
}

@Composable
fun BadgedIcon(badge: @Composable () -> Unit, icon: @Composable () -> Unit) = BadgedBox(badge = { badge() }) { icon() }

@Composable
fun ContentColor(
    color: Color,
    content: @Composable () -> Unit
) = CompositionLocalProvider(LocalContentColor provides color, content = content)

@Composable
fun Divider(
    modifier: Modifier = Modifier,
    color: Color = av.border,
    thickness: Dp = Tokens.hairline
) = HorizontalDivider(modifier, thickness, color)

enum class SwipeSide { Start, End }

// The side being swiped, null at rest: then nothing is drawn behind the row.
@OptIn(ExperimentalMaterial3Api::class)
private fun swipeSide(v: SwipeToDismissBoxValue) = when (v) {
    SwipeToDismissBoxValue.StartToEnd -> SwipeSide.Start
    SwipeToDismissBoxValue.EndToStart -> SwipeSide.End
    SwipeToDismissBoxValue.Settled -> null
}

// How far a row is dragged before letting go runs its action.
private val SWIPE_AT = 96.dp

// A row with a swipe action on each side; letting go past SWIPE_AT runs it once, with a confirm haptic, and the row
// springs back. background draws behind the row for the side being swiped (SwipeLabel).
@Composable
fun SwipeRow(
    onStart: (() -> Unit)?,
    onEnd: (() -> Unit)?,
    background: @Composable (SwipeSide) -> Unit,
    content: @Composable () -> Unit
) {
    val haptic = LocalHapticFeedback.current
    val far = with(LocalDensity.current) { SWIPE_AT.toPx() }
    DragSwipeRow(
        onRelease = { dx ->
            val act = if (dx >= far) onStart else if (dx <= -far) onEnd else null
            act?.let {
                haptic.performHapticFeedback(HapticFeedbackType.Confirm)
                it()
            }
        },
        background = { side, _ -> background(side) },
        start = onStart != null,
        end = onEnd != null,
        content = content
    )
}

// Pull down to refresh a scrolling list.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PullToRefresh(
    refreshing: Boolean,
    onRefresh: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    content: @Composable BoxScope.() -> Unit
) {
    val state = rememberPullToRefreshState()
    Box(modifier.pullToRefresh(refreshing, state, enabled, onRefresh = onRefresh)) {
        content()
        PullToRefreshDefaults.Indicator(state, refreshing, Modifier.align(Alignment.TopCenter))
    }
}

// A row dragged sideways that acts on release: onRelease gets the offset where the finger let go, then the row springs
// back. background gets the side being dragged and that offset (live while pressed).
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DragSwipeRow(
    onRelease: (Float) -> Unit,
    modifier: Modifier = Modifier,
    background: @Composable (SwipeSide, Float) -> Unit,
    start: Boolean = true,
    end: Boolean = true,
    content: @Composable () -> Unit
) {
    val release by rememberUpdatedState(onRelease)
    val state = rememberSwipeToDismissBoxState(positionalThreshold = { it / 2 })
    val scope = rememberCoroutineScope()
    var released by remember { mutableFloatStateOf(0f) }
    var pressed by remember { mutableStateOf(false) }
    SwipeToDismissBox(
        state = state,
        modifier = modifier.pointerInput(Unit) {
            awaitEachGesture {
                awaitFirstDown(requireUnconsumed = false)
                pressed = true
                while (awaitPointerEvent(PointerEventPass.Initial).changes.any { it.pressed }) Unit
                released = state.requireOffset()
                pressed = false
                release(released)
            }
        },
        enableDismissFromStartToEnd = start,
        enableDismissFromEndToStart = end,
        onDismiss = { scope.launch { state.reset() } },
        backgroundContent = {
            swipeSide(state.dismissDirection)?.let { background(it, if (pressed) state.requireOffset() else released) }
        },
        content = { content() },
    )
}

typealias SideDrawerState = DrawerState

@Composable
fun rememberSideDrawer(): SideDrawerState = rememberDrawerState(DrawerValue.Closed)

suspend fun SideDrawerState.openWithMotion() = animateTo(
    DrawerValue.Open,
    tween(Tokens.motionDuration, easing = Tokens.motionEaseIn)
)

@Composable
fun SideDrawer(
    state: SideDrawerState,
    sheet: @Composable ColumnScope.() -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit
) =
    DrawerMotion { keep ->
        ModalNavigationDrawer(
            drawerContent = {
                keep {
                    ModalDrawerSheet(
                        Modifier.widthIn(max = Tokens.sidebarW),
                        drawerContainerColor = av.containerLow,
                        content = sheet
                    )
                }
            },
            modifier = modifier,
            drawerState = state,
            gesturesEnabled = state.isOpen,
        ) { keep(content) }
    }

// The content colour of the enclosing slot (what Text and icons inherit).
val currentContentColor: Color @Composable get() = LocalContentColor.current

// One setting (web SettingsRow): label, one hint line and one trailing control. With onClick the whole row opens a
// group or choice page and ends in the value and a chevron; with toggle the whole row is the switch.
@Composable
fun SettingsRow(
    label: String,
    modifier: Modifier = Modifier,
    hint: String? = null,
    value: String? = null,
    onClick: (() -> Unit)? = null,
    toggle: Toggle? = null,
    control: (@Composable RowScope.() -> Unit)? = null
) {
    val trailing: (@Composable RowScope.() -> Unit)? = when {
        onClick != null -> { { Chevron(value) } }
        control != null -> {
            {
                value?.let { Text(it, style = Type.body, color = av.fgMuted) }
                control()
            }
        }
        value != null -> { { Text(value, style = Type.body, color = av.fgMuted) } }
        else -> null
    }
    ListRow(
        title = label,
        meta = hint,
        trailing = trailing,
        modifier = modifier,
        onClick = onClick,
        toggle = toggle
    )
}
