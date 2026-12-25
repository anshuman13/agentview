package no.pradhan.agentview.nativeapp.bridge

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.LayoutInfo
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.platform.InspectableValue
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.ScrollAxisRange
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.toOffset
import androidx.compose.ui.unit.toSize
import java.util.Collections
import java.util.IdentityHashMap
import kotlin.math.abs

// The layout mistakes of each window, as `problems` says them, in the pixels of the screen like `read`. Nothing when
// there are none. Main thread only.
fun inspectScreen(): String {
    val windows = shownWindows()
    if (windows.none { it.focused }) {
        throw Refused(NOT_FOUND, "the app is not in front: a system dialog or another app is")
    }
    val screen = frame(windows.first().view).let { Rect(it.topLeft.toOffset(), it.size.toSize()) }
    return windows.flatMap { window ->
        val at = frame(window.view).let { Rect(it.topLeft.toOffset(), it.size.toSize()) }
        val scale = window.view.resources.displayMetrics.density
        val shown = composeRoots(window.view).flatMap { Look(it, at.intersect(screen)).shown() }
            .map { it.copy(area = it.area.over(scale), clip = it.clip.over(scale)) }
        problems(screen.over(scale), shown, scale)
    }.joinToString("\n")
}

private fun Rect.over(scale: Float) = Rect(left / scale, top / scale, right / scale, bottom / scale)

private fun Rect.at(side: Side) = when (side) {
    Side.Left -> left
    Side.Top -> top
    Side.Right -> right
    Side.Bottom -> bottom
}

// What scrolls, by what shows of it, and the sides to which it goes on.
private class Scroller(val visible: Rect, val sides: Set<Side>)

private class Found(val shown: Shown, val order: Int)

// An opaque background, drawn just before the node with this number.
private class Cover(val area: Rect, val order: Int)

// One reading of a tree, in pixels. `limit` is what the window and the screen leave of it.
private class Look(private val root: ViewRootForTest, private val limit: Rect) {
    private val at = IntArray(2).also(root.view::getLocationOnScreen).let { Offset(it[0].toFloat(), it[1].toFloat()) }
    private val found = mutableListOf<Found>()
    private val covers = mutableListOf<Cover>()
    private val looked = Collections.newSetFromMap(IdentityHashMap<LayoutInfo, Boolean>())
    private var order = 0

    // Without what a background drawn later hides, as a page behind another.
    fun shown(): List<Shown> {
        visit(root.semanticsOwner.unmergedRootSemanticsNode, emptyList())
        return found.filter { f ->
            covers.none { it.order > f.order && it.area.contains(f.shown.visible.center) }
        }.map { it.shown }
    }

    private fun visit(node: SemanticsNode, around: List<Scroller>) {
        val here = ++order
        val first = found.size
        if (node.layoutInfo.isPlaced && node.layoutInfo.isAttached) {
            cover(node.layoutInfo)
            texts(node, around).forEach { found += Found(it, here) }
        }
        val scrollers = around + listOfNotNull(scroller(node))
        node.children.forEach { visit(it, scrollers) }
        if (node.layoutInfo.isPlaced && SemanticsActions.OnClick in node.config) {
            val inside = found.drop(first).map { it.shown }
            // What is in a button says so itself.
            if (inside.all { it.past.isEmpty() }) {
                val name = inside.joinToString(" ") { it.text }.ifEmpty { "a button without text" }
                found += Found(control(node, name, around), here)
            }
        }
    }

    // The backgrounds of a node and of those around it that are not known yet. They have no semantics of their own,
    // and Compose names them only with `isDebugInspectorInfoEnabled` (BridgeStart).
    private fun cover(info: LayoutInfo) {
        generateSequence(info) { it.parentInfo }.takeWhile(looked::add).forEach { node ->
            node.getModifierInfo().forEach {
                val modifier = it.modifier as? InspectableValue
                val color = modifier?.takeIf { m -> m.nameFallback == "background" }?.valueOverride as? Color
                if (color?.alpha == 1f && it.coordinates.isAttached) {
                    covers += Cover(it.coordinates.boundsInRoot().translate(at), order)
                }
            }
        }
    }

    private fun scroller(node: SemanticsNode): Scroller? {
        fun sides(range: ScrollAxisRange?, back: Side, on: Side): List<Side> {
            if (range == null) return emptyList()
            val (start, end) = if (range.reverseScrolling) on to back else back to on
            return listOfNotNull(
                start.takeIf { range.value() > 0f },
                end.takeIf { range.value() < range.maxValue() }
            )
        }
        val across = node.config.getOrNull(SemanticsProperties.HorizontalScrollAxisRange)
        val down = node.config.getOrNull(SemanticsProperties.VerticalScrollAxisRange)
        val sides = sides(across, Side.Left, Side.Right) + sides(down, Side.Top, Side.Bottom)
        return if (sides.isEmpty()) null else Scroller(visible(node.boundsInRoot), sides.toSet())
    }

    private fun visible(inRoot: Rect) = inRoot.translate(at).intersect(limit)

