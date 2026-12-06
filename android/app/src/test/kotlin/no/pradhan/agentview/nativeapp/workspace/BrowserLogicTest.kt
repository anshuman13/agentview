package no.pradhan.agentview.nativeapp.workspace

import androidx.compose.ui.unit.IntSize
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BrowserLogicTest {
    @Test fun tapsScaleToThePage() {
        val view = IntSize(390, 844)
        val page = IntSize(780, 1688)
        assertEquals(
            """{"t":"touch","type":"touchStart","x":20.0,"y":40.0}""",
            touchMessage("touchStart", 10f, 20f, view, page).toString()
        )
        assertEquals("""{"t":"pickAt","x":390.0,"y":844.0}""", pickAtMessage(195f, 422f, view, page).toString())
        assertEquals("""{"t":"pick","on":true}""", pickMessage(true).toString())
        assertEquals("""{"t":"tab","id":"7"}""", chromeMessage("tab", mapOf("id" to "7")).toString())
        assertEquals("""{"t":"reload"}""", chromeMessage("reload").toString())
    }

    @Test fun keyboardMessagesCarryKeyCodes() {
        assertEquals("""{"t":"key","key":"Enter","keyCode":13}""", kbdMessage("key", "Enter").toString())
        assertEquals("""{"t":"key","key":"Backspace","keyCode":8}""", kbdMessage("key", "Backspace").toString())
        assertEquals("""{"t":"text","text":"ab"}""", kbdMessage("text", "ab").toString())
        assertTrue(kbdReset(""))
        assertTrue(kbdReset(" a\n"))
        assertTrue(kbdReset(" " + "x".repeat(200)))
        assertFalse(kbdReset(" abc"))
    }

    @Test fun tabsAndEmptyStates() {
        val tabs = ChromeMsg.Tabs(listOf(ChromeTab("1", "", "https://x"), ChromeTab("2", "Two", "https://y")), "2")
        assertEquals("Two", currentTab(tabs)?.title)
        assertNull(currentTab(tabs.copy(current = "9")))
        assertEquals("https://x", tabTitle(tabs.tabs[0]))
        assertEquals("Chrome is not running", chromeOffText(ChromeMsg.State("off", "nochrome", true)))
        assertEquals("Needs Full Disk Access", chromeOffText(ChromeMsg.State("off", "nofda", false)))
        assertEquals("odd", chromeOffText(ChromeMsg.State("off", "odd", false)))
        assertNull(chromeSetupLabel("server"))
        assertEquals("Open Full Disk Access settings", chromeSetupLabel("nofda"))
        assertEquals("Connect Chrome", chromeSetupLabel("denied"))
        assertEquals("Waiting for the tab to draw", noFrameText(true))
        assertEquals("No tab open in Chrome", noFrameText(false))
    }
}
