package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

// The description of a task as it is typed: a field for each run of text, with the sketches and images between them.
// desktop/app/src/hub/board/body.rs has the same rules.

sealed interface Slot {
    // own is false for a field where the text has no line yet, before, between or after links. It counts once something
    // is typed in it.
    data class Field(val text: String, val own: Boolean) : Slot
    data class Link(val part: TextPart) : Slot
}

// The parts of a text with a field on both sides of every link.
fun slotsOf(text: String?, screens: List<DrawnScreen>): List<Slot> {
    val gap = Slot.Field("", own = false)
    val slots = mutableListOf<Slot>()
    for (part in readParts(text, screens)) {
        if (part is TextPart.Plain) {
            slots += Slot.Field(part.text, own = true)
            continue
        }
        if (slots.lastOrNull() !is Slot.Field) slots += gap
        slots += Slot.Link(part)
    }
    if (slots.lastOrNull() !is Slot.Field) slots += gap
    return slots
}

private fun lineOf(slot: Slot): String? = when (slot) {
    is Slot.Field -> slot.text.takeIf { slot.own || it.isNotEmpty() }
    is Slot.Link -> slot.part.text
}

fun textOf(slots: List<Slot>): String = slots.mapNotNull(::lineOf).joinToString("\n")

// text with line under the line that at is in, or in its place when that is empty.
fun withLine(text: String, at: Int, line: String): String {
    val end = text.indexOf('\n', at).let { if (it < 0) text.length else it }
    val head = text.substring(0, end)
    val between = if (head.isEmpty() || head.endsWith('\n')) "" else "\n"
    return "$head$between$line${text.substring(end)}"
}

// A sketch by its design and its screen there.
data class SketchKey(val slug: String, val screen: String)

val TextPart.Sketch.key get() = SketchKey(slug, screen)

private fun holds(slot: Slot, key: SketchKey) = slot is Slot.Link && (slot.part as? TextPart.Sketch)?.key == key

// The text itself stays with the task's row or with the new task, which read and write reach.
@Stable
class TaskText(private val read: () -> String, private val write: (String) -> Unit) {
    // The screens that an old line, "Drawing: Order in .mekk/designs/refunds", may name.
    var screens by mutableStateOf(emptyList<DrawnScreen>())

    val slots by derivedStateOf { slotsOf(read(), screens) }
    val sketches by derivedStateOf {
        slots.mapNotNull { ((it as? Slot.Link)?.part as? TextPart.Sketch)?.key }.distinct()
    }
    val asksScreens by derivedStateOf {
        screens.isEmpty() && read().lineSequence().any { it.trimStart().startsWith("Drawing:") }
    }

    // The field that had the caret last and where it was, which a picked sketch or image goes under.
    private var caret: Pair<Int, Int>? = null

    fun caretAt(field: Int, at: Int) {
        caret = field to at
    }

    fun type(field: Int, text: String) = write(textOf(slots.mapIndexed { i, s -> if (i == field) typed(text) else s }))

    private fun typed(text: String) = Slot.Field(text, own = true)

    // The place of the caret in the whole text, its end when it was in no field yet.
    private fun place(): Int {
        val (field, at) = caret ?: return read().length
        val before = slots.take(field).mapNotNull(::lineOf).sumOf { it.length + 1 }
        return (before + at).coerceAtMost(read().length)
    }

    // Puts a sketch or image under the line with the caret.
    fun insert(line: String) {
        write(withLine(read(), place(), line))
        caret = null
    }

    // Another sketch in the place of one. A place that is gone meanwhile gets it as a new one.
    fun swap(key: SketchKey, line: String) {
        val i = slots.indexOfFirst { holds(it, key) }
        if (i < 0) return insert(line)
        write(textOf(slots.mapIndexed { at, s -> if (at == i) typed(line) else s }))
        caret = null
    }

    // Takes a link out of the text. The design or image itself stays where it is.
    fun remove(link: Int) {
        write(textOf(slots.filterIndexed { i, s -> i != link || s !is Slot.Link }))
        caret = null
    }
}
