package no.pradhan.agentview.nativeapp.chat.design

import no.pradhan.agentview.nativeapp.workspace.SketchSettings
import no.pradhan.agentview.nativeapp.workspace.widePage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DesignSpotTest {
    // A page of 1000 by 2000 pixels, scrolled down 500.
    private val box = FrameBox(0f, 500f, 1000f, 2000f)

    @Test fun aTapIsPercentOfTheWholePage() {
        val spot = spotAt(box, 250f, 300f, 20f)
        assertEquals(listOf(25.0, 40.0), listOf(spot?.x, spot?.y))
        assertEquals(Reach(2.0, 1.0), spot?.reach)
        assertEquals(12.3, spotAt(box, 123.4f, 0f, 20f)?.x)
        assertNull(spotAt(FrameBox(), 10f, 10f, 20f))
    }

    @Test fun aPinStaysOnItsSpotWhenThePageScrolls() {
        assertEquals(250f to 300f, box.place(25.0, 40.0))
        assertEquals(250f to 800f, box.copy(y = 0f).place(25.0, 40.0))
    }

    @Test fun theTextUnderATapIsOnlyText() {
        assertEquals(Tapped(under = "Add \"memory\""), tapped("{\"under\":\"Add \\\"memory\\\"\",\"view\":\"\"}"))
        assertEquals(Tapped(stepped = true, view = "whole"), tapped("{\"stepped\":true,\"view\":\"whole\"}"))
        assertEquals(Tapped(), tapped("null"))
        assertEquals(Tapped(), tapped(null))
        assertEquals(Tapped(), tapped("\"a\""))
    }

    private class Settings : SketchSettings {
        override var javaScript = false
        override var blockNetwork = false
        override var fileAccess = true
        override var contentAccess = true
    }

    @Test fun nothingOfThePageRunsOrLoads() {
        val s = Settings()
        lockDesign(s)
        assertTrue(s.blockNetwork)
        assertFalse(s.fileAccess)
        assertFalse(s.contentAccess)
        val evil = "<html data-state=\"failed\"><script>alert(1)</script>"
        val page = designHtml(widePage(evil, "dark", 390), "empty")
        assertTrue(page.startsWith("<html data-state=\"empty\" data-theme=\"dark\"><head><meta http-equiv="))
        assertTrue(page.indexOf("default-src 'none'") < page.indexOf("<script>"))
        assertFalse(page.substringBefore("<script>").contains("script-src"))
    }
}
