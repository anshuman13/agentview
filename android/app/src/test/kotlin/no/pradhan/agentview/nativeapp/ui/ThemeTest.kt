package no.pradhan.agentview.nativeapp.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class ThemeTest {
    @Test fun aSavedNameThatNoThemeHasGivesInk() {
        assertEquals("teal", themeOf("teal").id)
        assertEquals(listOf("ink", "ink"), listOf("", "mekk").map { themeOf(it).id })
    }
}