    // `box` is where it is laid out and `inRoot` what is left of that. The sides that cut nothing are the window's.
    private fun shown(text: String, area: Rect, box: Rect, inRoot: Rect, around: List<Scroller>, cuts: Boolean): Shown {
        val left = inRoot.translate(at)

        fun side(side: Side) = when {
            cuts || side.past(box, left) > 0f -> left.at(side)
            else -> limit.at(side)
        }
        val clip = Rect(side(Side.Left), side(Side.Top), side(Side.Right), side(Side.Bottom)).intersect(limit)
        // A box that moves along with a list still cuts its text, so only the list's own edge counts.
        val scrolls = around.flatMap { s -> s.sides.filter { abs(s.visible.at(it) - clip.at(it)) <= 1f } }
        return Shown(text, area, clip, scrolls.toSet())
    }

    private fun control(node: SemanticsNode, name: String, around: List<Scroller>): Shown {
        val box = Rect(node.positionInRoot, node.size.toSize()).translate(at)
        return shown(name, box, box, node.boundsInRoot, around, cuts = false).copy(control = true)
    }

    private fun texts(node: SemanticsNode, around: List<Scroller>): List<Shown> {
        if (visible(node.boundsInRoot).run { width <= 0f || height <= 0f }) return emptyList()
        val described = node.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty()
            .filter { it.isNotBlank() }.map { control(node, it, around) }
        val (glyphs, words) = saidBy(node).partition(::isGlyph)
        val icons = glyphs.mapNotNull(::iconName).map { control(node, "icon $it", around) }
        return described + icons + words.map { text(node, it, around) }
    }

    private fun text(node: SemanticsNode, text: String, around: List<Scroller>): Shown {
        // Inside all modifiers: a tap on a text with a padding around it takes in the padding.
        val inner = node.layoutInfo.coordinates
        val size = inner.size.toSize()

        fun placed(r: Rect) = Rect(inner.localToRoot(r.topLeft), inner.localToRoot(r.bottomRight)).translate(at)
        val box = placed(Rect(Offset.Zero, size))
        // Compose gives a wrong layout for a text without a font size.
        val layout = layoutOf(node)?.takeIf { it.layoutInput.style.fontSize.isSp }
        // A field scrolls along with what is typed.
        if (layout == null || SemanticsProperties.EditableText in node.config) {
            return shown(text, box, box, inner.boundsInRoot(), around, cuts = false)
        }
        val letters = letters(layout, size)
        val cuts = layout.layoutInput.overflow != TextOverflow.Visible &&
            (layout.hasVisualOverflow || letters.area.width > size.width)
        return shown(text, placed(letters.area), box, inner.boundsInRoot(), around, cuts)
            .copy(shortened = letters.shortened)
    }
}

private const val ABOVE = 0.8f
private const val BELOW = 0.2f
private val ELLIPSES = setOf(TextOverflow.Ellipsis, TextOverflow.StartEllipsis, TextOverflow.MiddleEllipsis)

private class Letters(val area: Rect, val shortened: Boolean)

// From the top of a tall letter in the first line to the bottom of a hanging one in the last, without the room of the
// line height, in a text laid out in `size`.
private fun letters(layout: TextLayoutResult, size: Size): Letters {
    val input = layout.layoutInput
    val em = with(input.density) { input.style.fontSize.toPx() }
    val top = layout.firstBaseline - ABOVE * em
    return if (input.softWrap) wrapped(layout, size, top, em) else unwrapped(layout, size, top, em)
}

private fun wrapped(layout: TextLayoutResult, size: Size, top: Float, em: Float): Letters {
    val lines = 0 until layout.lineCount
    val left = lines.minOf { lineLeft(layout, it, size.width) }
    val right = lines.maxOf { lineLeft(layout, it, size.width) + lineWidth(layout, it) }
    val bottom = layout.lastBaseline + BELOW * em
    if (lines.any(layout::isLineEllipsized)) {
        return Letters(Rect(left.coerceAtLeast(0f), top, right.coerceAtMost(size.width), bottom), true)
    }
    // The lines past the last one allowed have no place: one more stands for them.
    val missing = layout.multiParagraph.didExceedMaxLines
    return Letters(Rect(left, top, right, if (missing) maxOf(bottom, size.height) + em else bottom), false)
}

private fun lineWidth(layout: TextLayoutResult, line: Int) = layout.getLineRight(line) - layout.getLineLeft(line)

// Compose tells the lines in all the width the text could take. In its own box, `width` wide, a line in the middle or
// at the end keeps the same share of the free room on its left.
private fun lineLeft(layout: TextLayoutResult, line: Int, width: Float): Float {
    val left = layout.getLineLeft(line)
    val free = layout.multiParagraph.width - lineWidth(layout, line)
    return if (free > 0f) left / free * (width - lineWidth(layout, line)) else left
}

// Compose tells the lines of such a text as if it did wrap.
private fun unwrapped(layout: TextLayoutResult, size: Size, top: Float, em: Float): Letters {
    val input = layout.layoutInput
    val width = layout.multiParagraph.maxIntrinsicWidth
    val oneLine = input.overflow in ELLIPSES
    val shortened = oneLine && width > size.width
    val more = if (oneLine) 0 else input.text.count { it == '\n' }
    val bottom = layout.firstBaseline + more * (layout.getLineBottom(0) - layout.getLineTop(0)) + BELOW * em
    return Letters(Rect(0f, top, if (shortened) size.width else width, bottom), shortened)
}
