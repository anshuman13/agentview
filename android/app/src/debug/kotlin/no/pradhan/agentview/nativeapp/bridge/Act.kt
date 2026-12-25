package no.pradhan.agentview.nativeapp.bridge

import android.os.Build
import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowInsets
import android.view.WindowManager
import androidx.activity.OnBackPressedDispatcherOwner
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import kotlin.math.sign

private const val TAP_MS = 40L
private const val LONG_EXTRA_MS = 150L
private const val MOVES = 12
private const val MOVE_MS = 10L

// Longer than a finger may rest before Compose takes its speed as none, so a scroll ends where the finger does.
private const val REST_MS = 60L

// How much of the window a swipe crosses.
private const val SWIPE = 0.45f

// A point of the screen, the window it is in, and what was found there.
private class Spot(val window: View, val x: Float, val y: Float, val found: String = "") {
    override fun toString() = "${x.toInt()} ${y.toInt()}$found"
}

// The windows a finger reaches: the front one that takes the keys and what lies over it, such as a tooltip. What is
// behind a dialog is not. Android moves the focus itself a moment later, so the window's own flag decides.
private fun reached(): List<ShownWindow> {
    val windows = shownWindows()
    if (windows.none { it.focused }) {
        throw Refused(NOT_FOUND, "the app is not in front: a system dialog or another app is")
    }
    val front = windows.indexOfLast {
        val flags = (it.view.layoutParams as? WindowManager.LayoutParams)?.flags ?: 0
        flags and WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE == 0
    }
    return windows.drop(front.coerceAtLeast(0))
}

private fun frame(view: View): IntRect {
    val at = IntArray(2).also(view::getLocationOnScreen)
    return IntRect(IntOffset(at[0], at[1]), IntSize(view.width, view.height))
}

private fun locate(target: Target): Spot {
    val windows = reached()
    return when (target) {
        is Target.Middle -> frame(windows.first().view).center.let {
            Spot(windows.first().view, it.x.toFloat(), it.y.toFloat())
        }
        is Target.Point -> {
            val at = IntOffset(target.x.toInt(), target.y.toInt())
            val window = windows.lastOrNull { frame(it.view).contains(at) } ?: windows.first()
            Spot(window.view, target.x, target.y)
        }
        is Target.Label -> {
            val hit = find(target.text, windows.flatMap { it.marks })
            val window = windows.first { w -> w.marks.any { it === hit.mark } }
            // The letter's box can stick out of what shows of the text.
            val at = (hit.mark.letter(hit.at)?.intersect(hit.mark.bounds) ?: hit.mark.bounds).center
            val more = if (hit.others > 0) ", the first of ${hit.others + 1}" else ""
            Spot(window.view, at.x.toFloat(), at.y.toFloat(), ": ${hit.mark.text}$more")
        }
    }
}

// One finger on the glass. Each event is its own turn of the main thread, so the app can draw in between.
private class Finger(private val spot: Spot) {
    private val down = SystemClock.uptimeMillis()

    fun send(action: Int, dx: Float = 0f, dy: Float = 0f) = onMain {
        val at = frame(spot.window)
        val event = MotionEvent.obtain(
            down,
            SystemClock.uptimeMillis(),
            action,
            spot.x + dx - at.left,
            spot.y + dy - at.top,
            0
        )
        event.source = InputDevice.SOURCE_TOUCHSCREEN
        spot.window.dispatchTouchEvent(event)
        event.recycle()
    }

    fun move(dx: Float, dy: Float, rest: Boolean) {
        send(MotionEvent.ACTION_DOWN)
        for (i in 1..MOVES) {
            Thread.sleep(MOVE_MS)
            send(MotionEvent.ACTION_MOVE, dx * i / MOVES, dy * i / MOVES)
        }
        if (rest) {
            Thread.sleep(REST_MS)
            send(MotionEvent.ACTION_MOVE, dx, dy)
        }
        send(MotionEvent.ACTION_UP, dx, dy)
    }
}

fun click(body: String): String {
    val click = parseClick(body)
    val spot = onMain { locate(click.target) }
    val finger = Finger(spot)
    finger.send(MotionEvent.ACTION_DOWN)
    Thread.sleep(if (click.long) ViewConfiguration.getLongPressTimeout() + LONG_EXTRA_MS else TAP_MS)
    finger.send(MotionEvent.ACTION_UP)
    return "${if (click.long) "held" else "clicked"} $spot"
}

fun scroll(body: String): String {
    val by = parseScroll(body)
    val spot = onMain { locate(by.target) }
    // The first pixels only tell a drag from a tap.
    val slop = ViewConfiguration.get(spot.window.context).scaledTouchSlop
    Finger(spot).move(-by.dx - by.dx.sign * slop, -by.dy - by.dy.sign * slop, rest = true)
    return "scrolled ${by.dy}${if (by.dx == 0f) "" else " and ${by.dx} sideways"} at $spot"
}

fun swipe(body: String): String {
    val swipe = parseSwipe(body)
    val spot = onMain { locate(swipe.target) }
    val size = frame(spot.window).size
    Finger(spot).move(swipe.way.x * size.width * SWIPE, swipe.way.y * size.height * SWIPE, rest = false)
    return "swiped ${swipe.way.name.lowercase()} at $spot"
}

// What Android does with the Back button: it closes the keyboard, else it asks the window in front. Android lets no app
// press the real button.
fun back(): String {
    val view = reached().first().view
    val keyboard = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
        view.rootWindowInsets?.isVisible(WindowInsets.Type.ime()) == true
    if (keyboard) {
        view.windowInsetsController?.hide(WindowInsets.Type.ime())
        return "closed the keyboard"
    }
    // The window's own: a menu has none and takes the key, and looking further up finds the page behind it.
    val owner = view.getTag(androidx.activity.R.id.view_tree_on_back_pressed_dispatcher_owner)
    if (owner is OnBackPressedDispatcherOwner) {
        owner.onBackPressedDispatcher.onBackPressed()
    } else {
        press(view, KeyEvent.KEYCODE_BACK)
    }
    return "went back"
}

private fun press(view: View, code: Int) {
    view.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, code))
    view.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, code))
}

fun type(keys: List<Key>): String {
    keys.forEach { key ->
        onMain {
            val view = reached().first().view
            when (key) {
                is Key.Press -> press(view, key.code)
                is Key.Type -> insert(view, key.text)
            }
        }
        // The field takes in one key before the next.
        Thread.sleep(2 * TICK_MS)
    }
    return "sent ${keys.size} ${if (keys.size == 1) "key or text" else "keys or texts"}"
}

private fun insert(view: View, text: String) {
    fun field(node: SemanticsNode): SemanticsNode? = node.takeIf {
        it.config.getOrNull(SemanticsProperties.Focused) == true && SemanticsActions.InsertTextAtCursor in it.config
    } ?: node.children.firstNotNullOfOrNull(::field)

    val field = composeRoots(view).firstNotNullOfOrNull { field(it.semanticsOwner.unmergedRootSemanticsNode) }
    val insert = field?.config?.getOrNull(SemanticsActions.InsertTextAtCursor)?.action
        ?: throw Refused(NOT_FOUND, "no text field has the focus: click one first")
    if (!insert(AnnotatedString(text))) throw Refused(NOT_FOUND, "the text field did not take the text")
}
