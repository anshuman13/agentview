package no.pradhan.agentview.nativeapp.bridge

import androidx.compose.ui.unit.IntRect
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class HitTest {
    private fun mark(text: String, top: Int, tap: Boolean = false) =
        Mark(text, Kind.Text, IntRect(0, top, 10, top + 10), tap)

    private fun found(label: String, vararg marks: Mark) =
        find(label, marks.toList()).let { Triple(it.mark.text, it.mark.bounds.top, it.others) }

    // The same texts as the Mac's test in desktop/app/src/shell/words/mod.rs.
    @Test fun aLabelIsFoundByItsBestFit() {
        val marks = arrayOf(mark("Stop helper", 20), mark("Nonstop", 40), mark("Stop", 60), mark("Next · 9", 80))
        assertEquals(Triple("Stop", 60, 0), found("Stop", *marks))
        assertEquals(Triple("Stop helper", 20, 0), found("stop help", *marks))
        assertEquals(Triple("Stop helper", 20, 0), found("helper", *marks))
        assertEquals(Triple("Next · 9", 80, 0), found("Next", *marks))
        assertEquals(Triple("Nonstop", 40, 0), found("nons", *marks))
        assertEquals(
            Triple("My helper", 9, 0),
            found("help", mark("A helpless helper", 1), mark("My helper", 9)).copy(third = 0)
        )
    }

    @Test fun aStartComesBeforeWordsAndWordsBeforeAPart() {
        assertEquals("Task list of today", found("task", mark("My task", 1), mark("Task list of today", 2)).first)
        assertEquals("All of my tasks", found("tasks", mark("Subtasks", 1), mark("All of my tasks", 2)).first)
    }

    @Test fun ofEqualsTheShortestThenOneToTapThenTheFirst() {
        assertEquals("3 Home page", found("Home page", mark("Task 3: Home page", 1), mark("3 Home page", 2)).first)
        assertEquals(
            Triple("Open", 5, 2),
            found("Open", mark("Open", 1), mark("Open", 9, tap = true), mark("Open", 5, tap = true))
        )
    }

    @Test fun theLetterIsTheMiddleOfThePartThatFits() {
        assertEquals("Read the ".length + 2, find("docs", listOf(mark("Read the docs now", 1))).at)
    }

    @Test fun anIconIsFoundByAnyOfItsNamesAfterWordsAndBeforeAPart() {
        val icon = mark("lightbulb", 1).copy(kind = Kind.Icon)
        assertEquals("lightbulb", found("light-bulb", icon).first)
        assertEquals("Buy a lightbulb", found("lightbulb", icon, mark("Buy a lightbulb", 2)).first)
        assertEquals("lightbulb", found("lightbulb", icon, mark("Lightbulbs", 2)).first)
    }

    @Test fun aMissListsWhatShows() {
        val icon = mark("trash", 2).copy(kind = Kind.Icon)
        val e = assertThrows(Refused::class.java) { found("Delete", mark("Close", 1), icon) }
        assertEquals("nothing shows \"Delete\". Shown: Close | icon trash", e.message)
    }
}
