package no.pradhan.agentview.nativeapp.bridge

import android.view.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class WordsTest {
    @Test fun aClickTakesAPointOrATextAndLongAfterQuotes() {
        assertEquals(Click(Target.Point(10f, 20f), long = false), parseClick("10 20"))
        assertEquals(Click(Target.Point(10f, 20f), long = true), parseClick("10 20 long"))
        assertEquals(Click(Target.Label("Not long"), long = false), parseClick("Not long"))
        assertEquals(Click(Target.Label("Say \"hi\""), long = true), parseClick("\"Say \"hi\"\" long"))
        for (wrong in listOf("", "\"\"", "\"Open\" double")) {
            assertThrows(wrong, Refused::class.java) { parseClick(wrong) }
        }
    }

    @Test fun aSwipeAndAScrollTakeWhatIsLeftOut() {
        assertEquals(Swipe(Way.Left, Target.Middle), parseSwipe("left"))
        assertEquals(Swipe(Way.Up, Target.Label("Fix the bug")), parseSwipe("up \"Fix the bug\""))
        assertThrows(Refused::class.java) { parseSwipe("back") }
        assertEquals(Scroll(300f, 0f, Target.Middle), parseScroll("300"))
        assertEquals(Scroll(3f, 4f, Target.Point(1f, 2f)), parseScroll("1 2 3 4"))
        assertThrows(Refused::class.java) { parseScroll("1 2") }
    }

    @Test fun keysAreOnePerLine() {
        assertEquals(
            listOf(Key.Type("Enter it"), Key.Press("Enter", KeyEvent.KEYCODE_ENTER)),
            keys("text Enter it\nEnter")
        )
        assertThrows(Refused::class.java) { keys("cmd+a") }
    }
}
