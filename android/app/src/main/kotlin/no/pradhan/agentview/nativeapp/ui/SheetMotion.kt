@file:Suppress("INVISIBLE_MEMBER", "INVISIBLE_REFERENCE")

package no.pradhan.agentview.nativeapp.ui

import android.provider.Settings
import androidx.compose.animation.AnimatedContentTransitionScope
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MotionScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.IntOffset

private const val ZOOM_FROM = 0.92f

// Shared sheet motion (web .ui-motion): ModalBottomSheet takes its slide and scrim fade from the theme's MotionScheme,
// which material3 1.4 keeps internal, hence the suppression. Animator scale 0 makes it instant.
private class TokenMotion(private val still: Boolean) : MotionScheme {
    private fun <T> spec(): FiniteAnimationSpec<T> = if (still) {
        snap()
    } else {
        tween(
            Tokens.motionDuration,
            easing = Tokens.motionEaseIn
        )
    }
    override fun <T> defaultSpatialSpec() = spec<T>()
    override fun <T> fastSpatialSpec() = spec<T>()
    override fun <T> slowSpatialSpec() = spec<T>()
    override fun <T> defaultEffectsSpec() = spec<T>()
    override fun <T> fastEffectsSpec() = spec<T>()
    override fun <T> slowEffectsSpec() = spec<T>()
}

// True when the animator duration scale is 0: token motion is then instant.
@Composable
internal fun motionOff(): Boolean {
    val resolver = LocalContext.current.contentResolver
    return remember(resolver) { Settings.Global.getFloat(resolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f }
}

// ModalNavigationDrawer's open() and close(), which its scrim tap calls, read defaultSpatialSpec; the swipe settle
// keeps the app's motion.
private class DrawerCloseMotion(app: MotionScheme, private val still: Boolean) : MotionScheme by app {
    override fun <T> defaultSpatialSpec(): FiniteAnimationSpec<T> = if (still) {
        snap()
    } else {
        tween(
            Tokens.motionDuration,
            easing = Tokens.motionEaseOut
        )
    }
}

// Runs `sheet` under the token motion; `keep` puts the app's motion back for the sheet's content.
@Composable
internal fun SheetMotion(sheet: @Composable (keep: @Composable (@Composable () -> Unit) -> Unit) -> Unit) {
    val still = motionOff()
    WithMotion({ remember(still) { TokenMotion(still) } }, sheet)
}

// Runs `drawer` so DrawerState.close() is the 250 ms token close; `keep` puts the app's motion back for its content.
@Composable
internal fun DrawerMotion(drawer: @Composable (keep: @Composable (@Composable () -> Unit) -> Unit) -> Unit) {
    val still = motionOff()
    WithMotion({ app -> remember(app, still) { DrawerCloseMotion(app, still) } }, drawer)
}

@Composable
private fun WithMotion(
    scheme: @Composable (app: MotionScheme) -> MotionScheme,
    content: @Composable (keep: @Composable (@Composable () -> Unit) -> Unit) -> Unit
) {
    val m = MaterialTheme
    val colors = m.colorScheme
    val shapes = m.shapes
    val type = m.typography
    val app = m.motionScheme
    MaterialTheme(colors, scheme(app), shapes, type) {
        content { inner -> MaterialTheme(colors, app, shapes, type, inner) }
    }
}

// The push between a list and its detail for AnimatedContent over a nullable key: the detail (non-null target) slides
// in
// from the right over the list and back out on back; `zoom` scales from 0.92 instead (web: the sk-zoom view
// transition). The detail draws on top both ways; `still` (motionOff) makes it instant.
internal fun <S> AnimatedContentTransitionScope<S?>.pushTransition(
    still: Boolean,
    zoom: Boolean = false
): ContentTransform {
    val opening = targetState != null
    val ease = if (opening) Tokens.motionEaseIn else Tokens.motionEaseOut
    val fade = tween<Float>(Tokens.motionDuration, easing = ease)
    val slide = tween<IntOffset>(Tokens.motionDuration, easing = ease)
    return when {
        still -> EnterTransition.None togetherWith ExitTransition.None
        zoom && opening -> (scaleIn(fade, ZOOM_FROM) + fadeIn(fade)) togetherWith ExitTransition.None
        zoom -> EnterTransition.None togetherWith (scaleOut(fade, ZOOM_FROM) + fadeOut(fade))
        opening -> (slideInHorizontally(slide) { it } + fadeIn(fade)) togetherWith fadeOut(fade)
        else -> fadeIn(fade) togetherWith (slideOutHorizontally(slide) { it } + fadeOut(fade))
    }.apply { targetContentZIndex = if (opening) 1f else -1f }
}
