package no.pradhan.agentview.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import kotlin.math.roundToInt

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
