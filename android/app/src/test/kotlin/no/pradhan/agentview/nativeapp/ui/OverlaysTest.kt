package no.pradhan.agentview.nativeapp.ui

import org.junit.Assert.assertEquals
import org.junit.Test

// Pure parts of the overlays; OverlaysScreenshotTest covers their look.
class OverlaysTest {
    @Test fun dialogToneReadsTheColourRoles() {
        for (c in listOf(DarkColors, LightColors)) {
            assertEquals(c.warn, DialogTone.Warn.color(c))
            assertEquals(c.accentText, DialogTone.Neutral.color(c))
        }
        assertEquals(listOf("Neutral", "Warn"), DialogTone.entries.map { it.name })
    }
}
