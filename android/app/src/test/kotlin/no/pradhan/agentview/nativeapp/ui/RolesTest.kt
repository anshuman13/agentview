package no.pradhan.agentview.nativeapp.ui

import io.github.anshuman13.tilework.colors.DarkColors
import io.github.anshuman13.tilework.colors.LightColors
import no.pradhan.agentview.nativeapp.workspace.termColors
import org.junit.Assert.assertEquals
import org.junit.Test

class RolesTest {
    @Test fun terminalUsesItsOwnColoursWithNormalAndBrightApart() {
        for (c in listOf(DarkColors, LightColors)) {
            val shown = termColors(c)
            assertEquals(16, shown.toSet().size)
            assertEquals(listOf(c.ansi1, c.ansi9, c.ansi15), listOf(shown[1], shown[9], shown[15]))
        }
    }
}
