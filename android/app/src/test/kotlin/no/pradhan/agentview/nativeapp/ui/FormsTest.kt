package no.pradhan.agentview.nativeapp.ui

import androidx.compose.ui.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Test

// Pure parts of the form controls; FormsScreenshotTest covers every variant visually.
class FormsTest {
    @Test fun fieldSizesReadTheControlTokens() {
        assertEquals(Tokens.controlSm, FieldSize.Sm.height)
        assertEquals(Tokens.touch, FieldSize.Md.height)
        assertEquals(Tokens.controlLg, FieldSize.Lg.height)
        assertEquals(listOf("Sm", "Md"), ChoiceSize.entries.map { it.name })
    }

    @Test fun borderShowsErrorThenFocus() {
        val c = DarkColors
        assertEquals(c.err, fieldBorder(focused = true, invalid = true, c = c))
        assertEquals(c.err, fieldBorder(focused = false, invalid = true, c = c))
        assertEquals(c.borderStrong, fieldBorder(focused = true, invalid = false, c = c))
        assertEquals(Color.Transparent, fieldBorder(focused = false, invalid = false, c = c))
    }
}
