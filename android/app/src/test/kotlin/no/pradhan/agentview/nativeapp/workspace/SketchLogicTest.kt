package no.pradhan.agentview.nativeapp.workspace

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SketchLogicTest {
    private class Fake(
        override var javaScript: Boolean = true,
        override var blockNetwork: Boolean = false,
        override var fileAccess: Boolean = true,
        override var contentAccess: Boolean = true
    ) : SketchSettings

    @Test fun lockSketchTurnsEverythingOff() {
        val s = Fake()
        lockSketch(s)
        assertFalse(s.javaScript)
        assertTrue(s.blockNetwork)
        assertFalse(s.fileAccess)
        assertFalse(s.contentAccess)
    }

    @Test fun onlyListedNamesOpen() {
        assertTrue(sketchOpenable("a.html", listOf("a.html")))
        assertFalse(sketchOpenable("../a.html", listOf("../a.html")))
        assertFalse(sketchOpenable("b.html", listOf("a.html")))
    }
}
