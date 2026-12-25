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
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.roundToIntRect
import kotlinx.serialization.json.JsonPrimitive

// One text or content description that shows, in the pixels of the screen.
data class Mark(val text: String, val described: Boolean, val bounds: IntRect, val tap: Boolean) {
    // Where the letter at an index is drawn, for a tap on a word in a longer text. Main thread only.
    var letter: (Int) -> IntRect? = { null }

    override fun toString() = "${bounds.left} ${bounds.top} ${bounds.width} ${bounds.height} " +
        "${if (tap) "tap " else ""}${if (described) "description" else "text"} ${JsonPrimitive(text)}"
}

// A window of the app: the screen itself, a dialog, a sheet or a menu.
class ShownWindow(val view: View, val focused: Boolean, val marks: List<Mark>)

// The app's windows from back to front.
fun shownWindows(): List<ShownWindow> {
    check(Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) { "reading the screen needs Android 10 or newer" }
    return WindowInspector.getGlobalWindowViews().filter { it.windowVisibility == View.VISIBLE }.map { window ->
        val marks = composeRoots(window).flatMap(::marks)
        ShownWindow(
            window,
            window.hasWindowFocus(),
            marks.sortedWith(compareBy({ it.bounds.top }, { it.bounds.left }))
        )
    }
}

// `window <n>` with a line for each text under it: left, top, width and height, `tap` when a tap does something,
// `text` or `description`, and the text in quotes.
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

private fun marks(root: ViewRootForTest): List<Mark> {
    val at = IntArray(2).also(root.view::getLocationOnScreen)
    val out = mutableListOf<Mark>()

    // Unmerged, so that each text in a row has its own place; a tap on it reaches the row around it.
    fun visit(node: SemanticsNode, tapAround: Boolean) {
        val tap = when {
            SemanticsProperties.Disabled in node.config -> false
            else -> tapAround || SemanticsActions.OnClick in node.config
        }
        val bounds = node.boundsInRoot.roundToIntRect().translate(at[0], at[1])
        // Scrolled out of sight leaves nothing of the bounds, which are cut to what shows.
        if (node.layoutInfo.isPlaced && !bounds.isEmpty) {
            texts(node).forEach { text ->
                out += Mark(text, described = false, bounds, tap).apply {
                    letter = { i -> letter(node, i)?.translate(at[0], at[1])?.takeIf(bounds::overlaps) }
                }
            }
            node.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty().filter { it.isNotBlank() }
                .forEach { out += Mark(it, described = true, bounds, tap) }
        }
        node.children.forEach { visit(it, tap) }
    }
    visit(root.semanticsOwner.unmergedRootSemanticsNode, false)
    return out
}

private fun texts(node: SemanticsNode): List<String> {
    val typed = node.config.getOrNull(SemanticsProperties.EditableText)
    return (node.config.getOrNull(SemanticsProperties.Text).orEmpty() + listOfNotNull(typed))
        .map { it.text }.filter { it.isNotBlank() }
}

// In the pixels of the root.
private fun letter(node: SemanticsNode, index: Int): IntRect? {
    val layouts = mutableListOf<TextLayoutResult>()
    node.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(layouts)
    val layout = layouts.firstOrNull()?.takeIf { index < it.layoutInput.text.length } ?: return null
    return layout.getBoundingBox(index).translate(node.positionInRoot).roundToIntRect()
}
