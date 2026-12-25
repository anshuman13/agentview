package no.pradhan.agentview.nativeapp.bridge

import androidx.compose.ui.geometry.Rect
import kotlinx.serialization.json.JsonPrimitive
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.roundToInt

enum class Side {
    Left,
    Top,
    Right,
    Bottom;

    // How far `area` reaches past this side of `clip`.
    fun past(area: Rect, clip: Rect): Float = when (this) {
        Left -> clip.left - area.left
        Top -> clip.top - area.top
        Right -> area.right - clip.right
        Bottom -> area.bottom - clip.bottom
    }
}

// A text, or with `control` an icon or a button, in dp. `area` is the whole of it, also what is cut, and `scrolls` the
// sides to which the area it is in scrolls on.
data class Shown(
    val text: String,
    val area: Rect,
    val clip: Rect,
    val scrolls: Set<Side> = emptySet(),
    val control: Boolean = false,
    val shortened: Boolean = false
) {
    val visible get() = area.intersect(clip)

    // The sides where it is cut, whether or not it can be scrolled in.
    val past get() = Side.entries.filter { it.past(area, clip) > SLACK }
}

// In dp: less is rounding.
private const val SLACK = 1f
private const val MIN_WIDTH = 2f
private const val MIN_HEIGHT = 0.25f

private fun Shown.told(scale: Float) = listOf(area.left, area.top, area.width, area.height)
    .joinToString(" ") { (it * scale).roundToInt().toString() } + " ${JsonPrimitive(text)}"

private fun Shown.isCopyOf(other: Shown) = text == other.text &&
    abs(area.left - other.area.left) < SLACK && abs(area.top - other.area.top) < SLACK

private fun Shown.overlaps(other: Shown): Boolean {
    val both = visible.intersect(other.visible)
    return both.width > MIN_WIDTH && both.height > MIN_HEIGHT * min(area.height, other.area.height)
}

// What is wrong with the layout, by the Mac's rules (desktop/app/src/shell/words/inspect.rs, both held by
// shared/fixtures/layout-problems.json). A line for each: first what is cut, then overlaps, what is past the window's
// edge and what is shortened. `scale` is the pixels of a dp when the places are to be told in pixels.
fun problems(window: Rect, shown: List<Shown>, scale: Float = 1f): List<String> {
    val seen = mutableListOf<Shown>()
    shown.filter { it.visible.width >= SLACK && it.visible.height >= SLACK }
        .forEach { s -> if (seen.none(s::isCopyOf)) seen += s }

    fun lines(kind: String, sides: (Shown) -> List<Side>) = seen.mapNotNull { s ->
        val names = (sides(s) - s.scrolls).joinToString(" ") { it.name.lowercase() }
        if (names.isEmpty()) null else "$kind ${s.told(scale)} $names"
    }

    fun atWindow(s: Shown, side: Side) = side.past(s.clip, window) >= -SLACK
    val texts = seen.filter { !it.control }
    return lines("cut") { s -> if (s.control) emptyList() else s.past.filter { !atWindow(s, it) } } +
        texts.flatMapIndexed { i, s ->
            texts.drop(i + 1).filter(s::overlaps).map { "overlap ${s.told(scale)} with ${it.told(scale)}" }
        } +
        lines("outside") { s -> s.past.filter { atWindow(s, it) } } +
        texts.filter { it.shortened }.map { "shortened ${it.told(scale)}" }
}
