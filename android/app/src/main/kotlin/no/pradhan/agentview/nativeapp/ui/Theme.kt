package no.pradhan.agentview.nativeapp.ui

import io.github.anshuman13.tilework.TextOptions
import io.github.anshuman13.tilework.ThemeMode
import io.github.anshuman13.tilework.TileworkTheme
import io.github.anshuman13.tilework.colors.TileworkColors
import io.github.anshuman13.tilework.readingDensity
import io.github.anshuman13.tilework.R as TileworkR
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
import androidx.compose.ui.unit.sp
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import no.pradhan.agentview.nativeapp.ui.colors.AvColors
import no.pradhan.agentview.nativeapp.ui.colors.DarkColors
import no.pradhan.agentview.nativeapp.ui.colors.LightColors
import no.pradhan.agentview.nativeapp.ui.colors.Looks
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
val AppFont = variable(TileworkR.font.tilework_inter, FONT_LIGHT, FONT_REGULAR, FONT_MEDIUM, FONT_SEMIBOLD, FONT_BOLD)
val MonoFont = variable(TileworkR.font.tilework_jetbrains_mono, FONT_REGULAR, FONT_MEDIUM, FONT_BOLD)

// A dialog that fills the screen is a window of its own, with icons of its own.
@Composable
fun DialogBarIcons() {
    val window = (LocalView.current.parent as? DialogWindowProvider)?.window ?: return
    val view = LocalView.current
    val light = av.bg.luminance() >= MIDDLE
    SideEffect {
        WindowCompat.getInsetsController(window, view).run {
            isAppearanceLightStatusBars = light
            isAppearanceLightNavigationBars = light
        }
    }
}

private const val MIDDLE = 0.5f

// A look has Tilework's colours. The ones only Mekk has stay its own, but an agent is grey and what needs you has the
// amber of that look.
private fun AvColors.inLook(look: TileworkColors) =
    copy(base = look, agent = look.fgMuted, needsYou = look.modified)

// look: a name in Looks, or empty for Mekk's own black and white.
@Composable
fun AgentViewTheme(theme: String = "", look: String = "", content: @Composable () -> Unit) {
    val mode = when (theme) {
        "dark" -> ThemeMode.Dark
        "light" -> ThemeMode.Light
        else -> ThemeMode.System
    }
    val dark = mode == ThemeMode.Dark || mode == ThemeMode.System && isSystemInDarkTheme()
    val own = if (dark) DarkColors else LightColors
    val picked = Looks[look]?.let { if (dark) it.dark else it.light }
    val c = remember(own, picked) { if (picked == null) own else own.inLook(picked) }
    val text = TextOptions(transcriptText.scale, (codeFontSize + 1).sp, codeWrap)
    TileworkTheme(c.base, c.base, mode, text = text) { CompositionLocalProvider(LocalAv provides c, content = content) }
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

// LocalDensity for the transcript: text in it follows the picked size, icons and spacing stay as they are.
@Composable
fun transcriptDensity(): Density = readingDensity()
