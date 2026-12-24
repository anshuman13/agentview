package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.net.DesignVersion
import no.pradhan.agentview.nativeapp.net.KeyValue
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

private const val LINK = "![Order](sketch:refunds/order)"
private const val OTHER = "![till](/tmp/till.png)"

class TaskTextTest {
    private class Typed(first: String) {
        var text by mutableStateOf(first)
        val task = TaskText({ text }) { text = it }
    }

    private fun kinds(text: String) = slotsOf(text, emptyList()).map { (it as? Slot.Field)?.own }

    @Test fun aTextComesBackAsItWas() {
        val texts = listOf(
            "",
            "One\n\nTwo\n",
            LINK,
            "Before\n$LINK\nAfter",
            "\n$LINK\n\n$OTHER\n",
            "$LINK\n$OTHER"
        )
        for (text in texts) assertEquals(text, textOf(slotsOf(text, emptyList())))
    }

    @Test fun aFieldIsOnBothSidesOfALink() {
        assertEquals(listOf(true), kinds("Text"))
        assertEquals(listOf(false, null, false), kinds(LINK))
        assertEquals(listOf(false, null, false, null, true), kinds("$LINK\n$OTHER\nAfter"))
    }

    // The cases of shared/fixtures/task-line.json, which hub/board/tests.rs runs too.
    @Test fun aLinkGoesUnderTheLineWithTheCaret() {
        for (case in Json.parseToJsonElement(File("../../shared/fixtures/task-line.json").readText()).jsonArray) {
            val c = case.jsonObject
            fun word(key: String) = c.getValue(key).jsonPrimitive.content
            fun place(key: String) = c.getValue(key).jsonPrimitive.int
            val (field, at) = c.getValue("caret").jsonArray.map { it.jsonPrimitive.int }
            val got = placeLine(slotsOf(word("text"), emptyList()), Caret(place("field"), place("at")), word("line"))
            assertEquals(word("name"), Placed(word("expected"), Caret(field, at)), got)
        }
    }

    @Test fun aSecondImageGoesUnderTheFirst() {
        val typed = Typed("One\nTwo")
        typed.task.caretAt(0, 2)
        typed.task.insert(LINK)
        typed.task.insert(OTHER)
        assertEquals("One\n$LINK\n$OTHER\nTwo", typed.text)
    }

    // The caret stands in a field, and the fields before it and their links count too.
    @Test fun theCaretOfALaterFieldIsFound() {
        val typed = Typed("Above\n$LINK\nBelow\nLast")
        typed.task.caretAt(2, 3)
        typed.task.insert(OTHER)
        assertEquals("Above\n$LINK\nBelow\n$OTHER\nLast", typed.text)
    }

    @Test fun typingBesideALinkKeepsIt() {
        val typed = Typed(LINK)
        typed.task.type(2, "After")
        assertEquals("$LINK\nAfter", typed.text)
        typed.text = "Before\n$LINK\nAfter"
        val again = Typed(typed.text)
        again.task.type(0, "Now")
        assertEquals("Now\n$LINK\nAfter", again.text)
    }

    @Test fun aSketchIsReplacedAndRemovedInItsPlace() {
        val typed = Typed("Before\n$LINK\nAfter")
        val key = SketchKey("refunds", "order")
        typed.task.swap(key, "![Pay](sketch:refunds/pay)")
        assertEquals("Before\n![Pay](sketch:refunds/pay)\nAfter", typed.text)
        val gone = Typed("Before\n$LINK\nAfter")
        gone.task.remove(1)
        assertEquals("Before\nAfter", gone.text)
        val meanwhile = Typed("Before")
        meanwhile.task.swap(key, LINK)
        assertEquals("Before\n$LINK", meanwhile.text)
    }
}

class SketchStateTest {
    private fun sketch(vararg versions: Int) =
        CardSketch("refunds", "order", versions = versions.map { DesignVersion(it) })

    @Test fun theNewestShowsUntilAnotherIsPicked() {
        val s = SketchState().apply { take(sketch(1, 2)) }
        assertEquals(2, s.shown?.version?.version)
        s.pick(1)
        s.take(sketch(1, 2))
        assertEquals(1, s.shown?.version?.version)
        s.take(sketch(1, 2, 3))
        assertEquals(3, s.shown?.version?.version)
        assertEquals(listOf(3, 2, 1), s.versions)
    }

    @Test fun aSketchThatWasReadStaysWhenTheServerFails() {
        val s = SketchState()
        val failed = Result.failure<CardSketch?>(Exception("offline"))
        s.took(failed, settling = false)
        assertEquals(Got.Failed("offline"), s.got)
        s.take(sketch(1))
        s.took(failed, settling = false)
        assertEquals(1, s.shown?.version?.version)
    }

    @Test fun aNewLinkIsNotGoneBeforeTheHubHasIt() {
        val s = SketchState().apply { take(sketch(1)) }
        assertFalse(s.took(Result.success(null), settling = true))
        assertEquals(1, s.shown?.version?.version)
        assertTrue(s.took(Result.success(null), settling = false))
        assertNull(s.shown)
    }

    @Test fun aDesignIsFoundByTheWordsOfItsNameAndTitle() {
        val l = LinkableSketch("refunds", "order", "Order", "Refunds at the till")
        assertTrue(matches(l, ""))
        assertTrue(matches(l, "TILL ord "))
        assertFalse(matches(l, "order shop"))
    }
}

class NewTaskTest {
    private val kept = object : KeyValue {
        val map = mutableMapOf<String, String>()
        override fun get(key: String) = map[key]
        override fun put(key: String, value: String?) {
            if (value == null) map.remove(key) else map[key] = value
        }
    }

    @Test fun whatWasTypedWaitsOnThePhone() {
        NewTask(kept).apply {
            begin("Till")
            title("Print")
            column(Column.Backlog)
        }
        val again = NewTask(kept).apply { begin("Shop") }
        assertEquals("Print", again.title)
        assertEquals(Column.Backlog, again.column)
        assertEquals("Till", again.project)
    }

    @Test fun anEmptyOneStartsInTheProjectOfTheBoard() {
        val task = NewTask(kept).apply {
            title("Print")
            column(Column.Done)
            clear()
            begin("Shop")
        }
        assertEquals(Column.Unrefined, task.column)
        assertEquals("Shop", task.project)
    }
}
