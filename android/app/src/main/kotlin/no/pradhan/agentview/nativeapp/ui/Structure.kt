package no.pradhan.agentview.nativeapp.ui

import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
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
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.Dp
import kotlinx.coroutines.launch

// App structure for feature packages: the scaffold, the side rail, the swipe row, pull to refresh and the divider,
// so features never import material3 (EnforceTest).

typealias ToastState = SnackbarHostState
typealias ToastResult = SnackbarResult

// The app frame: av.bg behind the content, the toast host and an optional bottom bar.
@Composable
fun AppScaffold(
    toast: ToastState,
    bottomBar: @Composable () -> Unit = {},
    content: @Composable (PaddingValues) -> Unit
) =
    Scaffold(containerColor = av.bg, contentColor = av.fg, snackbarHost = {
        Toast(toast)
    }, bottomBar = bottomBar, content = content)

class RailItem(val label: String, val selected: Boolean, val onClick: () -> Unit, val icon: @Composable () -> Unit)

// The tablet side rail: a muted label under each icon, the selected one on av.selected.
@Composable
fun NavRail(items: List<RailItem>) = NavigationRail(containerColor = av.surface) {
    val colors = NavigationRailItemDefaults.colors(
        selectedIconColor = av.onSecondaryContainer,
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

// An icon with a badge or dot at its top end.
@Composable
fun BadgedIcon(badge: @Composable () -> Unit, icon: @Composable () -> Unit) = BadgedBox(badge = { badge() }) { icon() }

// Text and icons inside take this colour unless they set their own.
@Composable
fun ContentColor(
    color: Color,
    content: @Composable () -> Unit
) = CompositionLocalProvider(LocalContentColor provides color, content = content)

// A hairline rule in av.border (or the given colour).
@Composable
fun Divider(
    modifier: Modifier = Modifier,
    color: Color = av.border,
    thickness: Dp = Tokens.hairline
) = HorizontalDivider(modifier, thickness, color)

enum class SwipeSide { None, Start, End }

// A row with a swipe action on each side; the row springs back after the action runs with a confirm haptic.
// background draws behind the row for the side being swiped (SwipeLabel).
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SwipeRow(
    onStart: (() -> Unit)?,
    onEnd: (() -> Unit)?,
    background: @Composable (SwipeSide) -> Unit,
    content: @Composable () -> Unit
) {
    val start by rememberUpdatedState(onStart)
    val end by rememberUpdatedState(onEnd)
    val haptic = LocalHapticFeedback.current
    val swipe = rememberSwipeToDismissBoxState(confirmValueChange = { v ->
        val act = when (v) { SwipeToDismissBoxValue.StartToEnd -> start
            SwipeToDismissBoxValue.EndToStart -> end
            else -> null }
        act?.let {
            haptic.performHapticFeedback(HapticFeedbackType.Confirm)
            it()
        }
        false
    })
    SwipeToDismissBox(
        state = swipe,
        enableDismissFromStartToEnd = onStart != null,
        enableDismissFromEndToStart = onEnd != null,
        backgroundContent = {
            background(
                when (swipe.dismissDirection) { SwipeToDismissBoxValue.StartToEnd -> SwipeSide.Start
                    SwipeToDismissBoxValue.EndToStart -> SwipeSide.End
                    else -> SwipeSide.None }
            )
        },
        content = { content() },
    )
}

// Pull down to refresh a scrolling list.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PullToRefresh(
    refreshing: Boolean,
    onRefresh: () -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable BoxScope.() -> Unit
) =
    PullToRefreshBox(refreshing, onRefresh, modifier, content = content)

// A row dragged sideways that acts on release: onRelease gets the offset where the finger let go, then the row springs
// back. background gets the side being dragged and that offset (live while pressed).
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DragSwipeRow(
    onRelease: (Float) -> Unit,
    modifier: Modifier = Modifier,
    background: @Composable (SwipeSide, Float) -> Unit,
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
        onDismiss = { scope.launch { state.reset() } },
        backgroundContent = {
            val side = when (state.dismissDirection) { SwipeToDismissBoxValue.StartToEnd -> SwipeSide.Start
                SwipeToDismissBoxValue.EndToStart -> SwipeSide.End
                else -> SwipeSide.None }
            background(side, if (pressed) state.requireOffset() else released)
        },
        content = { content() },
    )
}

typealias SideDrawerState = DrawerState

@Composable
fun rememberSideDrawer(): SideDrawerState = rememberDrawerState(DrawerValue.Closed)

// Opens the drawer with the token enter motion.
suspend fun SideDrawerState.openWithMotion() = animateTo(
    DrawerValue.Open,
    tween(Tokens.motionDuration, easing = Tokens.motionEaseIn)
)

// A side drawer on av.bg up to the sidebar width; it closes with the token motion and swipes only while open.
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
                        drawerContainerColor = av.bg,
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
        lines = 1,
        metaLines = 1,
        trailing = trailing,
        modifier = modifier,
        onClick = onClick,
        toggle = toggle
    )
}
