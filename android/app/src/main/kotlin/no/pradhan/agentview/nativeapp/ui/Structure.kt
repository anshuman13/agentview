package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.NavigationRailItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.Dp

// App structure for feature packages: the scaffold, the side rail, the swipe row, pull to refresh and the divider,
// so features never import material3 (EnforceTest).

typealias ToastState = SnackbarHostState
typealias ToastResult = SnackbarResult

// The app frame: av.bg behind the content, the toast host and an optional bottom bar.
@Composable
fun AppScaffold(toast: ToastState, bottomBar: @Composable () -> Unit = {}, content: @Composable (PaddingValues) -> Unit) =
    Scaffold(containerColor = av.bg, contentColor = av.fg, snackbarHost = { Toast(toast) }, bottomBar = bottomBar, content = content)

class RailItem(val label: String, val selected: Boolean, val onClick: () -> Unit, val icon: @Composable () -> Unit)

// The tablet side rail: a muted label under each icon, the selected one on av.selected.
@Composable
fun NavRail(items: List<RailItem>) = NavigationRail(containerColor = av.surface) {
    val colors = NavigationRailItemDefaults.colors(
        selectedIconColor = av.onSecondaryContainer, selectedTextColor = av.fg, indicatorColor = av.selected,
        unselectedIconColor = av.fgMuted, unselectedTextColor = av.fgMuted,
    )
    items.forEach { d -> NavigationRailItem(selected = d.selected, onClick = d.onClick, icon = d.icon, label = { Text(d.label, style = Type.label) }, colors = colors) }
}

// An icon with a badge or dot at its top end.
@Composable
fun BadgedIcon(badge: @Composable () -> Unit, icon: @Composable () -> Unit) = BadgedBox(badge = { badge() }) { icon() }

// Text and icons inside take this colour unless they set their own.
@Composable
fun ContentColor(color: Color, content: @Composable () -> Unit) = CompositionLocalProvider(LocalContentColor provides color, content = content)

// A hairline rule in av.border (or the given colour).
@Composable
fun Divider(modifier: Modifier = Modifier, color: Color = av.border, thickness: Dp = Tokens.hairline) = HorizontalDivider(modifier, thickness, color)

enum class SwipeSide { None, Start, End }

// A row with a swipe action on each side; the row springs back after the action runs with a confirm haptic.
// background draws behind the row for the side being swiped (SwipeLabel).
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SwipeRow(onStart: (() -> Unit)?, onEnd: (() -> Unit)?, background: @Composable (SwipeSide) -> Unit, content: @Composable () -> Unit) {
    val start by rememberUpdatedState(onStart)
    val end by rememberUpdatedState(onEnd)
    val haptic = LocalHapticFeedback.current
    val swipe = rememberSwipeToDismissBoxState(confirmValueChange = { v ->
        val act = when (v) { SwipeToDismissBoxValue.StartToEnd -> start; SwipeToDismissBoxValue.EndToStart -> end; else -> null }
        act?.let { haptic.performHapticFeedback(HapticFeedbackType.Confirm); it() }
        false
    })
    SwipeToDismissBox(
        state = swipe,
        enableDismissFromStartToEnd = onStart != null,
        enableDismissFromEndToStart = onEnd != null,
        backgroundContent = {
            background(when (swipe.dismissDirection) { SwipeToDismissBoxValue.StartToEnd -> SwipeSide.Start; SwipeToDismissBoxValue.EndToStart -> SwipeSide.End; else -> SwipeSide.None })
        },
        content = { content() },
    )
}

// Pull down to refresh a scrolling list.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PullToRefresh(refreshing: Boolean, onRefresh: () -> Unit, modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) =
    PullToRefreshBox(refreshing, onRefresh, modifier, content = content)
