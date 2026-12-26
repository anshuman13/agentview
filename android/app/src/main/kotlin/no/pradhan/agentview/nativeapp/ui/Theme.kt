package no.pradhan.agentview.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.unit.sp
import io.github.anshuman13.tilework.TextOptions
import io.github.anshuman13.tilework.ThemeMode
import io.github.anshuman13.tilework.TileworkTheme
import io.github.anshuman13.tilework.colors.ThemeColors
import io.github.anshuman13.tilework.colors.Themes

private const val CODE_FONT_MIN = 11
private const val CODE_FONT_MAX = 16
private const val CODE_FONT_DEFAULT = 13
private const val SMALL = 0.875f
private const val LARGE = 1.125f

// Tilework's theme with this id. Mekk opens in its black and white.
fun themeOf(id: String): ThemeColors = Themes.byId(id) ?: Themes.Ink

// mode: "dark", "light" or empty for the phone's own.
@Composable
fun AgentViewTheme(mode: String = "", theme: String = "", content: @Composable () -> Unit) {
    val shown = when (mode) {
        "dark" -> ThemeMode.Dark
        "light" -> ThemeMode.Light
        else -> ThemeMode.System
    }
    val text = TextOptions(transcriptText.scale, (codeFontSize + 1).sp, codeWrap)
    TileworkTheme(themeOf(theme), shown, text = text, content = content)
}

// The transcript's text size from Settings > Appearance, on top of Android's own font size.
enum class TextSize(val key: String, val label: String, val scale: Float) {
    Small("small", "Small", SMALL),
    Medium("medium", "Medium", 1f),
    Large("large", "Large", LARGE)
}

var transcriptText by mutableStateOf(TextSize.Medium)

// Code font size from Settings > Appearance, in web px (11 to 16, default 13, which is 14 sp here).
val CODE_FONT_SIZES = (CODE_FONT_MIN..CODE_FONT_MAX).toList()
var codeFontSize by mutableIntStateOf(CODE_FONT_DEFAULT)

// Wrap long lines in code, from the same page: code blocks and diffs wrap instead of scrolling sideways.
var codeWrap by mutableStateOf(false)
