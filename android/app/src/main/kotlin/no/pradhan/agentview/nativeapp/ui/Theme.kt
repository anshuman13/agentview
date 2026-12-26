package no.pradhan.agentview.nativeapp.ui

import android.app.Activity
import android.view.Window
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.text.selection.LocalTextSelectionColors
import androidx.compose.foundation.text.selection.TextSelectionColors
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import no.pradhan.agentview.nativeapp.R
import no.pradhan.agentview.nativeapp.ui.colors.AvColors
import no.pradhan.agentview.nativeapp.ui.colors.DarkColors
import no.pradhan.agentview.nativeapp.ui.colors.LightColors
import kotlin.math.roundToInt

private const val FONT_LIGHT = 300
private const val FONT_REGULAR = 400
private const val FONT_MEDIUM = 500
private const val FONT_SEMIBOLD = 600
private const val FONT_BOLD = 700

val LocalAv = staticCompositionLocalOf { DarkColors }
val av: AvColors @Composable get() = LocalAv.current

@OptIn(ExperimentalTextApi::class)
private fun variable(res: Int, vararg weights: Int) = FontFamily(
    weights.map {
        Font(res, FontWeight(it), variationSettings = FontVariation.Settings(FontVariation.weight(it)))
    }
)
val AppFont = variable(R.font.inter, FONT_LIGHT, FONT_REGULAR, FONT_MEDIUM, FONT_SEMIBOLD, FONT_BOLD)
val MonoFont = variable(R.font.jetbrains_mono, FONT_REGULAR, FONT_MEDIUM, FONT_BOLD)

private val typography = Typography(
    displayLarge = Type.largeTitle, displayMedium = Type.display, displaySmall = Type.title,
    headlineLarge = Type.largeTitle, headlineMedium = Type.display, headlineSmall = Type.title,
    titleLarge = Type.title, titleMedium = Type.headline, titleSmall = Type.headline,
    bodyLarge = Type.body, bodyMedium = Type.meta, bodySmall = Type.caption,
    labelLarge = Type.callout, labelMedium = Type.label, labelSmall = Type.label,
)

// Status and navigation icons that can be read on the page behind them.
@Composable
private fun BarIcons(window: Window, dark: Boolean) {
    val view = LocalView.current
    SideEffect {
        WindowCompat.getInsetsController(window, view).run {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }
}

// A dialog that fills the screen is a window of its own, with icons of its own.
@Composable
fun DialogBarIcons() {
    val window = (LocalView.current.parent as? DialogWindowProvider)?.window ?: return
    BarIcons(window, av.bg.luminance() < MIDDLE)
}

private const val MIDDLE = 0.5f

@Composable
fun AgentViewTheme(theme: String = "", content: @Composable () -> Unit) {
    val dark = when (theme) { "dark" -> true
        "light" -> false
        else -> isSystemInDarkTheme() }
    val c = if (dark) DarkColors else LightColors
    val base = if (dark) darkColorScheme() else lightColorScheme()
    val scheme = base.copy(
        primary = c.accent, onPrimary = c.onPrimary,
        primaryContainer = c.primaryContainer, onPrimaryContainer = c.onPrimaryContainer,
        secondary = c.fgMuted, onSecondary = c.bg,
        secondaryContainer = c.accentSoft, onSecondaryContainer = c.onSecondaryContainer,
        tertiary = c.agent, onTertiary = c.onAgent,
        tertiaryContainer = c.agentContainer, onTertiaryContainer = c.onAgentContainer,
        error = c.err, onError = c.onErr, errorContainer = c.errContainer, onErrorContainer = c.onErrContainer,
        background = c.bg, onBackground = c.fg, surface = c.bg, onSurface = c.fg,
        surfaceVariant = c.sunken, onSurfaceVariant = c.fgMuted,
        surfaceContainerLowest = c.containerLowest, surfaceContainerLow = c.containerLow, surfaceContainer = c.surface,
        surfaceContainerHigh = c.raised, surfaceContainerHighest = c.sunken,
        surfaceBright = c.raised, surfaceDim = c.bg,
        inverseSurface = c.inverseSurface, inverseOnSurface = c.inverseOnSurface, inversePrimary = c.inversePrimary,
        outline = c.borderStrong, outlineVariant = c.border, scrim = c.scrim, surfaceTint = Color.Transparent,
    )
    val view = LocalView.current
    if (!view.isInEditMode) BarIcons((view.context as Activity).window, dark)
    val selection = TextSelectionColors(handleColor = c.accent, backgroundColor = c.accentSoft)
    CompositionLocalProvider(LocalAv provides c, LocalTextSelectionColors provides selection) {
        MaterialTheme(colorScheme = scheme, typography = typography, content = content)
    }
}

private const val SMALL = 0.875f
private const val LARGE = 1.125f

// The transcript's text size from Settings > Appearance, on top of Android's own font size.
enum class TextSize(val key: String, val label: String, val scale: Float) {
    Small("small", "Small", SMALL),
    Medium("medium", "Medium", 1f),
    Large("large", "Large", LARGE)
}

var transcriptText by mutableStateOf(TextSize.Medium)

// Android's font scale is a curve (large text grows less), so this scales the curve's result instead of
// passing a bigger font scale to a plain Density, which would lose the curve.
internal data class ScaledDensity(private val base: Density, private val scale: Float) : Density by base {
    override val fontScale get() = base.fontScale * scale
    override fun TextUnit.toDp(): Dp = with(base) { toDp() } * scale
    override fun TextUnit.toPx(): Float = with(base) { toPx() } * scale
    override fun TextUnit.roundToPx(): Int = toPx().roundToInt()
    override fun Dp.toSp(): TextUnit = with(base) { (this@toSp / scale).toSp() }
    override fun Float.toSp(): TextUnit = with(base) { (this@toSp / scale).toSp() }
    override fun Int.toSp(): TextUnit = toFloat().toSp()
}

// LocalDensity for the transcript: text in it follows the picked size, icons and spacing stay as they are.
@Composable
fun transcriptDensity(): Density {
    val base = LocalDensity.current
    val size = transcriptText
    return remember(base, size) { if (size == TextSize.Medium) base else ScaledDensity(base, size.scale) }
}
