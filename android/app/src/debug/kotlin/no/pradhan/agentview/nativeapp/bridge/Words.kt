package no.pradhan.agentview.nativeapp.bridge

import android.view.KeyEvent

// Where a finger goes: a text that shows, a point in the pixels of the screen, or the middle of the window in front.
sealed interface Target {
    data class Label(val text: String) : Target
    data class Point(val x: Float, val y: Float) : Target
    data object Middle : Target
}

data class Click(val target: Target, val long: Boolean)

enum class Way(val x: Int, val y: Int) { Left(-1, 0), Right(1, 0), Up(0, -1), Down(0, 1) }

data class Swipe(val way: Way, val target: Target)

// Down and to the right, as on the Mac: a positive `dy` shows what is further down.
data class Scroll(val dy: Float, val dx: Float, val target: Target)

sealed interface Key {
    data class Type(val text: String) : Key
    data class Press(val name: String, val code: Int) : Key
}

private fun numbers(body: String): List<Float>? =
    body.split(Regex("\\s+")).map { word -> word.toFloatOrNull()?.takeIf { it.isFinite() } ?: return null }

private fun usage(text: String): Nothing = throw Refused(BAD_REQUEST, "body: $text")

// `x y long`, or a text in quotes before `long`; without quotes the whole body is the text.
fun parseClick(body: String): Click {
    val said = body.trim()
    val quoted = said.startsWith('"') && said.lastIndexOf('"') > 0
    val words = if (quoted) said.substringAfterLast('"').trim() else said.substringAfterLast(' ', "")
    val long = words == "long"
    val point = numbers(if (long) said.removeSuffix("long").trim() else said)
    return when {
        point?.size == 2 -> Click(Target.Point(point[0], point[1]), long)
        quoted && (long || words.isEmpty()) -> Click(label(said.drop(1).substringBeforeLast('"')), long)
        said.isEmpty() || quoted -> usage("x y [long], or a text, in quotes when long follows")
        else -> Click(Target.Label(said), long = false)
    }
}

private fun label(text: String) = Target.Label(text.ifBlank { usage("a text that shows") })

// `left`, then nothing, `x y` or a text.
fun parseSwipe(body: String): Swipe {
    val said = body.trim()
    val way = Way.entries.firstOrNull { it.name.equals(said.substringBefore(' '), ignoreCase = true) }
        ?: usage("left, right, up or down, then x y, a text or nothing")
    val rest = said.substringAfter(' ', "").trim()
    return Swipe(way, if (rest.isEmpty()) Target.Middle else parseClick(rest).target)
}

private const val AT_POINT = 3

// `dy`, or `x y dy [dx]` as on the Mac.
fun parseScroll(body: String): Scroll {
    val n = numbers(body.trim()).orEmpty()
    return when (n.size) {
        1 -> Scroll(n[0], 0f, Target.Middle)
        AT_POINT, AT_POINT + 1 -> Scroll(n[2], n.getOrElse(AT_POINT) { 0f }, Target.Point(n[0], n[1]))
        else -> usage("dy, or x y dy [dx]")
    }
}

private val KEYS = mapOf(
    "Enter" to KeyEvent.KEYCODE_ENTER,
    "Backspace" to KeyEvent.KEYCODE_DEL,
    "Delete" to KeyEvent.KEYCODE_FORWARD_DEL,
    "Tab" to KeyEvent.KEYCODE_TAB,
    "Escape" to KeyEvent.KEYCODE_ESCAPE,
    "Space" to KeyEvent.KEYCODE_SPACE,
    "Left" to KeyEvent.KEYCODE_DPAD_LEFT,
    "Right" to KeyEvent.KEYCODE_DPAD_RIGHT,
    "Up" to KeyEvent.KEYCODE_DPAD_UP,
    "Down" to KeyEvent.KEYCODE_DPAD_DOWN,
    "PageUp" to KeyEvent.KEYCODE_PAGE_UP,
    "PageDown" to KeyEvent.KEYCODE_PAGE_DOWN,
    "Home" to KeyEvent.KEYCODE_MOVE_HOME,
    "End" to KeyEvent.KEYCODE_MOVE_END
)

// One per line, as on the Mac: `text <s>` types s, anything else is the name of a key.
fun keys(body: String): List<Key> = body.lines().filter { it.isNotEmpty() }.map { line ->
    if (line.startsWith("text ")) {
        Key.Type(line.removePrefix("text "))
    } else {
        Key.Press(
            line,
            KEYS[line] ?: usage("`text <what to type>` or a key, one per line: ${KEYS.keys.joinToString()}")
        )
    }
}.ifEmpty { usage("`text <what to type>` or a key, one per line") }
