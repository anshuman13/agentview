package no.pradhan.agentview.nativeapp.app

import org.junit.Assert.assertEquals
import org.junit.Test

class FeatureUseLogicTest {
    @Test fun recordsOnlyWhenOnWritableAndKnown() {
        assertEquals(true, shouldTrack(true, false, "tab:chat"))
        assertEquals(false, shouldTrack(false, false, "tab:chat"))
        assertEquals(false, shouldTrack(true, true, "tab:chat"))
        assertEquals(false, shouldTrack(true, false, "page:runs"))
    }
}
