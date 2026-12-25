package no.pradhan.agentview.nativeapp.bridge

import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.view.inspector.WindowInspector
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.roundToIntRect
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.ui.Codicons

enum class Kind { Text, Description, Icon }

// One text, content description or icon that shows, in the pixels of the screen. An icon's text is its name.
data class Mark(val text: String, val kind: Kind, val bounds: IntRect, val tap: Boolean) {
    val said get() = if (kind == Kind.Icon) "icon $text" else text

    // Where the letter at an index is drawn, for a tap on a word in a longer text. Main thread only.
    var letter: (Int) -> IntRect? = { null }

    override fun toString() = "${bounds.left} ${bounds.top} ${bounds.width} ${bounds.height} " +
        "${if (tap) "tap " else ""}${kind.name.lowercase()} ${JsonPrimitive(text)}"
}

// A window of the app: the screen itself, a dialog, a sheet or a menu.
class ShownWindow(val view: View, val focused: Boolean, val marks: List<Mark>)

// The app's windows from back to front.
fun shownWindows(): List<ShownWindow> {
    check(Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) { "reading the screen needs Android 10 or newer" }
    return WindowInspector.getGlobalWindowViews().filter { it.windowVisibility == View.VISIBLE }.map { window ->
        val marks = composeRoots(window).flatMap { marks(it, frame(window)) }
        ShownWindow(
            window,
            window.hasWindowFocus(),
            marks.sortedWith(compareBy({ it.bounds.top }, { it.bounds.left }))
        )
    }
}

// `window <n>` with a line for each text and icon under it: left, top, width and height, `tap` when a tap does
// something, `text`, `description` or `icon`, and the text or the icon's name in quotes.
fun readScreen(windows: List<ShownWindow> = shownWindows()): String = buildList {
    windows.forEachIndexed { i, window ->
        add("window ${i + 1}")
        window.marks.forEach { add(it.toString()) }
    }
    if (windows.none { it.focused }) {
        add("Not read: the app is not in front. A system dialog or another app is, and its text cannot be read here.")
    }
}.joinToString("\n")

fun composeRoots(view: View): List<ViewRootForTest> = when {
    !view.isShown -> emptyList()
    else -> listOfNotNull(view as? ViewRootForTest) +
        (view as? ViewGroup)?.let { group -> (0 until group.childCount).flatMap { composeRoots(group.getChildAt(it)) } }
            .orEmpty()
}

fun frame(view: View): IntRect {
    val at = IntArray(2).also(view::getLocationOnScreen)
    return IntRect(IntOffset(at[0], at[1]), IntSize(view.width, view.height))
}

private fun marks(root: ViewRootForTest, window: IntRect): List<Mark> {
    val at = IntArray(2).also(root.view::getLocationOnScreen)
    val out = mutableListOf<Mark>()

    // Unmerged, so that each text in a row has its own place; a tap on it reaches the row around it.
    fun visit(node: SemanticsNode, tapAround: Boolean, describedAround: Boolean) {
        val tap = when {
            SemanticsProperties.Disabled in node.config -> false
            else -> tapAround || SemanticsActions.OnClick in node.config
        }
        val described = node.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty()
            .filter { it.isNotBlank() }
        // Cut to what shows: nothing is left of what is scrolled out of sight or lies beside the window, as a closed
        // side menu does.
        val bounds = node.boundsInRoot.roundToIntRect().translate(at[0], at[1]).intersect(window)
        if (node.layoutInfo.isPlaced && !bounds.isEmpty) {
            val (glyphs, words) = saidBy(node).partition(::isGlyph)
            words.forEach { text ->
                out += Mark(text, Kind.Text, bounds, tap).apply {
                    letter = { i -> letter(node, i)?.translate(at[0], at[1])?.takeIf(bounds::overlaps) }
                }
            }
            // The description around an icon already says what it is.
            val icons = if (describedAround) emptyList() else glyphs.mapNotNull(::iconName)
            icons.forEach { out += Mark(it, Kind.Icon, bounds, tap) }
            described.forEach { out += Mark(it, Kind.Description, bounds, tap) }
        }
        node.children.forEach { visit(it, tap, described.isNotEmpty()) }
    }
    visit(root.semanticsOwner.unmergedRootSemanticsNode, tapAround = false, describedAround = false)
    return out
}

// The icon font draws an icon as one letter from the range Unicode leaves to fonts. Several names can share it: the
// first is given, and `find` takes any of them.
private val ICONS = Codicons.codepoints.entries.reversed().associate { (name, code) -> code to name }

fun iconName(glyph: String): String? = ICONS[glyph[0].code]

fun isGlyph(text: String) = text.length == 1 && Character.getType(text[0]) == Character.PRIVATE_USE.toInt()

fun saidBy(node: SemanticsNode): List<String> {
    val typed = node.config.getOrNull(SemanticsProperties.EditableText)
    return (node.config.getOrNull(SemanticsProperties.Text).orEmpty() + listOfNotNull(typed))
        .map { it.text }.filter { it.isNotBlank() }
}

fun layoutOf(node: SemanticsNode): TextLayoutResult? {
    val layouts = mutableListOf<TextLayoutResult>()
    node.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(layouts)
    return layouts.firstOrNull()
}

// In the pixels of the root.
private fun letter(node: SemanticsNode, index: Int): IntRect? {
    val layout = layoutOf(node)?.takeIf { index < it.layoutInput.text.length } ?: return null
    return layout.getBoundingBox(index).translate(node.positionInRoot).roundToIntRect()
}
