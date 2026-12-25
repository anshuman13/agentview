package no.pradhan.agentview.nativeapp.chat

import no.pradhan.agentview.nativeapp.net.ChatEvent
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HitBeforeLoadedTest {
    @Test fun hitBeforeLoadedComparesTheFirstEventTime() {
        val events =
            listOf(ChatEvent("u1", "user", "phone install", at = 100), ChatEvent("a1", "assistant", "done", at = 110))
        assertTrue(hitBeforeLoaded(events, "phone", 50))
        assertFalse(hitBeforeLoaded(events, "phone", 100))
        assertTrue(hitBeforeLoaded(emptyList(), "phone", 100))
        assertFalse(hitBeforeLoaded(events, "phone", null))
        assertTrue(hitBeforeLoaded(events, "deploy", null))
    }
}
