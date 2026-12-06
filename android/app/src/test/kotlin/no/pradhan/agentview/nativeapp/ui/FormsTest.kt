package no.pradhan.agentview.nativeapp.ui

import androidx.compose.ui.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Test

// Pure parts of the form controls; FormsScreenshotTest covers every variant visually.
class FormsTest {
    @Test fun borderShowsErrorThenFocus() {
        val c = DarkColors
        assertEquals(c.err, fieldBorder(focused = true, invalid = true, c = c))
        assertEquals(c.err, fieldBorder(focused = false, invalid = true, c = c))
        assertEquals(c.borderStrong, fieldBorder(focused = true, invalid = false, c = c))
        assertEquals(Color.Transparent, fieldBorder(focused = false, invalid = false, c = c))
    }
}
