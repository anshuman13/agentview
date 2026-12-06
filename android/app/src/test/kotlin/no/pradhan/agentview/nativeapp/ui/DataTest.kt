package no.pradhan.agentview.nativeapp.ui

import org.junit.Assert.assertEquals
import org.junit.Test

// Pure parts of the data display; DataScreenshotTest covers their look.
class DataTest {
    @Test fun initialsMatchTheWeb() {
        assertEquals("KN", initials("Kari Nordmann"))
        assertEquals("OL", initials("ola"))
        assertEquals("AH", initials("anne.marie hansen"))
        assertEquals("?", initials("  "))
    }

    @Test fun progressClampsItsFraction() {
        assertEquals(0.75f, progressFraction(3f, 4f))
        assertEquals(1f, progressFraction(5f, 4f))
        assertEquals(0f, progressFraction(-1f))
        assertEquals(0f, progressFraction(1f, 0f))
    }
}
